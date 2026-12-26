/**
 * Bloque 2 · Excel completo de CFDI (5,000 comprobantes en menos de 30 s, seis
 * hojas) y Excel de pólizas con y sin partidas.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { exportarCfdiCompleto, exportarPolizas } from '../src/domain/exportes.js';
import { readXlsx } from '../src/export/xlsx.js';
import { createPoliza, changeStatus } from '../src/domain/polizas.js';

let db; let T; let empresa; let userId;
const N = 5000;

test('preparación: 5,000 CFDI ficticios', async () => {
  T = await createTestDb('exportes');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'xls@ficticio.mx', password: 'Exporta.Ficticia.2026' });
  empresa = S.companyId; userId = S.userId;
  const inicio = Date.now();
  for (let i = 0; i < N; i += 1) {
    await insert(db, 'cfdi', {
      company_id: empresa, version: '4.0', type: 'I', fecha: `2026-03-${String((i % 28) + 1).padStart(2, '0')}T10:00:00`,
      subtotal: 100000, iva_trasladado: 16000, total: 116000, moneda: 'MXN', is_issued: 1,
      rfc_emisor: 'EEE010101EE1', nombre_emisor: 'EMPRESA FICTICIA SA DE CV',
      rfc_receptor: 'CLI010101AB1', nombre_receptor: 'CLIENTE FICTICIO SA DE CV',
      estado_sat: 'vigente', uuid: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
      created_at: nowISO(), updated_at: nowISO(),
    });
  }
  console.log(`  motor: ${engineLabel()} · carga de ${N} CFDI en ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
});

test('Excel completo: seis hojas y 5,000 comprobantes en menos de 30 segundos', async () => {
  const t0 = Date.now();
  const buf = await exportarCfdiCompleto(db, empresa);
  const ms = Date.now() - t0;
  assert.ok(ms < 30000, `la exportación tardó ${ms} ms`);
  const hojas = readXlsx(buf).sheets.map((h) => h.name);
  for (const nombre of ['Comprobantes', 'Conceptos', 'Impuestos', 'Pagos', 'Nómina', 'Relacionados']) {
    assert.ok(hojas.includes(nombre), `falta la hoja ${nombre}: ${hojas.join(',')}`);
  }
  const comp = readXlsx(buf).sheets.find((h) => h.name === 'Comprobantes');
  assert.equal(comp.rows.length, N + 1, 'encabezado + 5,000 comprobantes');
  console.log(`  exportación de ${N} CFDI: ${(ms / 1000).toFixed(1)} s · ${(buf.length / 1024).toFixed(0)} KB`);
});

test('Excel de pólizas: incluye la que no tiene partidas y lista las partidas de la otra', async () => {
  const liquidez = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = '102.01' AND is_postable = 1 LIMIT 1", [empresa]);
  const capital = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = '301.01' AND is_postable = 1 LIMIT 1", [empresa]);
  const p = await createPoliza(db, { companyId: empresa, userId, type: 'D', date: '2026-03-05', concept: 'Aportación de capital', lines: [
    { account_id: liquidez.id, debit: 1000000, credit: 0, concept: 'Banco' },
    { account_id: capital.id, debit: 0, credit: 1000000, concept: 'Capital' },
  ], ip: null });
  await changeStatus(db, { companyId: empresa, userId, polizaId: p.polizaId, status: 'autorizada', ip: null });
  // Póliza sin partidas, capturada como cabecera suelta.
  const periodo = await db.get('SELECT id FROM periods WHERE company_id = ? LIMIT 1', [empresa]);
  await insert(db, 'polizas', { company_id: empresa, period_id: periodo.id, type: 'D', number: 99,
    date: '2026-03-06', concept: 'Póliza sin partidas', status: 'borrador', total_debit: 0, total_credit: 0,
    source: 'manual', created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  const buf = await exportarPolizas(db, empresa, { year: 2026, month: 3 });
  const hojas = readXlsx(buf).sheets;
  const pol = hojas.find((h) => h.name === 'Pólizas');
  const par = hojas.find((h) => h.name === 'Partidas');
  assert.equal(pol.rows.length, 3, 'encabezado + 2 pólizas');
  const sinPartidas = pol.rows.find((r) => r.includes('Póliza sin partidas'));
  assert.equal(Number(sinPartidas[9]), 0, 'la póliza sin partidas informa 0 partidas');
  assert.equal(par.rows.length, 3, 'encabezado + 2 partidas de la póliza con movimientos');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
