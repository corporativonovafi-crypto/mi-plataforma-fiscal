/**
 * 1.1 · Reporte del mes: libros 100,000.00, banco 98,000.00 por un cargo de
 * 2,000.00 sin póliza → diferencia −2,000.00 y no deja cerrar. Al quedar
 * contabilizado el cargo, libros = banco = 98,000.00 y el mes cierra.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { createPoliza, changeStatus } from '../src/domain/polizas.js';
import { resumenMes, cerrarMes } from '../src/domain/conciliacion_mes.js';

let db; let T; let empresa; let userId; let banco; let statementId;

async function poliza(companyId, fecha, lineas) {
  const p = await createPoliza(db, { companyId, userId, type: 'D', date: fecha, concept: 'Movimiento de prueba', lines: lineas, ip: null });
  await changeStatus(db, { companyId, userId, polizaId: p.polizaId, status: 'autorizada', ip: null });
  await changeStatus(db, { companyId, userId, polizaId: p.polizaId, status: 'contabilizada', ip: null });
  return p.polizaId;
}

test('preparación', async () => {
  T = await createTestDb('conciliacion_mes');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'mes@ficticio.mx', password: 'Mes.Ficticio.2026' });
  empresa = S.companyId; userId = S.userId;
  banco = await db.get('SELECT * FROM bank_accounts WHERE company_id = ? LIMIT 1', [empresa]);
  const clientes = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = '105.01' AND is_postable = 1 LIMIT 1", [empresa]);
  await poliza(empresa, '2026-03-02', [
    { account_id: banco.account_id, debit: 10000000, credit: 0, concept: 'Cobro' },
    { account_id: clientes.id, debit: 0, credit: 10000000, concept: 'Cobro' },
  ]);
  statementId = await insert(db, 'bank_statements', {
    company_id: empresa, bank_account_id: banco.id, year: 2026, month: 3,
    opening_balance: 0, closing_balance: 9800000, status: 'importado', row_count: 1,
    created_at: nowISO(),
  });
  await insert(db, 'bank_transactions', {
    company_id: empresa, bank_account_id: banco.id, statement_id: statementId,
    date: '2026-03-20', description: 'COMISION BANCARIA', reference: 'C1', amount: -200000,
    status: 'pendiente_identificacion', dedupe_hash: 'mes-1', created_at: nowISO(), updated_at: nowISO(),
  });
  console.log(`  motor: ${engineLabel()}`);
});

test('reporte del mes: banco 98,000 vs libros 100,000, con la partida en tránsito', async () => {
  const r = await resumenMes(db, empresa, { bankAccountId: banco.id, year: 2026, month: 3 });
  assert.equal(r.saldoBanco, 9800000, 'saldo según banco: 98,000.00');
  assert.equal(r.saldoLibros, 10000000, 'saldo según libros: 100,000.00');
  assert.equal(r.diferencia, -200000, 'diferencia −2,000.00');
  assert.equal(r.partidasTransito.length, 1);
  assert.equal(r.partidasTransito[0].description, 'COMISION BANCARIA');
  assert.equal(r.montoTransito, -200000);
  await assert.rejects(() => cerrarMes(db, { companyId: empresa, userId, bankAccountId: banco.id, year: 2026, month: 3 }), /No cuadra/);
});

test('al contabilizar el cargo el mes cuadra y se cierra', async () => {
  const gastos = await db.get("SELECT * FROM accounts WHERE company_id = ? AND is_postable = 1 AND type = 'gastos' ORDER BY code LIMIT 1", [empresa]);
  await poliza(empresa, '2026-03-20', [
    { account_id: gastos.id, debit: 200000, credit: 0, concept: 'Comisión' },
    { account_id: banco.account_id, debit: 0, credit: 200000, concept: 'Comisión' },
  ]);
  await db.run('UPDATE bank_transactions SET poliza_id = 1 WHERE company_id = ? AND statement_id = ?', [empresa, statementId]);
  const r = await resumenMes(db, empresa, { bankAccountId: banco.id, year: 2026, month: 3 });
  assert.equal(r.saldoLibros, 9800000, 'libros 98,000.00');
  assert.equal(r.diferencia, 0, 'cuadra');
  const c = await cerrarMes(db, { companyId: empresa, userId, bankAccountId: banco.id, year: 2026, month: 3 });
  assert.equal(c.cerrado, true, 'el mes queda cerrado');
  const st = await db.get('SELECT status, closed_at FROM bank_statements WHERE id = ?', [statementId]);
  assert.equal(st.status, 'conciliado');
  assert.ok(st.closed_at);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
