/**
 * Retención de ISR: el tipo declarado en el proveedor manda sobre la clave del
 * CFDI, y la heurística sólo propone cuando el tercero no tiene tipo.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { crearCatalogoBase } from '../src/domain/plan_cuentas.js';
import { buildProvision, cuentaIsrRetenido } from '../src/domain/provisiones.js';
import { retencionSugerida } from '../src/domain/cfdi.js';
import { resolveAccounts } from '../src/domain/catalogo.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('retenciones');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'ret@ficticio.mx', password: 'Ret.Ficticio.2026' });

const empresa = await insert(db, 'companies', {
  legal_name: 'EMPRESA DE RETENCIONES SA DE CV',
  rfc: 'XAXX010101000',
  tax_regime: '601',
  currency: 'MXN',
  account_mask: '4-3-3',
  fiscal_year: 2026,
  is_active: 1,
  is_demo: 1,
  settings: '{}',
  created_at: nowISO(),
  updated_at: nowISO(),
});
await crearCatalogoBase(db, { companyId: empresa, userId: S.userId, mask: '4-3-3', base: 'base' });
const { accounts } = await resolveAccounts(db, empresa);

const cfdi = (uuid, clave, isr) => ({
  company_id: empresa,
  uuid,
  version: '4.0',
  type: 'I',
  is_issued: 0,
  rfc_emisor: 'PROV010101AA1',
  nombre_emisor: 'ARRENDADOR FICTICIO SA DE CV',
  rfc_receptor: 'XAXX010101000',
  nombre_receptor: 'EMPRESA DE RETENCIONES SA DE CV',
  fecha: '2026-11-10T10:00:00',
  subtotal: 100000,
  total: 106000,
  iva_trasladado: 16000,
  iva_retenido: 0,
  isr_retenido: isr,
  moneda: 'MXN',
  forma_pago: '03',
  metodo_pago: 'PUE',
  estado_sat: 'vigente',
  estado_contable: 'sin_contabilizar',
  source: 'manual',
  created_at: nowISO(),
  updated_at: nowISO(),
});

test('proveedor marcado como arrendamiento: la retención va a 216.03 aunque la clave no sea 801315xx', async () => {
  await insert(db, 'third_parties', {
    company_id: empresa,
    rfc: 'PROV010101AA1',
    name: 'ARRENDADOR FICTICIO SA DE CV',
    kind: 'proveedor',
    diot_type: '04',
    is_foreign: 0,
    isr_retention_type: 'arrendamiento',
    isr_retention_origin: 'manual',
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  const id = await insert(db, 'cfdi', cfdi('RET-ARREND-0001', '43232408', 10000));
  await insert(db, 'cfdi_items', {
    company_id: empresa, cfdi_id: id, line_no: 1, clave_prod_serv: '43232408',
    descripcion: 'ALQUILER FICTICIO', cantidad: 1, unidad: 'Servicio', valor_unitario: 100000, importe: 100000,
    created_at: nowISO(),
  });
  const row = await db.get('SELECT * FROM cfdi WHERE id = ?', [id]);

  const p = await buildProvision(db, empresa, row);
  const linea = p.lines.find((l) => l.account_id === accounts.isrPorPagarArrendamiento.id);
  assert.ok(linea, `no se usó 216.03: ${JSON.stringify(p.lines.map((l) => l.account_id))}`);
  assert.equal(linea.credit, 10000, 'la retención son $100.00');
  assert.equal(accounts.isrPorPagarArrendamiento.code, '2100015');
  assert.equal(accounts.isrPorPagarArrendamiento.sat_code, '216.03');
});

test('sin tipo declarado se aplica la clave 801315xx y la retención va a 216.03', async () => {
  const row = await db.get("SELECT * FROM third_parties WHERE company_id = ? AND rfc = 'PROV010101AA1'", [empresa]);
  assert.equal(row.isr_retention_type, 'arrendamiento');
  // Sin tipo en el tercero, se resuelve por la clave de producto.
  const cuenta = cuentaIsrRetenido({ clave_prod_serv: '80131501' }, accounts, null);
  assert.equal(cuenta.id, accounts.isrPorPagarArrendamiento.id);
  const servicios = cuentaIsrRetenido({ clave_prod_serv: '84111506' }, accounts, null);
  assert.equal(servicios.id, accounts.isrPorPagarServicios.id);
});

test('la heurística propone arrendamiento sólo para la clave de alquiler', () => {
  assert.equal(retencionSugerida('80131501'), 'arrendamiento');
  assert.equal(retencionSugerida('80131500'), 'arrendamiento');
  assert.equal(retencionSugerida('84111506'), 'servicios');
  assert.equal(retencionSugerida(''), 'servicios');
});

test('el tipo declarado gana sobre la clave cuando apuntan a cuentas distintas', () => {
  const servicios = cuentaIsrRetenido({ clave_prod_serv: '84111506' }, accounts, { isr_retention_type: 'arrendamiento' });
  assert.equal(servicios.id, accounts.isrPorPagarArrendamiento.id);
  const sueldos = cuentaIsrRetenido({ clave_prod_serv: '80131501' }, accounts, { isr_retention_type: 'sueldos' });
  assert.equal(sueldos.id, accounts.isrPorPagarSueldos.id);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
