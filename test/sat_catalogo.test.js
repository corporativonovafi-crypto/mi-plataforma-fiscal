/**
 * Catálogo por omisión a partir del Anexo 24 (máscara 3-2-4).
 * Ejecutar: node --test test/sat_catalogo.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat, naturalezaDe, codigoPlataforma, codigoVisible, tipoDe } from '../src/domain/sat_catalogo.js';
import { createAccount } from '../src/domain/catalogo.js';
import { validarMascara } from '../src/domain/plan_cuentas.js';
import { createPoliza as crearPoliza } from '../src/domain/polizas.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('satcatalogo');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'sat@ficticio.mx', password: 'Sat.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const empresa = await insert(db, 'companies', {
  legal_name: 'EMPRESA SAT SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
  account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
  created_at: nowISO(), updated_at: nowISO(),
});
const r = await crearCatalogoSat(db, { companyId: empresa, userId: S.userId, mask: '3-2-4' });
await insert(db, 'periods', {
  company_id: empresa, year: 2026, month: 11, status: 'abierto',
  opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
});

test('la empresa nace con mayores y subcuentas del Anexo 24', async () => {
  assert.equal(r.mask, '3-2-4');
  assert.ok(r.nivel1 > 50, `mayores: ${r.nivel1}`);
  assert.ok(r.nivel2 > 500, `subcuentas: ${r.nivel2}`);
  const cuenta = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '102'", [empresa]);
  assert.equal(cuenta.level, 1);
  assert.equal(cuenta.sat_code, '102');
  assert.equal(cuenta.is_postable, 0, 'un mayor con hijas no acepta movimientos');
  const sub = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '10201'", [empresa]);
  assert.equal(sub.level, 2);
  assert.equal(sub.sat_code, '102.01');
  assert.equal(sub.parent_id, cuenta.id);
  assert.equal(sub.is_postable, 1, 'la subcuenta sin hijas sí acepta pólizas');
  assert.deepEqual(validarMascara('3-2-4').largos, [3, 5, 9]);
});

test('naturaleza por grupo con las excepciones del Anexo 24', () => {
  assert.equal(naturalezaDe('102.01'), 'D', 'activo deudor');
  assert.equal(naturalezaDe('171.04'), 'A', 'depreciación acumulada acreedora');
  assert.equal(naturalezaDe('108.01'), 'A', 'estimación de cuentas incobrables');
  assert.equal(naturalezaDe('402.01'), 'D', 'devoluciones sobre ingresos');
  assert.equal(naturalezaDe('503.01'), 'A', 'devoluciones sobre compras');
  assert.equal(naturalezaDe('701.10'), 'D');
  assert.equal(naturalezaDe('702.01'), 'A');
  assert.equal(naturalezaDe('201.01'), 'A', 'pasivo acreedor');
  assert.equal(naturalezaDe('301.01'), 'A', 'capital acreedor');
  assert.equal(naturalezaDe('601.01'), 'D', 'gasto deudor');
  assert.equal(naturalezaDe('899.01', 'ORDEN DEUDORA'), 'D');
  assert.equal(naturalezaDe('899.01', 'CONTRA CUENTA DE ORDEN'), 'A');
  assert.equal(tipoDe('701.10'), 'rif');
});

test('códigos: se guardan sin guiones y se muestran agrupados', () => {
  assert.equal(codigoPlataforma('102', '3-2-4'), '102');
  assert.equal(codigoPlataforma('102.01', '3-2-4'), '10201');
  assert.equal(codigoVisible('102010001', '3-2-4'), '102-01-0001');
  assert.equal(codigoVisible('10201', '3-2-4'), '102-01');
});

test('al crear una hija con movimientos se pide traspasarlos primero', async () => {
  await createAccount(db, {
    companyId: empresa, userId: S.userId, code: '102010001', name: 'BBVA 1234',
    parent_id: (await db.get("SELECT id FROM accounts WHERE company_id = ? AND code = '10201'", [empresa])).id,
    nature: 'D', type: 'activo', satCode: '102.01', isPostable: 1,
  });
  const bbva = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '102010001'", [empresa]);
  assert.equal(bbva.level, 3);
  assert.equal(bbva.sat_code, '102.01', 'hereda el agrupador del padre');

  // La cuenta 102-01 ya no acepta movimientos porque tiene una hija.
  const padre = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '10201'", [empresa]);
  assert.equal(padre.is_postable, 0);
});

test('no deja colgar una hija de una cuenta con movimientos', async () => {
  // Con 3-2-3-3 hay cuatro niveles: el tercero puede tener movimientos y recibir
  // una hija, pero primero hay que traspasarlos.
  const otra = await insert(db, 'companies', {
    legal_name: 'EMPRESA SAT 4 NIVELES SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
    account_mask: '3-2-3-3', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await crearCatalogoSat(db, { companyId: otra, userId: S.userId, mask: '3-2-3-3' });
  await insert(db, 'periods', {
    company_id: otra, year: 2026, month: 11, status: 'abierto',
    opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
  });
  const padreSat = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '10201'", [otra]);
  await createAccount(db, {
    companyId: otra, userId: S.userId, code: '10201001', name: 'BBVA 1234', parent_id: padreSat.id,
    nature: 'D', type: 'activo', satCode: '102.01', isPostable: 1,
  });
  const nivel3 = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '10201001'", [otra]);
  const contrapartida = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '40101'", [otra]);
  await crearPoliza(db, {
    companyId: otra, userId: S.userId, type: 'D', date: '2026-11-02', concept: 'APERTURA FICTICIA',
    lines: [
      { account_id: nivel3.id, debit: 1000, credit: 0 },
      { account_id: contrapartida.id, debit: 0, credit: 1000 },
    ],
  });
  await assert.rejects(
    () => createAccount(db, {
      companyId: otra, userId: S.userId, code: '10201001001', name: 'SUBCUENTA DE PRUEBA',
      parent_id: nivel3.id, nature: 'D', type: 'activo', satCode: '102.01',
    }),
    /Traspáselos/,
  );
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
