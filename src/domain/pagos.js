/**
 * Bloque 4 · Pagos provisionales de ISR de persona moral (procedimiento del
 * artículo 14 de la LISR, simplificado al flujo que pide el contador).
 *
 *   utilidad estimada = ingresos nominales acumulados × coeficiente de utilidad
 *   base              = utilidad estimada − PTU pagada − pérdidas aplicadas
 *   impuesto          = base × 30 %
 *   a cargo           = impuesto − pagos provisionales anteriores del ejercicio
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const TASA_ISR_PM = 30;

/**
 * Declaración anual capturada: de ella sale el coeficiente de utilidad del
 * ejercicio siguiente (utilidad fiscal / ingresos nominales, a cuatro decimales)
 * y la PTU pagada que se disminuye en los pagos provisionales.
 */
export async function registrarAnual(db, { companyId, ejercicio, ingresosNominales, utilidadFiscal, ptuPagada = 0 }) {
  const anio = Number(ejercicio);
  const ing = Math.round(Number(ingresosNominales) || 0);
  const util = Math.round(Number(utilidadFiscal) || 0);
  if (!(anio >= 2000 && anio <= 2100)) throw new Error('Ejercicio inválido');
  if (!(ing > 0)) throw new Error('Los ingresos nominales del ejercicio deben ser mayores a cero');
  const coeficiente = Number((util / ing).toFixed(4));
  await db.run('DELETE FROM declaraciones_anuales WHERE company_id = ? AND ejercicio = ?', [companyId, anio]);
  const id = await insert(db, 'declaraciones_anuales', { company_id: companyId, ejercicio: anio, ingresos_nominales: ing,
    utilidad_fiscal: util, ptu_pagada: Math.max(0, Math.round(Number(ptuPagada) || 0)), coeficiente, created_at: nowISO(), updated_at: nowISO() });
  return { id, ejercicio: anio, ingresos_nominales: ing, utilidad_fiscal: util, ptu_pagada: Math.max(0, Math.round(Number(ptuPagada) || 0)), coeficiente };
}

export async function declaracionAnual(db, companyId, ejercicio) {
  return db.get('SELECT * FROM declaraciones_anuales WHERE company_id = ? AND ejercicio = ?', [companyId, Number(ejercicio)]);
}

/** Coeficiente de utilidad del ejercicio anterior (el que la ley manda usar). */
export async function coeficienteDe(db, companyId, ejercicio) {
  const previa = await declaracionAnual(db, companyId, Number(ejercicio) - 1);
  return previa ? Number(previa.coeficiente) : null;
}

export function calcular({ ingresosNominales, coeficiente, ptuPagada = 0, perdidasAplicadas = 0, pagosAnteriores = 0, tasa = TASA_ISR_PM }) {
  const ingresos = Math.round(Number(ingresosNominales) || 0);
  const coef = Number(coeficiente);
  if (!(ingresos > 0)) throw new Error('Los ingresos nominales acumulados deben ser mayores a cero');
  if (!(coef > 0 && coef <= 1)) throw new Error('El coeficiente de utilidad debe estar entre 0 y 1 (cuatro decimales)');
  const utilidad = Math.round(ingresos * coef);
  const ptu = Math.max(0, Math.round(Number(ptuPagada) || 0));
  const perd = Math.max(0, Math.round(Number(perdidasAplicadas) || 0));
  const base = Math.max(0, utilidad - ptu - perd);
  const impuesto = Math.round((base * Number(tasa)) / 100);
  const anteriores = Math.max(0, Math.round(Number(pagosAnteriores) || 0));
  // Si los pagos provisionales ya hechos superan el impuesto del periodo, no hay
  // a cargo y la diferencia es pago en exceso (queda a favor para los meses siguientes).
  const aCargo = Math.max(0, impuesto - anteriores);
  const enExceso = Math.max(0, anteriores - impuesto);
  return { ingresos_nominales: ingresos, coeficiente: Number(coef.toFixed(4)), utilidad_estimada: utilidad, ptu_pagada: ptu,
    perdidas_aplicadas: perd, base, tasa: Number(tasa), impuesto, pagos_anteriores: anteriores, a_cargo: aCargo, pago_en_exceso: enExceso };
}

export async function registrar(db, { companyId, userId, ejercicio, mes, ingresosNominales, coeficiente = null, ptuPagada = null, perdidasAplicadas = 0, tasa = TASA_ISR_PM }) {
  const anio = Number(ejercicio); const m = Number(mes);
  if (!(anio >= 2000 && anio <= 2100)) throw new Error('Ejercicio inválido');
  if (!(m >= 1 && m <= 12)) throw new Error('Mes inválido');
  // Si no se captura el coeficiente, se toma el de la declaración anual del año anterior.
  const coef = coeficiente === null || coeficiente === undefined || coeficiente === ''
    ? await coeficienteDe(db, companyId, anio) : coeficiente;
  if (coef === null || coef === undefined) throw new Error(`Capture el coeficiente de utilidad o cargue la declaración anual de ${anio - 1}`);
  // La PTU pagada del ejercicio se disminuye si no se captura a mano.
  let ptu = ptuPagada;
  if (ptu === null || ptu === undefined || ptu === '') {
    const anual = await declaracionAnual(db, companyId, anio);
    ptu = anual ? Number(anual.ptu_pagada) : 0;
  }
  const previos = await db.get('SELECT COALESCE(SUM(a_cargo), 0) AS s FROM pagos_provisionales WHERE company_id = ? AND ejercicio = ? AND mes < ?',
    [companyId, anio, m]);
  const c = calcular({ ingresosNominales, coeficiente: coef, ptuPagada: ptu, perdidasAplicadas, pagosAnteriores: Number(previos.s || 0), tasa });
  await db.run('DELETE FROM pagos_provisionales WHERE company_id = ? AND ejercicio = ? AND mes = ?', [companyId, anio, m]);
  const id = await insert(db, 'pagos_provisionales', { company_id: companyId, ejercicio: anio, mes: m, ...c, created_by: userId || null, created_at: nowISO() });
  return { id, ejercicio: anio, mes: m, ...c };
}

export async function listar(db, companyId, ejercicio) {
  const rows = await db.all('SELECT * FROM pagos_provisionales WHERE company_id = ? ' + (ejercicio ? 'AND ejercicio = ? ' : '') + 'ORDER BY ejercicio, mes',
    ejercicio ? [companyId, Number(ejercicio)] : [companyId]);
  return rows;
}
