/**
 * Bloque 4 · Emisiones EMA (cuotas IMSS) y EBA: importación del desglose por
 * rama y cruce contra lo provisionado o pagado en el periodo.
 *
 * El archivo lo sube el contador (CSV: registro patronal, rama, importe). No se
 * descarga nada del IMSS.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const RAMAS = ['riesgos', 'enfermedades', 'invalidez', 'retiro', 'cesantia', 'infonavit', 'isn'];

export function parsearEmisiones(texto) {
  const out = [];
  for (const linea of String(texto || '').split(/\r?\n/)) {
    const l = linea.trim();
    if (!l) continue;
    const c = l.split(/[,;\t]/).map((x) => x.replace(/^"|"$/g, '').trim());
    // busca el importe: el último campo numérico
    let importe = null; let idx = -1;
    for (let i = c.length - 1; i >= 0; i -= 1) {
      const n = Number(c[i].replace(/[$,\s]/g, ''));
      if (c[i] !== '' && Number.isFinite(n) && /\d/.test(c[i])) { importe = Math.round(n * 100); idx = i; break; }
    }
    if (importe === null) continue;
    const resto = c.filter((_, i) => i !== idx);
    const rama = resto.map((x) => x.toLowerCase()).find((x) => RAMAS.some((r) => x.includes(r))) || null;
    if (!rama) continue;
    const registro = resto.find((x) => /^[A-Z0-9-]{6,}$/i.test(x) && /\d/.test(x) && !x.toLowerCase().includes(rama)) || null;
    out.push({ registro_patronal: registro, rama: RAMAS.find((r) => rama.includes(r)), importe });
  }
  return out;
}

export async function importar(db, { companyId, periodo, texto, fuente = 'archivo' }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo || ''))) throw new Error('Periodo inválido, use AAAA-MM');
  const filas = parsearEmisiones(texto);
  if (!filas.length) throw new Error('No se encontraron renglones con rama e importe');
  await db.run('DELETE FROM ema_emisiones WHERE company_id = ? AND periodo = ?', [companyId, periodo]);
  for (const f of filas) {
    await insert(db, 'ema_emisiones', { company_id: companyId, registro_patronal: f.registro_patronal, periodo, rama: f.rama, importe: f.importe, fuente, created_at: nowISO() });
  }
  return { periodo, renglones: filas.length, total: filas.reduce((s, f) => s + f.importe, 0) };
}

export async function cruzar(db, { companyId, periodo, provisionado = 0 }) {
  const rows = await db.all('SELECT rama, SUM(importe) AS importe FROM ema_emisiones WHERE company_id = ? AND periodo = ? GROUP BY rama ORDER BY rama', [companyId, periodo]);
  const total = rows.reduce((s, r) => s + Number(r.importe), 0);
  const prov = Math.round(Number(provisionado) || 0);
  return { periodo, ramas: rows.map((r) => ({ rama: r.rama, importe: Number(r.importe) })), total, provisionado: prov, diferencia: total - prov };
}
