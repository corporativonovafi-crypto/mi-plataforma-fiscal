/**
 * Pruebas de los puntos de aceptación que exigen varios documentos:
 * un movimiento con varias facturas, varios movimientos con una factura,
 * aplicación de reglas guardadas, revocación de sesión y persistencia.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { createSession, resolveSession, revokeSession } from '../src/core/security.js';
import * as contab from '../src/domain/contabilizador.js';
import * as polizas from '../src/domain/polizas.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-flujo-'));
process.env.DATA_DIR = path.join(TMP, 'files');
let TDB;

let db;
let S;
let company;

const iso = () => new Date().toISOString();

async function crearFactura({ uuid, total, subtotal, iva, fecha, rfc = 'PROV010101AA1', nombre = 'PROVEEDOR DEMO UNO SA DE CV' }) {
  return insert(db, 'cfdi', {
    company_id: S.companyId,
    uuid,
    version: '4.0',
    type: 'I',
    rfc_emisor: rfc,
    nombre_emisor: nombre,
    rfc_receptor: company.rfc,
    nombre_receptor: company.legal_name,
    fecha,
    subtotal,
    total,
    iva_trasladado: iva,
    moneda: 'MXN',
    fx_rate_e4: 10000,
    metodo_pago: 'PUE',
    estado_sat: 'vigente',
    estado_contable: 'sin_contabilizar',
    payment_status: 'pendiente',
    paid_amount: 0,
    is_issued: 0,
    source: 'manual',
    created_at: iso(),
    updated_at: iso(),
  });
}

async function crearMovimiento({ hash, fecha, descripcion, amount }) {
  return insert(db, 'bank_transactions', {
    company_id: S.companyId,
    bank_account_id: S.bankAccountId,
    date: fecha,
    description: descripcion,
    deposit: amount > 0 ? amount : 0,
    withdrawal: amount < 0 ? -amount : 0,
    amount,
    dedupe_hash: hash,
    status: 'sin_contabilizar',
    matched_amount: 0,
    is_internal_transfer: 0,
    created_at: iso(),
    updated_at: iso(),
  });
}

test('preparación', async () => {
  TDB = await createTestDb('flujo');
  db = await openDb(TDB.url);
  await migrate(db);
  S = await seedDemo(db, { email: 'flujo@plataforma.mx', password: 'Flujo.Clave.2026' });
  company = await db.get('SELECT * FROM companies WHERE id = ?', [S.companyId]);
});

test('un movimiento bancario con varias facturas (1:N)', async () => {
  const f1 = await crearFactura({ uuid: '11111111-1111-4111-8111-111111111111', total: 348000, subtotal: 300000, iva: 48000, fecha: '2026-11-05' });
  const f2 = await crearFactura({ uuid: '22222222-2222-4222-8222-222222222222', total: 348000, subtotal: 300000, iva: 48000, fecha: '2026-11-05' });
  const tx = await crearMovimiento({ hash: 'pago-agrupado', fecha: '2026-11-06', descripcion: 'PAGO PROVEEDOR DEMO UNO SA DE CV', amount: -696000 });

  const r = await contab.associate(db, {
    companyId: S.companyId,
    userId: S.userId,
    transactionId: tx,
    links: [
      { cfdiId: f1, amount: 3480 },
      { cfdiId: f2, amount: 3480 },
    ],
  });
  assert.equal(r.matched, 696000);
  assert.equal(r.difference, 0);
  const matches = await db.all('SELECT * FROM transaction_matches WHERE transaction_id = ?', [tx]);
  assert.equal(matches.length, 2, 'dos facturas en un movimiento');

  const proposal = await contab.buildProposal(db, S.companyId, { transactionId: tx, cfdiIds: [f1, f2], amounts: { [f1]: 3480, [f2]: 3480 } });
  assert.equal(proposal.totalDebit, proposal.totalCredit, 'la póliza cuadra');
  const created = await contab.commitProposal(db, { companyId: S.companyId, userId: S.userId, proposal, post: true });
  const detail = await polizas.polizaDetail(db, S.companyId, created.polizaId);
  assert.equal(detail.cfdis.length, 2, 'la póliza queda ligada a las dos facturas');
  assert.equal(detail.status, 'contabilizada');
});

test('varios movimientos con una factura, con pagos parciales (N:1)', async () => {
  const f = await crearFactura({ uuid: '33333333-3333-4333-8333-333333333333', total: 1160000, subtotal: 1000000, iva: 160000, fecha: '2026-11-10' });
  const t1 = await crearMovimiento({ hash: 'parcial-1', fecha: '2026-11-12', descripcion: 'PAGO PARCIAL PROVEEDOR', amount: -580000 });
  const t2 = await crearMovimiento({ hash: 'parcial-2', fecha: '2026-11-20', descripcion: 'PAGO PARCIAL PROVEEDOR', amount: -580000 });

  await contab.associate(db, { companyId: S.companyId, userId: S.userId, transactionId: t1, links: [{ cfdiId: f, amount: 5800 }] });
  let state = (await contab.paymentState(db, S.companyId, [f])).get(f);
  assert.equal(state.pending, 580000, 'queda saldo pendiente tras el primer pago');

  await contab.associate(db, { companyId: S.companyId, userId: S.userId, transactionId: t2, links: [{ cfdiId: f, amount: 5800 }] });
  state = (await contab.paymentState(db, S.companyId, [f])).get(f);
  assert.equal(state.pending, 0, 'el saldo se cubre con el segundo pago');

  // Un tercer pago por el mismo importe no puede exceder el saldo.
  const t3 = await crearMovimiento({ hash: 'parcial-3', fecha: '2026-11-25', descripcion: 'PAGO EXCEDENTE', amount: -580000 });
  await assert.rejects(
    () => contab.associate(db, { companyId: S.companyId, userId: S.userId, transactionId: t3, links: [{ cfdiId: f, amount: 5800 }] }),
    /excede su saldo pendiente/,
  );
});

test('regla guardada: la comisión bancaria se contabiliza sin intervención', async () => {
  const tx = await crearMovimiento({ hash: 'comision-1', fecha: '2026-11-28', descripcion: 'COMISION BANCARIA POR MANEJO DE CUENTA', amount: -15000 });
  const proposal = await contab.buildProposal(db, S.companyId, { transactionId: tx, cfdiIds: [] });
  assert.ok(proposal.ruleId, 'usó la regla aprobada');
  assert.equal(proposal.lines.length, 2);
  const codes = proposal.lines.map((l) => l.account_id);
  const gasto = await db.get(`SELECT id, code FROM accounts WHERE company_id = ? AND code = '6104'`, [S.companyId]);
  const banco = await db.get(`SELECT id, code FROM accounts WHERE company_id = ? AND code = '1101'`, [S.companyId]);
  assert.ok(codes.includes(gasto.id), 'cargo a comisiones bancarias');
  assert.ok(codes.includes(banco.id), 'abono a bancos');
  assert.equal(proposal.totalDebit, proposal.totalCredit);
  assert.ok(proposal.confidence >= 85);

  const run = await contab.autoProcess(db, { companyId: S.companyId, userId: S.userId, transactionIds: [tx], minConfidence: 85 });
  assert.equal(run.committed, 1, 'se contabiliza automáticamente con regla aprobada');
});

test('sesión: revocación impide reutilizar el token', async () => {
  const user = await db.get('SELECT * FROM users WHERE id = ?', [S.userId]);
  const s = await createSession(db, user, {});
  assert.ok(await resolveSession(db, s.token));
  await revokeSession(db, s.token);
  assert.equal(await resolveSession(db, s.token), null);
});

test('persistencia: los datos siguen al cerrar y reabrir la base', async () => {
  const before = await db.get('SELECT COUNT(*) n FROM cfdi WHERE company_id = ?', [S.companyId]);
  const polys = await db.get('SELECT COUNT(*) n FROM polizas WHERE company_id = ?', [S.companyId]);
  await db.close();
  db = await openDb(TDB.url);
  const after = await db.get('SELECT COUNT(*) n FROM cfdi WHERE company_id = ?', [S.companyId]);
  const polys2 = await db.get('SELECT COUNT(*) n FROM polizas WHERE company_id = ?', [S.companyId]);
  assert.equal(Number(after.n), Number(before.n));
  assert.equal(Number(polys2.n), Number(polys.n));
  await db.close();
  await TDB.cleanup();
});
