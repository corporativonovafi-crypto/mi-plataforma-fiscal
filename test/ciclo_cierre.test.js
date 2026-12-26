/**
 * B — Ciclo completo del cierre con números exactos, sólo con funciones de la
 * aplicación: cerrar → reabrir → volver a cerrar sin duplicar pólizas.
 * Ejecutar: node --test test/ciclo_cierre.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat } from '../src/domain/sat_catalogo.js';
import { createPoliza, changeStatus } from '../src/domain/polizas.js';
import { cerrarEjercicio, reabrirEjercicio, estadoCierre } from '../src/domain/cierre.js';
import { balanza, balanceGeneral, estadoResultados } from '../src/domain/reportes.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('ciclo_cierre');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'ciclo@ficticio.mx', password: 'Ciclo.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const cid = await insert(db, 'companies', {
  legal_name: 'CICLO DE CIERRE FICTICIO SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
  account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
  created_at: nowISO(), updated_at: nowISO(),
});
await crearCatalogoSat(db, { companyId: cid, userId: S.userId, mask: '3-2-4' });
for (let m = 1; m <= 12; m += 1) {
  await insert(db, 'periods', {
    company_id: cid, year: 2026, month: m, status: 'abierto',
    opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
  });
}

const cuenta = (code) => db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [cid, code]);

async function contabilizar({ date, concept, lines }) {
  const p = await createPoliza(db, { companyId: cid, userId: S.userId, type: 'D', date, concept, lines });
  const id = p.polizaId ?? p.id;
  for (const status of ['autorizada', 'contabilizada']) {
    await changeStatus(db, { companyId: cid, userId: S.userId, polizaId: id, status });
  }
  return id;
}

/** Saldo contable directo (incluye el periodo 13, como el mayor). */
async function saldo(code, desde, hasta) {
  const row = await db.get(
    `SELECT COALESCE(SUM(pl.debit),0) - COALESCE(SUM(pl.credit),0) AS s
       FROM poliza_lines pl JOIN polizas p ON p.id = pl.poliza_id JOIN accounts a ON a.id = pl.account_id
      WHERE pl.company_id = ? AND a.sat_code = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?`,
    [cid, code, desde, hasta],
  );
  return Number(row.s);
}

const banco = await cuenta('10201');
const capital = await cuenta('30101');
const ventas = await cuenta('40101');
const gastos = await cuenta('60101');

// Escenario del encargo: banco 100,000 · venta 50,000 · gasto 20,000.
await contabilizar({ date: '2026-01-02', concept: 'APORTACIÓN DE CAPITAL FICTICIA', lines: [
  { account_id: banco.id, debit: 10000000, credit: 0 },
  { account_id: capital.id, debit: 0, credit: 10000000 },
] });
await contabilizar({ date: '2026-03-15', concept: 'VENTA FICTICIA', lines: [
  { account_id: banco.id, debit: 5000000, credit: 0 },
  { account_id: ventas.id, debit: 0, credit: 5000000 },
] });
await contabilizar({ date: '2026-08-20', concept: 'GASTO FICTICIO', lines: [
  { account_id: gastos.id, debit: 2000000, credit: 0 },
  { account_id: banco.id, debit: 0, credit: 2000000 },
] });

const erAnio = async (year) => {
  const er = await estadoResultados(db, cid, { from: `${year}-01-01`, to: `${year}-12-31` });
  return Number(er.result.utilidadNeta);
};

test('B: cerrar 2026 deja utilidad 30,000 en 304.01 y banco 130,000 en enero 2027', async () => {
  assert.equal(await erAnio(2026), 3000000, 'ER 2026 antes de cerrar = 30,000');

  await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 });

  assert.equal(await erAnio(2026), 3000000, 'ER 2026 = 30,000 tras cerrar');
  assert.equal(await saldo('304.01', '2026-01-01', '2027-01-31'), -3000000, 'desde el 01/01/2027 el resultado está en 304.01 (acreedor 30,000)');
  assert.equal(await saldo('305.01', '2026-01-01', '2027-01-31'), 0, '305.01 queda en cero con el traspaso');

  // Al 31/12 el resultado vive en 305.01 (utilidad del ejercicio); el traspaso
  // a 304.01 es del 01/01 del año siguiente, como manda la regla del cierre.
  const utilidad31 = await saldo('304.01', '2026-01-01', '2026-12-31');
  assert.equal(utilidad31, 0, '304.01 sigue en cero al 31/12');
  const resultado31 = await saldo('305.01', '2026-01-01', '2026-12-31');
  assert.equal(resultado31, -3000000, '305.01 acreedor por 30,000 al 31/12');

  const bg = await balanceGeneral(db, cid, { to: '2027-01-31' });
  assert.equal(Number(bg.activo.total), 13000000, 'banco ene-2027 = 130,000');
  assert.equal(Number(bg.pasivo.total) + Number(bg.capital.total), 13000000, 'balance cuadrado en ene-2027');

  const b = await balanza(db, cid, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(b.balanced, true, 'balanza cuadrada al 31/12');
  const bg2026 = await balanceGeneral(db, cid, { to: '2026-12-31' });
  assert.equal(Number(bg2026.activo.total), 13000000);
  assert.equal(Number(bg2026.pasivo.total) + Number(bg2026.capital.total), 13000000, 'balance cuadrado al 31/12');

  const estado = await estadoCierre(db, { companyId: cid, year: 2026 });
  assert.equal(estado.cerrado, true);
  assert.equal(estado.polizaCierre.date, '2026-12-31', 'la póliza de cierre es del 31/12');
  assert.equal(Number(estado.polizaCierre.periodo ?? 13) !== 0, true);
});

test('B: reabrir deja 304.01 y 305.01 en cero y los periodos abiertos', async () => {
  const r = await reabrirEjercicio(db, { companyId: cid, userId: S.userId, year: 2026, motivo: 'error en el gasto de agosto' });
  assert.equal(r.reabierto, true);
  assert.equal(r.reversiones.length, 2, 'revierte cierre y traspaso');

  assert.equal(await erAnio(2026), 3000000, 'ER 2026 = 30,000 tras reabrir');
  assert.equal(await saldo('304.01', '2026-01-01', '2026-12-31'), 0, '304.01 en cero');
  assert.equal(await saldo('305.01', '2026-01-01', '2026-12-31'), 0, '305.01 en cero');

  const periodos = await db.all('SELECT month, status FROM periods WHERE company_id = ? AND year = 2026', [cid]);
  assert.equal(periodos.length, 13, 'incluye el periodo 13');
  assert.ok(periodos.every((p) => p.status === 'abierto'), 'todos abiertos');

  const estado = await estadoCierre(db, { companyId: cid, year: 2026 });
  assert.equal(estado.cerrado, false, 'ya no hay cierre vigente');
});

test('B: volver a cerrar da los mismos números sin duplicar pólizas', async () => {
  await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 });

  assert.equal(await erAnio(2026), 3000000);
  assert.equal(await saldo('305.01', '2026-01-01', '2027-01-31'), 0, '305.01 en cero tras el traspaso');
  assert.equal(await saldo('304.01', '2026-01-01', '2027-01-31'), -3000000, '304.01 acreedor 30,000');
  const bg = await balanceGeneral(db, cid, { to: '2027-01-31' });
  assert.equal(Number(bg.activo.total), 13000000, 'banco sigue en 130,000, sin doblar');

  const cierres = await db.all(
    `SELECT id FROM polizas WHERE company_id = ? AND concept = 'PÓLIZA DE CIERRE 2026 — CIERRE DE EJERCICIO'
      AND status = 'contabilizada' AND reversed_by IS NULL`,
    [cid],
  );
  assert.equal(cierres.length, 1, 'un solo cierre vigente');
  const traspasos = await db.all(
    `SELECT id FROM polizas WHERE company_id = ? AND concept = 'PÓLIZA DE APERTURA 2027 — CIERRE DE EJERCICIO'
      AND status = 'contabilizada' AND reversed_by IS NULL`,
    [cid],
  );
  assert.equal(traspasos.length, 1, 'un solo traspaso vigente');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
