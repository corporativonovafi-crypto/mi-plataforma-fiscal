/**
 * Punto 7 · Antigüedad de saldos. Caso escrito a mano (centavos):
 *
 *   Cliente AAA: factura 116,000 del 15/01 pagada; factura 58,000 del 10/02
 *                cobrada 29,000 el 20/02 → saldo 29,000, 33 días al 15/03.
 *   Cliente BBB: factura 34,800 del 20/12/2025 sin pagar → 85 días, 61-90.
 *   Proveedor PPP: factura 100,000 del 01/03 sin pagar → 14 días, 0-30.
 *   Corte 15/03/2026.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { saldosPorTercero, estadoDeCuenta } from '../src/domain/antiguedad.js';

let db; let T; let empresa;

test('preparación', async () => {
  T = await createTestDb('antiguedad');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'antiguedad@ficticio.mx', password: 'Antiguedad.Ficticia.2026' });
  empresa = S.companyId;
  const factura = (o) => insert(db, 'cfdi', {
    company_id: empresa, version: '4.0', type: 'I', fecha: o.fecha, subtotal: o.total - Math.round(o.total * 0.16 / 1.16),
    iva_trasladado: Math.round(o.total * 0.16 / 1.16), total: o.total, moneda: 'MXN', is_issued: o.emitida ? 1 : 0,
    rfc_emisor: o.emitida ? 'EEE010101EE1' : o.rfc, nombre_emisor: o.emitida ? 'EMPresa ficticia'.toUpperCase() : 'PROVEEDOR FICTICIO',
    rfc_receptor: o.emitida ? o.rfc : 'EEE010101EE1', nombre_receptor: o.emitida ? o.nombre : 'EMPRESA FICTICIA',
    estado_sat: 'vigente', uuid: o.uuid, created_at: nowISO(), updated_at: nowISO(),
  });
  await factura({ uuid: 'A1', fecha: '2026-01-15T10:00:00', total: 11600000, rfc: 'AAA010101AA1', nombre: 'CLIENTE AAA', emitida: true });
  await factura({ uuid: 'A2', fecha: '2026-02-10T10:00:00', total: 5800000, rfc: 'AAA010101AA1', nombre: 'CLIENTE AAA', emitida: true });
  await factura({ uuid: 'B1', fecha: '2025-12-20T10:00:00', total: 3480000, rfc: 'BBB010101BB1', nombre: 'CLIENTE BBB', emitida: true });
  await factura({ uuid: 'P1', fecha: '2026-03-01T10:00:00', total: 10000000, rfc: 'PPP010101PP1', nombre: 'PROVEEDOR PPP', emitida: false });
  // Cobro de A1 completo (complemento de pago) y parcial de A2.
  const comp = await insert(db, 'cfdi', {
    company_id: empresa, version: '4.0', type: 'P', fecha: '2026-01-20T10:00:00', subtotal: 0, total: 0,
    moneda: 'MXN', is_issued: 1, rfc_emisor: 'EEE010101EE1', nombre_emisor: 'EMPRESA FICTICIA',
    rfc_receptor: 'AAA010101AA1', nombre_receptor: 'CLIENTE AAA', estado_sat: 'vigente', uuid: 'PAGO-1',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await insert(db, 'cfdi_payments', { company_id: empresa, cfdi_id: comp, related_uuid: 'A1', fecha_pago: '2026-01-20', monto: 11600000, created_at: nowISO() });
  await insert(db, 'cfdi_payments', { company_id: empresa, cfdi_id: comp, related_uuid: 'A2', fecha_pago: '2026-02-20', monto: 2900000, created_at: nowISO() });
  console.log(`  motor: ${engineLabel()}`);
});

test('antigüedad: tramos 0-30, 31-60, 61-90 y +90 contra el corte', async () => {
  const r = await saldosPorTercero(db, empresa, { al: '2026-03-15' });
  const aaa = r.terceros.find((t) => t.rfc === 'AAA010101AA1');
  assert.equal(aaa.total, 2900000, 'cliente AAA debe 29,000');
  assert.equal(aaa.buckets.d31_60, 2900000, 'los 29,000 caen en 31-60 (33 días)');
  assert.equal(aaa.documentos.length, 1, 'la factura pagada ya no aparece');
  assert.equal(aaa.documentos[0].dias, 33);
  const bbb = r.terceros.find((t) => t.rfc === 'BBB010101BB1');
  assert.equal(bbb.buckets.d61_90, 3480000, 'cliente BBB: 85 días → 61-90');
  const ppp = r.terceros.find((t) => t.rfc === 'PPP010101PP1');
  assert.equal(ppp.tipo, 'proveedor');
  assert.equal(ppp.buckets.d0_30, 10000000, 'proveedor PPP: 14 días → 0-30');
  assert.deepEqual(r.totales, { d0_30: 10000000, d31_60: 2900000, d61_90: 3480000, mas90: 0, total: 16380000 });
});

test('antigüedad: con corte tardío todo se va a más de 90 días', async () => {
  const r = await saldosPorTercero(db, empresa, { al: '2026-07-01' });
  const aaa = r.terceros.find((t) => t.rfc === 'AAA010101AA1');
  assert.equal(aaa.buckets.mas90, 2900000, 'AAA pasa a más de 90 días');
  const e = await estadoDeCuenta(db, empresa, { rfc: 'BBB010101BB1', al: '2026-03-15' });
  assert.equal(e.total, 3480000);
  assert.equal(e.documentos[0].uuid, 'B1');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
