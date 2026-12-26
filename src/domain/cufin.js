/**
 * Bloque 4 · CUFIN y CUCA.
 *
 * CUFIN: utilidad fiscal neta (UFIN) = utilidad fiscal − ISR del ejercicio −
 * PTU; CUFIN final = CUFIN inicial + UFIN − dividendos pagados. Si los
 * dividendos rebasan la CUFIN, el excedente paga el 42.86 % (art. 11 LISR).
 * CUCA: capital de aportación actualizado por INPC, más aportaciones y menos
 * reembolsos.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';
import { inpc } from './perdidas.js';

export const TASA_EXCEDENTE = 0.4286;

export function calcularCufin({ saldoInicial, utilidadFiscal, isrEjercicio = 0, ptu = 0, dividendos = 0, acciones = 0 }) {
  const inicial = Math.round(Number(saldoInicial) || 0);
  const utilidad = Math.round(Number(utilidadFiscal) || 0);
  const isr = Math.max(0, Math.round(Number(isrEjercicio) || 0));
  const ptuN = Math.max(0, Math.round(Number(ptu) || 0));
  const div = Math.max(0, Math.round(Number(dividendos) || 0));
  const ufin = utilidad - isr - ptuN;
  const disponible = inicial + ufin;
  const excedente = Math.max(0, div - disponible);
  const isrDividendos = Math.round(excedente * TASA_EXCEDENTE);
  const saldoFinal = Math.max(0, disponible - div);
  const n = Math.max(0, Math.round(Number(acciones) || 0));
  // CUFIN por acción: el saldo final entre las acciones en circulación (sólo informativo).
  const porAccion = n > 0 ? Math.round(saldoFinal / n) : null;
  return { saldo_inicial: inicial, utilidad_fiscal: utilidad, isr_ejercicio: isr, ptu: ptuN, ufin, dividendos: div,
    excedente, isr_dividendos: isrDividendos, saldo_final: saldoFinal, acciones: n, cufin_por_accion: porAccion };
}

export function calcularCuca({ saldoInicial, inpcInicio = 1, inpcFinal = 1, aportaciones = 0, reembolsos = 0 }) {
  const inicial = Math.round(Number(saldoInicial) || 0);
  const f = Number(inpcFinal) / Number(inpcInicio);
  if (!(f > 0)) throw new Error('INPC inválido');
  const actualizado = Math.round(inicial * f);
  const saldoFinal = actualizado + Math.round(Number(aportaciones) || 0) - Math.round(Number(reembolsos) || 0);
  return { saldo_inicial: inicial, inpc_inicio: Number(inpcInicio), inpc_final: Number(inpcFinal), factor: Number(f.toFixed(4)),
    actualizado, aportaciones: Math.round(Number(aportaciones) || 0), reembolsos: Math.round(Number(reembolsos) || 0), saldo_final: saldoFinal };
}

/**
 * Saldo inicial del ejercicio: el saldo final del ejercicio anterior.
 * La CUFIN no se actualiza por inflación; la CUCA sí, con el INPC de cierre.
 */
export async function saldoInicialCufin(db, companyId, ejercicio) {
  const prev = await db.get('SELECT saldo_final FROM cufin WHERE company_id = ? AND ejercicio = ?', [companyId, Number(ejercicio) - 1]);
  return prev ? Number(prev.saldo_final) : null;
}

export async function saldoInicialCuca(db, companyId, ejercicio) {
  const prev = await db.get('SELECT saldo_final FROM cuca WHERE company_id = ? AND ejercicio = ?', [companyId, Number(ejercicio) - 1]);
  if (!prev) return { saldo: null, factor: null };
  const a = await inpc(db, `${Number(ejercicio) - 1}-12`);
  const b = await inpc(db, `${Number(ejercicio)}-12`);
  const factor = a && b ? Number((b.valor / a.valor).toFixed(4)) : 1;
  return { saldo: Math.round(Number(prev.saldo_final) * factor), factor, aviso: a && b ? null : 'Sin INPC de cierre: se arrastra con factor 1' };
}

export async function guardarCufin(db, { companyId, ejercicio, saldoInicial = null, utilidadFiscal, isrEjercicio = 0, ptu = 0, dividendos = 0, acciones = 0 }) {
  // Sin saldo inicial capturado se arrastra el del ejercicio anterior.
  let arrastre = false;
  if (saldoInicial === null || saldoInicial === undefined || saldoInicial === '') {
    const previo = await saldoInicialCufin(db, companyId, ejercicio);
    saldoInicial = previo === null ? 0 : previo;
    arrastre = previo !== null;
  }
  const c = calcularCufin({ saldoInicial, utilidadFiscal, isrEjercicio, ptu, dividendos, acciones });
  await db.run('DELETE FROM cufin WHERE company_id = ? AND ejercicio = ?', [companyId, Number(ejercicio)]);
  const id = await insert(db, 'cufin', { company_id: companyId, ejercicio: Number(ejercicio), saldo_inicial: c.saldo_inicial,
    utilidad_fiscal: c.utilidad_fiscal, isr_ejercicio: c.isr_ejercicio, ptu: c.ptu, no_deducibles: 0, ufin: c.ufin,
    dividendos: c.dividendos, isr_dividendos: c.isr_dividendos, saldo_final: c.saldo_final, acciones: c.acciones,
    cufin_por_accion: c.cufin_por_accion, created_at: nowISO(), updated_at: nowISO() });
  return { id, ejercicio: Number(ejercicio), arrastre, ...c };
}

export async function guardarCuca(db, { companyId, ejercicio, saldoInicial = null, inpcInicio = null, inpcFinal = null, aportaciones = 0, reembolsos = 0 }) {
  // Sin saldo inicial se arrastra el del ejercicio anterior actualizado por INPC.
  let arrastre = false; let factorArrastre = null; let aviso = null;
  if (saldoInicial === null || saldoInicial === undefined || saldoInicial === '') {
    const previo = await saldoInicialCuca(db, companyId, ejercicio);
    if (previo.saldo === null) { saldoInicial = 0; } else { saldoInicial = previo.saldo; arrastre = true; factorArrastre = previo.factor; aviso = previo.aviso || null; }
  }
  const c = calcularCuca({ saldoInicial, inpcInicio: inpcInicio ?? 1, inpcFinal: inpcFinal ?? 1, aportaciones, reembolsos });
  await db.run('DELETE FROM cuca WHERE company_id = ? AND ejercicio = ?', [companyId, Number(ejercicio)]);
  const id = await insert(db, 'cuca', { company_id: companyId, ejercicio: Number(ejercicio), saldo_inicial: c.saldo_inicial,
    inpc_inicio: c.inpc_inicio, inpc_final: c.inpc_final, aportaciones: c.aportaciones, reembolsos: c.reembolsos,
    saldo_final: c.saldo_final, created_at: nowISO(), updated_at: nowISO() });
  return { id, ejercicio: Number(ejercicio), arrastre, factor_arrastre: factorArrastre, aviso, ...c };
}

export async function listar(db, companyId) {
  const cufin = await db.all('SELECT * FROM cufin WHERE company_id = ? ORDER BY ejercicio DESC', [companyId]);
  const cuca = await db.all('SELECT * FROM cuca WHERE company_id = ? ORDER BY ejercicio DESC', [companyId]);
  return { cufin, cuca };
}
