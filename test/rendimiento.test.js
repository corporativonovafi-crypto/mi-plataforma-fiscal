/**
 * Rendimiento con 10,000 pólizas y 100,000 partidas: las listas paginadas y la
 * balanza deben responder en menos de 1 segundo.
 * Ejecutar: node --test test/rendimiento.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { listPolizas } from '../src/domain/polizas.js';
import { balanza } from '../src/domain/reportes.js';
import { nowISO } from '../src/core/util.js';

const POLIZAS = 10000;
const PARTIDAS_POR_POLIZA = 10;
const MAX_MS = 1000;

const T = await createTestDb('rendimiento');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'rend@ficticio.mx', password: 'Rend.Ficticio.2026' });

/** Inserta filas en bloques para que la carga no domine la medición. */
async function insertarBloques(tabla, columnas, filas, tam = 200) {
  for (let i = 0; i < filas.length; i += tam) {
    const bloque = filas.slice(i, i + tam);
    const marcas = bloque.map(() => `(${columnas.map(() => '?').join(',')})`).join(',');
    await db.run(
      `INSERT INTO ${tabla} (${columnas.join(',')}) VALUES ${marcas}`,
      bloque.flat(),
    );
  }
}

test('carga: 10,000 pólizas con 100,000 partidas', async () => {
  const periodo = await db.get('SELECT id FROM periods WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  const cuentas = await db.all('SELECT id, code, name FROM accounts WHERE company_id = ? LIMIT 2', [S.companyId]);
  assert.equal(cuentas.length, 2);

  const polizas = [];
  for (let i = 0; i < POLIZAS; i += 1) {
    const fecha = new Date(Date.UTC(2026, 0, 1) + (i % 330) * 86400000).toISOString().slice(0, 10);
    polizas.push([
      S.companyId, periodo.id, 'D', i + 1, fecha, `POLIZA FICTICIA ${i + 1}`, 'contabilizada',
      100000, 100000, 'carga', 1, nowISO(), nowISO(),
    ]);
  }
  await insertarBloques(
    'polizas',
    ['company_id', 'period_id', 'type', 'number', 'date', 'concept', 'status', 'total_debit', 'total_credit', 'source', 'version', 'created_at', 'updated_at'],
    polizas,
  );

  const ids = await db.all('SELECT id FROM polizas WHERE company_id = ? ORDER BY id', [S.companyId]);
  const lineas = [];
  for (const p of ids) {
    for (let n = 1; n <= PARTIDAS_POR_POLIZA; n += 1) {
      const cuenta = cuentas[(n - 1) % 2];
      lineas.push([
        S.companyId, p.id, n, cuenta.id, cuenta.code, cuenta.name,
        n % 2 === 1 ? 10000 : 0, n % 2 === 1 ? 0 : 10000,
        `PARTIDA ${n}`, nowISO(),
      ]);
    }
  }
  await insertarBloques(
    'poliza_lines',
    ['company_id', 'poliza_id', 'line_no', 'account_id', 'account_code', 'account_name', 'debit', 'credit', 'concept', 'created_at'],
    lineas,
  );

  const nPolizas = Number((await db.get('SELECT COUNT(*) AS n FROM polizas WHERE company_id = ?', [S.companyId])).n);
  const nLineas = Number((await db.get('SELECT COUNT(*) AS n FROM poliza_lines WHERE company_id = ?', [S.companyId])).n);
  assert.equal(nPolizas, POLIZAS);
  assert.equal(nLineas, POLIZAS * PARTIDAS_POR_POLIZA);
});

test('lista de pólizas paginada en menos de 1 s', async () => {
  const t0 = Date.now();
  const pagina = await listPolizas(db, S.companyId, { limit: 50, offset: 5000 });
  const ms = Date.now() - t0;
  assert.equal(pagina.rows.length, 50);
  assert.equal(pagina.total, POLIZAS);
  assert.ok(ms < MAX_MS, `${engineLabel()}: la página tardó ${ms} ms`);
  console.log(`${engineLabel()}: lista página 5000-5050 → ${ms} ms`);
});

test('lista filtrada por texto y rango en menos de 1 s', async () => {
  const t0 = Date.now();
  const pagina = await listPolizas(db, S.companyId, { text: 'POLIZA FICTICIA 99', from: '2026-01-01', to: '2026-12-31', limit: 50 });
  const ms = Date.now() - t0;
  assert.ok(pagina.rows.length > 0);
  assert.ok(ms < MAX_MS, `${engineLabel()}: la búsqueda tardó ${ms} ms`);
  console.log(`${engineLabel()}: búsqueda por texto → ${ms} ms, ${pagina.rows.length} filas`);
});

test('balanza del ejercicio en menos de 1 s', async () => {
  const t0 = Date.now();
  const b = await balanza(db, S.companyId, { from: '2026-01-01', to: '2026-12-31' });
  const ms = Date.now() - t0;
  assert.ok(b.rows.length >= 2);
  assert.ok(ms < MAX_MS, `${engineLabel()}: la balanza tardó ${ms} ms`);
  console.log(`${engineLabel()}: balanza → ${ms} ms, ${b.rows.length} cuentas`);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
