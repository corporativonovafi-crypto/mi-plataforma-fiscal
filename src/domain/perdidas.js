/**
 * Bloque 4 · Pérdidas fiscales: registro por ejercicio y aplicación en los diez
 * ejercicios siguientes (art. 57 LISR), de la más antigua a la más reciente.
 *
 * La actualización por inflación usa el INPC que capture el usuario en
 * `indices_economicos` (clave INPC, fecha AAAA-MM). Si no hay INPC cargado, el
 * factor es 1 y se avisa en el resultado.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const ANIOS_VIGENCIA = 10;

export async function registrar(db, { companyId, ejercicio, monto }) {
  const anio = Number(ejercicio);
  const n = Math.round(Number(monto) || 0);
  if (!(anio >= 2000 && anio <= 2100)) throw new Error('Ejercicio inválido');
  if (!(n > 0)) throw new Error('La pérdida debe ser mayor a cero');
  const id = await insert(db, 'perdidas_fiscales', { company_id: companyId, ejercicio_origen: anio, monto_original: n, remanente: n,
    inpc_cierre: null, created_at: nowISO(), updated_at: nowISO() });
  return { id, ejercicio: anio, monto: n, remanente: n };
}

/** Periodo normalizado: un año suelto se toma como su diciembre. */
export function normalizarPeriodo(p) {
  const t = String(p || '');
  return /^\d{4}$/.test(t) ? `${t}-12` : t;
}

/** INPC del mes (AAAA-MM); si no está ese mes se acepta el del año (AAAA). */
export async function inpc(db, fecha) {
  const periodo = normalizarPeriodo(fecha);
  const exacto = await db.get("SELECT valor, fecha FROM indices_economicos WHERE clave = 'INPC' AND fecha = ?", [periodo]);
  if (exacto) return { valor: Number(exacto.valor), fecha: exacto.fecha };
  const anio = String(periodo).slice(0, 4);
  const anual = await db.get("SELECT valor, fecha FROM indices_economicos WHERE clave = 'INPC' AND fecha = ?", [anio]);
  return anual ? { valor: Number(anual.valor), fecha: anual.fecha } : null;
}

/**
 * Factor de actualización del mes de origen al mes de aplicación:
 * INPC del mes de aplicación / INPC del mes de cierre del ejercicio de origen.
 */
export async function factorActualizacion(db, origen, destino) {
  const a0 = normalizarPeriodo(origen); const b0 = normalizarPeriodo(destino);
  if (!a0 || !b0 || a0 === b0) return { factor: 1, aviso: null, inpc_origen: null, inpc_destino: null };
  const a = await inpc(db, a0); const b = await inpc(db, b0);
  if (!a || !b) return { factor: 1, aviso: 'Sin INPC cargado para el periodo: se aplica factor 1', inpc_origen: a ? a.valor : null, inpc_destino: b ? b.valor : null };
  return { factor: Number((b.valor / a.valor).toFixed(4)), aviso: null, inpc_origen: a, inpc_destino: b };
}

export async function listar(db, companyId) {
  const rows = await db.all('SELECT * FROM perdidas_fiscales WHERE company_id = ? ORDER BY ejercicio_origen', [companyId]);
  return rows.map((r) => ({ ...r, vigente_hasta: Number(r.ejercicio_origen) + ANIOS_VIGENCIA, agotada: Number(r.remanente) === 0 }));
}

export async function aplicar(db, { companyId, ejercicio, mes = 12, monto }) {
  const anio = Number(ejercicio);
  const m = Number(mes);
  if (!(m >= 1 && m <= 12)) throw new Error('Mes de aplicación inválido');
  const n = Math.round(Number(monto) || 0);
  if (!(n > 0)) throw new Error('El monto a aplicar debe ser mayor a cero');
  const perdidas = await db.all('SELECT * FROM perdidas_fiscales WHERE company_id = ? AND remanente > 0 AND ejercicio_origen >= ? ORDER BY ejercicio_origen, id',
    [companyId, anio - ANIOS_VIGENCIA]);
  let restante = n; const detalle = []; let factorUsado = 1; let aviso = null;
  for (const p of perdidas) {
    if (restante <= 0) break;
    const f = await factorActualizacion(db, `${p.ejercicio_origen}-12`, `${anio}-${String(m).padStart(2, '0')}`);
    if (!factorUsado || f.aviso) aviso = f.aviso;
    factorUsado = f.factor;
    const actualizado = Math.round(Number(p.remanente) * f.factor);
    const aplicar = Math.min(actualizado, restante);
    if (aplicar <= 0) continue;
    const nuevoRemanente = Math.max(0, actualizado - aplicar);
    await db.run('UPDATE perdidas_fiscales SET remanente = ?, updated_at = ? WHERE id = ? AND company_id = ?', [nuevoRemanente, nowISO(), p.id, companyId]);
    await insert(db, 'perdidas_aplicaciones', { company_id: companyId, perdida_id: p.id, ejercicio: anio, monto: aplicar, factor: f.factor, created_at: nowISO() });
    detalle.push({ perdida_id: p.id, ejercicio_origen: Number(p.ejercicio_origen), remanente_antes: Number(p.remanente), factor: f.factor, aplicado: aplicar, remanente: nuevoRemanente });
    restante -= aplicar;
  }
  return { ejercicio: anio, solicitado: n, aplicado: n - restante, no_aplicado: restante, factor: factorUsado, aviso, detalle };
}
