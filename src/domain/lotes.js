/**
 * Proceso mensual por lotes, reanudable.
 *
 * Una función serverless de Vercel no puede tardar minutos: se guarda un
 * cursor en la base y cada llamada procesa un tramo acotado de movimientos.
 * Si la función muere a la mitad, la siguiente llamada retoma desde el cursor
 * y no repite lo ya contabilizado (autoProcess omite movimientos con póliza).
 */

import { insert, update } from '../db/index.js';
import { autoProcess } from './contabilizador.js';
import { monthRange } from '../core/util.js';
import { nowISO, json } from '../core/util.js';

export const LOTE_POR_OMISION = 100;

/** Crea (o reutiliza) el trabajo del mes y deja el cursor en cero. */
export async function iniciarProcesoMes(db, { companyId, year, month, userId = null }) {
  const y = Number(year);
  const m = Number(month);
  const { from, to } = monthRange(y, m);
  const existente = await db.get(
    "SELECT * FROM process_jobs WHERE company_id = ? AND year = ? AND month = ? AND status IN ('pendiente','en_curso')",
    [companyId, y, m],
  );
  if (existente) return { job: existente, reanudado: true };

  const total = Number(
    (await db.get(
      `SELECT COUNT(*) AS n FROM bank_transactions
       WHERE company_id = ? AND date BETWEEN ? AND ? AND poliza_id IS NULL`,
      [companyId, from, to],
    ))?.n || 0,
  );
  const id = await insert(db, 'process_jobs', {
    company_id: companyId,
    year: y,
    month: m,
    status: total ? 'pendiente' : 'terminado',
    cursor_id: 0,
    total,
    processed: 0,
    committed: 0,
    pending: 0,
    created_by: userId,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  const job = await db.get('SELECT * FROM process_jobs WHERE id = ?', [id]);
  return { job, reanudado: false };
}

/**
 * Procesa como máximo `lote` movimientos y devuelve el avance.
 * Pensado para llamadas cortas: el cliente repite hasta `terminado`.
 */
export async function avanzarProcesoMes(db, { companyId, jobId, lote = LOTE_POR_OMISION, userId = null, ip = null, minConfidence = 85 }) {
  const job = await db.get('SELECT * FROM process_jobs WHERE company_id = ? AND id = ?', [companyId, jobId]);
  if (!job) {
    const err = new Error('El trabajo no existe.');
    err.status = 404;
    throw err;
  }
  if (job.status === 'terminado') {
    return { job, hechos: 0, terminado: true, resultados: { processed: 0, committed: 0, pending: 0 } };
  }

  const { from, to } = monthRange(Number(job.year), Number(job.month));
  const tam = Math.max(1, Math.min(Number(lote) || LOTE_POR_OMISION, 500));
  const filas = await db.all(
    `SELECT id FROM bank_transactions
     WHERE company_id = ? AND date BETWEEN ? AND ? AND id > ?
     ORDER BY id LIMIT ?`,
    [companyId, from, to, Number(job.cursor_id) || 0, tam],
  );

  let resultados = { processed: 0, committed: 0, pending: 0 };
  let cursor = Number(job.cursor_id) || 0;
  if (filas.length) {
    const ids = filas.map((f) => f.id);
    resultados = await autoProcess(db, {
      companyId,
      userId,
      transactionIds: ids,
      minConfidence,
      ip,
    });
    cursor = ids[ids.length - 1];
  }

  const processed = Number(job.processed) + resultados.processed;
  const committed = Number(job.committed) + resultados.committed;
  const pending = Number(job.pending) + resultados.pending;
  const terminado = !filas.length || (Number(job.total) > 0 && processed >= Number(job.total));
  await update(db, 'process_jobs', job.id, {
    cursor_id: cursor,
    processed,
    committed,
    pending,
    status: terminado ? 'terminado' : 'en_curso',
    finished_at: terminado ? nowISO() : null,
    updated_at: nowISO(),
  });
  const actualizado = await db.get('SELECT * FROM process_jobs WHERE id = ?', [job.id]);
  return { job: actualizado, hechos: filas.length, terminado, resultados };
}

/** Corre el trabajo completo por tramos (para pruebas y trabajos internos). */
export async function ejecutarProcesoMesCompleto(db, { companyId, year, month, userId = null, lote = LOTE_POR_OMISION, maxTramos = 1000 }) {
  const { job } = await iniciarProcesoMes(db, { companyId, year, month, userId });
  let actual = job;
  let tramos = 0;
  const inicio = Date.now();
  while (actual.status !== 'terminado' && tramos < maxTramos) {
    const r = await avanzarProcesoMes(db, { companyId, jobId: actual.id, lote, userId });
    actual = r.job;
    tramos += 1;
  }
  return { job: actual, tramos, ms: Date.now() - inicio };
}

/** Fila serializable para la interfaz. */
export const jobResumen = (job) => ({
  id: job.id,
  year: job.year,
  month: job.month,
  status: job.status,
  total: Number(job.total),
  processed: Number(job.processed),
  committed: Number(job.committed),
  pending: Number(job.pending),
  avance: Number(job.total) ? Math.round((Number(job.processed) / Number(job.total)) * 100) : 100,
  detalle: json(job),
});
