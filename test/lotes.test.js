/**
 * Proceso mensual por lotes: 3,000 movimientos ficticios, sin que ninguna
 * llamada se acerque al límite de 30 s de una función serverless.
 * Ejecutar: node --test test/lotes.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { iniciarProcesoMes, avanzarProcesoMes, ejecutarProcesoMesCompleto } from '../src/domain/lotes.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('lotes');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'lotes@ficticio.mx', password: 'Lotes.Ficticio.2026' });
const banco = await db.get('SELECT id FROM bank_accounts WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);

test('preparación: 3,000 movimientos bancarios ficticios', async () => {
  assert.ok(banco, 'la empresa de prueba debe tener cuenta bancaria');
  const base = new Date('2026-11-01T00:00:00Z');
  for (let i = 0; i < 3000; i += 1) {
    const dia = new Date(base.getTime() + (i % 28) * 86400000).toISOString().slice(0, 10);
    const monto = 1000 + (i % 500);
    await insert(db, 'bank_transactions', {
      company_id: S.companyId,
      bank_account_id: banco.id,
      date: dia,
      reference: `LOTE-${i}`,
      description: `MOVIMIENTO FICTICIO ${i}`,
      beneficiary: 'PROVEEDOR FICTICIO SA DE CV',
      amount: -monto,
      withdrawal: monto,
      deposit: 0,
      currency: 'MXN',
      dedupe_hash: `lote-${i}`,
      status: 'sin_contabilizar',
      created_at: nowISO(),
      updated_at: nowISO(),
    });
  }
  const n = await db.get('SELECT COUNT(*) AS n FROM bank_transactions WHERE company_id = ?', [S.companyId]);
  assert.equal(Number(n.n), 3000);
});

test('el trabajo se crea con el total del periodo y arranca en cero', async () => {
  const { job, reanudado } = await iniciarProcesoMes(db, { companyId: S.companyId, year: 2026, month: 11, userId: S.userId });
  assert.equal(reanudado, false);
  assert.equal(Number(job.total), 3000);
  assert.equal(Number(job.cursor_id), 0);
  assert.equal(job.status, 'pendiente');

  // Volver a iniciar el mismo mes reanuda el trabajo, no crea otro.
  const otra = await iniciarProcesoMes(db, { companyId: S.companyId, year: 2026, month: 11, userId: S.userId });
  assert.equal(otra.reanudado, true);
  assert.equal(otra.job.id, job.id);
});

test('cada llamada procesa un tramo, guarda el cursor y tarda menos de 30 s', async () => {
  const { job } = await iniciarProcesoMes(db, { companyId: S.companyId, year: 2026, month: 11, userId: S.userId });
  let actual = job;
  let llamadas = 0;
  let peor = 0;
  const cursores = [];

  while (actual.status !== 'terminado' && llamadas < 60) {
    const t0 = Date.now();
    const r = await avanzarProcesoMes(db, { companyId: S.companyId, jobId: job.id, lote: 250, userId: S.userId });
    const ms = Date.now() - t0;
    peor = Math.max(peor, ms);
    assert.ok(ms < 30000, `una llamada tardó ${ms} ms`);
    assert.ok(r.hechos <= 250, `el tramo no debe pasar de 250: ${r.hechos}`);
    actual = r.job;
    llamadas += 1;
    cursores.push(Number(actual.cursor_id));

    // Reanudable: el cursor quedó guardado y no retrocede.
    const guardado = await db.get('SELECT cursor_id, processed FROM process_jobs WHERE id = ?', [job.id]);
    assert.equal(Number(guardado.cursor_id), Number(actual.cursor_id));
    if (cursores.length > 1) assert.ok(cursores.at(-1) >= cursores.at(-2));
  }

  assert.equal(actual.status, 'terminado');
  assert.equal(Number(actual.processed), 3000);
  assert.ok(llamadas >= 12, `3,000 movimientos en tramos de 250 son al menos 12 llamadas (fueron ${llamadas})`);
  console.log(`${engineLabel()}: ${llamadas} llamadas, peor ${peor} ms, cursor final ${actual.cursor_id}`);
});

test('volver a correr el mes no duplica pólizas', async () => {
  const antes = Number((await db.get('SELECT COUNT(*) AS n FROM polizas WHERE company_id = ?', [S.companyId])).n);
  const { job } = await iniciarProcesoMes(db, { companyId: S.companyId, year: 2026, month: 11, userId: S.userId });
  let actual = job;
  let vueltas = 0;
  while (actual.status !== 'terminado' && vueltas < 40) {
    actual = (await avanzarProcesoMes(db, { companyId: S.companyId, jobId: job.id, lote: 250, userId: S.userId })).job;
    vueltas += 1;
  }
  const despues = Number((await db.get('SELECT COUNT(*) AS n FROM polizas WHERE company_id = ?', [S.companyId])).n);
  assert.equal(despues, antes, 'los movimientos ya contabilizados no se vuelven a postear');
});

test('ejecutarProcesoMesCompleto deja el trabajo terminado', async () => {
  const { job, tramos } = await ejecutarProcesoMesCompleto(db, { companyId: S.companyId, year: 2026, month: 12, userId: S.userId });
  assert.equal(job.status, 'terminado');
  assert.equal(Number(job.total), 0, 'diciembre no tiene movimientos');
  assert.equal(tramos, 0, 'sin movimientos no hay tramos');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
