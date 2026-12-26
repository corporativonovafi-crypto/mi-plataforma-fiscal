/**
 * Sección del balance según el Anexo 24, no según la posición en el catálogo.
 * Ejecutar: node --test test/balance.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { crearCatalogoBase, CATALOGO_BASE } from '../src/domain/plan_cuentas.js';
import { createAccount, ensureOfficialSatCatalog, listAccounts } from '../src/domain/catalogo.js';
import { createPoliza, changeStatus } from '../src/domain/polizas.js';
import { balanceGeneral, categoriaDeAgrupador } from '../src/domain/reportes.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('balance');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'bal@ficticio.mx', password: 'Bal.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const empresa = await insert(db, 'companies', {
  legal_name: 'EMPRESA DE BALANCE SA DE CV',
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
await insert(db, 'periods', {
  company_id: empresa, year: 2026, month: 11, status: 'abierto',
  opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
});

const cuenta = async (code) => db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [empresa, code]);

test('cada cuenta del catálogo base cae en corto o largo plazo según su agrupador', async () => {
  const padres = new Map((await db.all('SELECT code, parent_code FROM sat_account_groups')).map((g) => [g.code, g.parent_code]));
  for (const base of CATALOGO_BASE.filter((c) => c.agrup && (c.type === 'activo' || c.type === 'pasivo'))) {
    const cat = categoriaDeAgrupador(base.agrup, padres);
    assert.ok(cat === 'corto' || cat === 'largo', `${base.code} ${base.name} (${base.agrup}) quedó sin sección`);
    // Activo: 1xx; pasivo: 2xx. La categoría debe ser coherente con el grupo.
    const grupo = Number(base.agrup.split('.')[0][0]);
    assert.equal(grupo, base.type === 'activo' ? 1 : 2);
  }
  // Los códigos de largo plazo van a largo; los de corto, a corto.
  assert.equal(categoriaDeAgrupador('208.01', padres), 'corto');
  assert.equal(categoriaDeAgrupador('251.01', padres), 'largo');
  assert.equal(categoriaDeAgrupador(null, padres), null);
});

test('el IVA trasladado por cobrar queda en pasivo a corto plazo y la liquidez deja de ser nula', async () => {
  await createAccount(db, {
    companyId: empresa, userId: S.userId, code: '2100018', name: 'ACREEDORES A LARGO PLAZO',
    nature: 'A', type: 'pasivo', satCode: '251.01', isPostable: 1,
  });
  const cuentaLargo = await cuenta('2100018');
  const iva = await cuenta('2100003'); // IVA TRASLADADO POR COBRAR, 209.01
  const banco = await cuenta('1100001');
  assert.ok(iva && banco && cuentaLargo.id);

  const fila = await db.get('SELECT * FROM periods WHERE company_id = ? ORDER BY id LIMIT 1', [empresa]);
  const p1 = await createPoliza(db, {
    companyId: empresa, userId: S.userId, type: 'D', date: '2026-11-05', concept: 'VENTA FICTICIA A CREDITO',
    lines: [
      { account_id: banco.id, debit: 100000, credit: 0 },
      { account_id: iva.id, debit: 0, credit: 16000 },
      { account_id: (await cuenta('4100001')).id, debit: 0, credit: 84000 },
    ],
  });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p1.polizaId, status: 'autorizada' });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p1.polizaId, status: 'contabilizada' });

  const p2 = await createPoliza(db, {
    companyId: empresa, userId: S.userId, type: 'D', date: '2026-11-06', concept: 'PRESTAMO FICTICIO A LARGO PLAZO',
    lines: [
      { account_id: banco.id, debit: 50000, credit: 0 },
      { account_id: cuentaLargo.id, debit: 0, credit: 50000 },
    ],
  });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p2.polizaId, status: 'autorizada' });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p2.polizaId, status: 'contabilizada' });

  const bg = await balanceGeneral(db, empresa, { to: '2026-11-30' });
  const corto = bg.pasivo.cortoPlazo.accounts.map((a) => a.code);
  const largo = bg.pasivo.largoPlazo.accounts.map((a) => a.code);
  assert.ok(corto.includes('2100003'), `el IVA por cobrar debe ir a corto plazo: ${corto}`);
  assert.ok(!largo.includes('2100003'));
  assert.ok(largo.includes('2100018'), `el préstamo debe ir a largo plazo: ${largo}`);
  assert.equal(bg.pasivo.cortoPlazo.total, 16000);
  assert.equal(bg.pasivo.largoPlazo.total, 50000);

  const liquidez = bg.activo.circulante.total / bg.pasivo.cortoPlazo.total;
  assert.ok(Number.isFinite(liquidez) && liquidez > 0, `liquidez inválida: ${liquidez}`);
  assert.deepEqual(bg.sinAgrupador, []);
  assert.equal(fila?.id !== undefined, true);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
