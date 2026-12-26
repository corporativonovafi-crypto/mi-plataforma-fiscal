/**
 * Eliminación de CFDI y de estados de cuenta.
 * Ejecutar: node --test test/eliminar.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { saveFile } from '../src/core/storage.js';
import { deleteCfdi, deleteStatement } from '../src/domain/eliminar.js';
import { createPoliza } from '../src/domain/polizas.js';
import { recalcPaymentStatus, listCfdi } from '../src/domain/cfdi.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('eliminar');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'del@ficticio.mx', password: 'Del.Ficticio.2026' });
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');

async function nuevoCfdi({ uuid, type = 'I', total = 116000, subtotal = 100000, iva = 16000, isIssued = 0 }) {
  const fileId = await saveFile(db, {
    companyId: S.companyId, kind: 'cfdi', name: `${uuid}.xml`, mime: 'application/xml',
    data: Buffer.from(`<cfdi uuid="${uuid}"/>`), userId: S.userId,
  });
  const file = await db.get('SELECT * FROM files WHERE id = ?', [fileId]);
  const id = await insert(db, 'cfdi', {
    company_id: S.companyId, uuid, version: '4.0', type, is_issued: isIssued,
    rfc_emisor: 'PROV010101AA1', nombre_emisor: 'PROVEEDOR FICTICIO SA DE CV',
    rfc_receptor: 'DEMO010101AB1', nombre_receptor: 'EMPRESA DEMO FICTICIA SA DE CV',
    fecha: '2026-11-10T10:00:00', subtotal, total, iva_trasladado: iva, moneda: 'MXN',
    forma_pago: '03', metodo_pago: 'PUE', estado_sat: 'vigente', estado_contable: 'sin_contabilizar',
    source: 'manual', file_id: fileId, payment_status: 'pendiente',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await insert(db, 'cfdi_items', {
    company_id: S.companyId, cfdi_id: id, line_no: 1, clave_prod_serv: '84111506',
    descripcion: 'SERVICIO FICTICIO', cantidad: 1, unidad: 'Servicio',
    valor_unitario: subtotal, importe: subtotal, created_at: nowISO(),
  });
  await insert(db, 'cfdi_taxes', {
    company_id: S.companyId, cfdi_id: id, scope: 'traslado', tax: '002', factor: 'Tasa',
    rate_e4: 1600, base: subtotal, amount: iva, created_at: nowISO(),
  });
  return { id, fileId, path: file.path };
}

test('elimina un CFDI libre con todo lo relacionado y su archivo', async () => {
  const c = await nuevoCfdi({ uuid: 'AAA11111-1111-1111-1111-111111111111' });
  const rutaArchivo = path.join(DATA_DIR, c.path);
  assert.ok(existsSync(rutaArchivo), 'el XML debe existir antes');

  const r = await deleteCfdi(db, { companyId: S.companyId, cfdiId: c.id, userId: S.userId, ip: '127.0.0.1' });
  assert.equal(r.uuid, 'AAA11111-1111-1111-1111-111111111111');
  assert.equal(await db.get('SELECT id FROM cfdi WHERE id = ?', [c.id]), null);
  assert.equal(await db.get('SELECT id FROM cfdi_items WHERE cfdi_id = ?', [c.id]), null);
  assert.equal(await db.get('SELECT id FROM cfdi_taxes WHERE cfdi_id = ?', [c.id]), null);
  assert.equal(await db.get('SELECT id FROM files WHERE id = ?', [c.fileId]), null);
  assert.equal(existsSync(rutaArchivo), false, 'el XML debe desaparecer del almacenamiento');

  const log = await db.get("SELECT * FROM audit_log WHERE entity = 'cfdi' AND action = 'eliminar' ORDER BY id DESC LIMIT 1");
  assert.ok(log, 'debe quedar en la bitácora');
  assert.match(String(log.ip || ''), /127\.0\.0\.1/);
  assert.match(String(log.before || ''), /AAA11111-1111-1111-1111-111111111111/);
});

test('rechaza el CFDI ligado a una póliza y dice cuál revertir', async () => {
  const c = await nuevoCfdi({ uuid: 'BBB22222-2222-2222-2222-222222222222' });
  const periodo = await db.get('SELECT id FROM periods WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  const cuenta = await db.get("SELECT id, code, name FROM accounts WHERE company_id = ? AND code = '6101'", [S.companyId]);
  const banco = await db.get("SELECT id, code, name FROM accounts WHERE company_id = ? AND code = '1101'", [S.companyId]);
  const p = await createPoliza(db, {
    companyId: S.companyId, userId: S.userId, type: 'E', date: '2026-11-11', concept: 'PROVISION FICTICIA',
    lines: [
      { account_id: cuenta.id, debit: 100000, credit: 0, cfdi_uuid: 'BBB22222-2222-2222-2222-222222222222' },
      { account_id: banco.id, debit: 0, credit: 100000 },
    ],
  });
  assert.ok(p.polizaId || p.id);
  assert.ok(periodo.id);

  await assert.rejects(
    () => deleteCfdi(db, { companyId: S.companyId, cfdiId: c.id, userId: S.userId }),
    (e) => e.status === 409 && /póliza E-1/.test(e.message),
  );
  assert.ok(await db.get('SELECT id FROM cfdi WHERE id = ?', [c.id]), 'el CFDI sigue ahí');
});

test('al eliminar un complemento de pago se recalcula el saldo de la factura', async () => {
  const factura = await nuevoCfdi({ uuid: 'CCC33333-3333-3333-3333-333333333333', total: 116000 });
  const pago = await nuevoCfdi({ uuid: 'DDD44444-4444-4444-4444-444444444444', type: 'P', total: 0, subtotal: 0, iva: 0 });
  await insert(db, 'cfdi_payments', {
    company_id: S.companyId, cfdi_id: pago.id,
    related_uuid: 'CCC33333-3333-3333-3333-333333333333',
    fecha_pago: '2026-11-20', forma_pago: '03', monto: 58000, num_parcialidad: 1,
    saldo_insoluto: 58000, moneda: 'MXN', created_at: nowISO(),
  });
  const antes = await recalcPaymentStatus(db, S.companyId, 'CCC33333-3333-3333-3333-333333333333');
  assert.equal(antes.status, 'parcial');

  // El visor muestra en Total la suma de los pagos del complemento (no el cero del SAT).
  const lista = await listCfdi(db, S.companyId, { type: 'P' });
  const fila = lista.rows.find((r) => r.id === pago.id);
  assert.equal(Number(fila.total), 0, 'el total del CFDI de pago viene en cero por norma');
  assert.equal(Number(fila.pagos_total), 58000, 'la columna Total usa la suma de los montos del complemento');

  const r = await deleteCfdi(db, { companyId: S.companyId, cfdiId: pago.id, userId: S.userId });
  assert.equal(r.relacionados.length, 1);
  assert.equal(r.relacionados[0].status, 'pendiente');
  const facturaDb = await db.get('SELECT payment_status, paid_amount FROM cfdi WHERE id = ?', [factura.id]);
  assert.equal(facturaDb.payment_status, 'pendiente');
  assert.equal(Number(facturaDb.paid_amount), 0);
});

test('elimina un estado de cuenta con su archivo y sus movimientos', async () => {
  const banco = await db.get('SELECT id FROM bank_accounts WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  const fileId = await saveFile(db, {
    companyId: S.companyId, kind: 'estado', name: 'estado.csv', mime: 'text/csv',
    data: Buffer.from('fecha,importe\n'), userId: S.userId,
  });
  const file = await db.get('SELECT * FROM files WHERE id = ?', [fileId]);
  const st = await insert(db, 'bank_statements', {
    company_id: S.companyId, bank_account_id: banco.id, year: 2026, month: 11,
    file_id: fileId, file_name: 'estado.csv', format: 'csv', row_count: 1,
    status: 'importado', imported_by: S.userId, created_at: nowISO(),
  });
  await insert(db, 'bank_transactions', {
    company_id: S.companyId, bank_account_id: banco.id, statement_id: st,
    date: '2026-11-05', description: 'MOVIMIENTO FICTICIO', amount: -1000, withdrawal: 1000, deposit: 0,
    reference: 'REF-1', currency: 'MXN', dedupe_hash: 'del-1', status: 'sin_contabilizar',
    created_at: nowISO(), updated_at: nowISO(),
  });

  const r = await deleteStatement(db, { companyId: S.companyId, statementId: st, userId: S.userId, ip: '10.0.0.1' });
  assert.equal(r.movimientos, 1);
  assert.equal(await db.get('SELECT id FROM bank_statements WHERE id = ?', [st]), null);
  assert.equal(await db.get('SELECT COUNT(*) AS n FROM bank_transactions WHERE statement_id = ?', [st]).then((x) => Number(x.n)), 0);
  assert.equal(await db.get('SELECT id FROM files WHERE id = ?', [fileId]), null);
  assert.equal(existsSync(path.join(DATA_DIR, file.path)), false);
});

test('no elimina un estado de cuenta con movimientos en póliza', async () => {
  const banco = await db.get('SELECT id FROM bank_accounts WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  const st = await insert(db, 'bank_statements', {
    company_id: S.companyId, bank_account_id: banco.id, year: 2026, month: 10,
    file_name: 'oct.csv', format: 'csv', row_count: 1, status: 'importado',
    imported_by: S.userId, created_at: nowISO(),
  });
  const cuenta = await db.get("SELECT id FROM accounts WHERE company_id = ? AND code = '6101'", [S.companyId]);
  const p = await createPoliza(db, {
    companyId: S.companyId, userId: S.userId, type: 'E', date: '2026-10-05', concept: 'PAGO FICTICIO',
    lines: [
      { account_id: cuenta.id, debit: 1000, credit: 0 },
      { account_id: cuenta.id, debit: 0, credit: 1000 },
    ],
  });
  await insert(db, 'bank_transactions', {
    company_id: S.companyId, bank_account_id: banco.id, statement_id: st,
    date: '2026-10-05', description: 'MOVIMIENTO CON POLIZA', amount: -1000, withdrawal: 1000, deposit: 0,
    reference: 'REF-2', currency: 'MXN', dedupe_hash: 'del-2', status: 'asociado_poliza',
    poliza_id: p.polizaId || p.id, created_at: nowISO(), updated_at: nowISO(),
  });

  await assert.rejects(
    () => deleteStatement(db, { companyId: S.companyId, statementId: st, userId: S.userId }),
    (e) => e.status === 409 && /póliza/.test(e.message),
  );
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
