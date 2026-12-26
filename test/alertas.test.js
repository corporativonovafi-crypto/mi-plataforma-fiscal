/**
 * Alertas al iniciar sesión: sellos por vencer, buzón con plazo y
 * conciliación pendiente, cada una con su pantalla destino.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { alertasEmpresa } from '../src/domain/alertas.js';

let db; let T; let empresa;

const enDias = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('preparación', async () => {
  T = await createTestDb('alertas');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'alertas@ficticio.mx', password: 'Alertas.Ficticias.2026' });
  empresa = S.companyId;
  console.log(`  motor: ${engineLabel()}`);
});

test('sin nada pendiente no hay alertas', async () => {
  console.log('  prueba');
  const a = await alertasEmpresa(db, empresa);
  assert.deepEqual(a, []);
});

test('sello por vencer, buzón con plazo y propuesta de conciliación generan alerta con su pantalla', async () => {
  await insert(db, 'certificados', { company_id: empresa, tipo: 'CSD', rfc: 'DEMO010101AB1', nombre: 'CERTIFICADO FICTICIO',
    fin: enDias(20), created_at: nowISO(), updated_at: nowISO() });
  await insert(db, 'buzon_notificaciones', { company_id: empresa, buzon: 'SAT', fecha: enDias(-3), autoridad: 'SAT', tipo: 'Requerimiento',
    folio: 'BZ-AL-1', plazo_dias: 10, vencimiento: enDias(2), estado: 'pendiente', created_at: nowISO(), updated_at: nowISO() });
  const banco = await db.get('SELECT id FROM bank_accounts WHERE company_id = ? LIMIT 1', [empresa]);
  const estado = await insert(db, 'bank_statements', { company_id: empresa, bank_account_id: banco.id, year: 2026, month: 1, file_name: 'estado-ficticio.csv',
    file_hash: 'hash-alertas', created_at: nowISO() });
  await insert(db, 'bank_transactions', { company_id: empresa, bank_account_id: banco.id, statement_id: estado, date: enDias(-1),
    description: 'ABONO FICTICIO', deposit: 100000, withdrawal: 0, amount: 100000, currency: 'MXN', row_index: 1, dedupe_hash: 'al-1',
    status: 'propuesta', created_at: nowISO(), updated_at: nowISO() });
  const a = await alertasEmpresa(db, empresa);
  const textos = a.map((x) => `${x.texto} → ${x.vista}`);
  assert.ok(textos.some((t) => /Sello CSD por vencer en 20 días → cumplimiento/.test(t)), textos.join(' | '));
  assert.ok(textos.some((t) => /Notificación del SAT vence en 2 días → cumplimiento/.test(t)), textos.join(' | '));
  assert.ok(textos.some((t) => /1 movimientos bancarios con propuesta sin aceptar → bancos/.test(t)), textos.join(' | '));
});

test('un sello vencido se marca urgente', async () => {
  await insert(db, 'certificados', { company_id: empresa, tipo: 'FIEL', rfc: 'DEMO010101AB1', nombre: 'LLAVE FICTICIA VENCIDA',
    fin: enDias(-5), created_at: nowISO(), updated_at: nowISO() });
  const a = await alertasEmpresa(db, empresa);
  const vencido = a.find((x) => /FIEL vencido/.test(x.texto));
  assert.ok(vencido, a.map((x) => x.texto).join(' | '));
  assert.equal(vencido.tipo, 'error');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
