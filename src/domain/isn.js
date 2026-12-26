/**
 * Bloque 4 · Impuesto sobre nómina (ISN) por estado.
 *
 * La tasa es estatal y cambia con el tiempo: vive en `isn_tarifas` con fuente y
 * vigencia. El cálculo es tasa × base gravable (sueldos y asimilados del
 * periodo) y, si se pide, se compara contra lo provisionado en la cuenta
 * configurable.
 */

import { insert } from '../db/index.js';

export async function guardarTarifa(db, { estado, tasa, fuente, vigenciaDesde, vigenciaHasta = null }) {
  if (!estado) throw new Error('Indique el estado');
  const t = Number(tasa);
  if (!(t >= 0 && t <= 100)) throw new Error('La tasa debe estar entre 0 y 100');
  const id = await insert(db, 'isn_tarifas', { estado: String(estado).trim(), tasa: t, fuente: fuente || null, vigencia_desde: vigenciaDesde || null, vigencia_hasta: vigenciaHasta });
  return { id, estado, tasa: t };
}

export async function listarTarifas(db) {
  return db.all('SELECT * FROM isn_tarifas ORDER BY estado, vigencia_desde DESC');
}

export async function tarifaVigente(db, estado, fecha) {
  const row = await db.get(
    `SELECT * FROM isn_tarifas WHERE estado = ? AND (vigencia_desde IS NULL OR vigencia_desde <= ?)
       AND (vigencia_hasta IS NULL OR vigencia_hasta >= ?) ORDER BY vigencia_desde DESC`, [estado, fecha, fecha]);
  if (!row) throw new Error(`No hay tarifa de ISN vigente para ${estado} al ${fecha}`);
  return row;
}

export function calcularIsn(base, tasa) {
  const b = Math.round(Number(base) || 0);
  if (!(b > 0)) throw new Error('La base gravable debe ser mayor a cero');
  return { base: b, tasa: Number(tasa), impuesto: Math.round((b * Number(tasa)) / 100) };
}

export async function calcular(db, { estado, fecha, base, provisionado = 0 }) {
  const t = await tarifaVigente(db, estado, fecha);
  const c = calcularIsn(base, t.tasa);
  const prov = Math.round(Number(provisionado) || 0);
  return { ...c, estado, fuente: t.fuente, vigencia_desde: t.vigencia_desde, provisionado: prov, diferencia: c.impuesto - prov };
}
