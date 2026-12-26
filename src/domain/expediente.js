/**
 * E1-c · Expediente mensual de cumplimiento.
 *
 * Por cada mes se guardan cuatro documentos: Constancia de Situación Fiscal y
 * las opiniones de cumplimiento del SAT, IMSS e Infonavit. Aquí se validan, se
 * generan alertas por mes faltante, opinión negativa o «sin opinión», y se
 * comparan régimen y domicilio de la CSF contra la del mes anterior para avisar
 * si cambiaron.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const TIPOS = {
  csf: 'Constancia de Situación Fiscal',
  opinion_sat: 'Opinión de cumplimiento SAT',
  opinion_imss: 'Opinión de cumplimiento IMSS',
  opinion_infonavit: 'Opinión de cumplimiento Infonavit',
};
export const RESULTADOS = ['positiva', 'negativa', 'sin_opinion', 'no_aplica'];

const periodoValido = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p || ''));
export const mesAnterior = (p) => {
  const [a, m] = String(p).split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
};

export async function registrar(db, { companyId, userId, periodo, tipo, fecha, folio, resultado, regimen, domicilio, fileId, notas }) {
  if (!periodoValido(periodo)) throw new Error('Periodo inválido, use AAAA-MM');
  if (!TIPOS[tipo]) throw new Error('Tipo de documento no válido');
  const res = resultado || (tipo === 'csf' ? 'no_aplica' : 'positiva');
  if (!RESULTADOS.includes(res)) throw new Error('Resultado no válido');
  // Un documento por tipo y mes: se reemplaza el anterior.
  await db.run('DELETE FROM expediente_docs WHERE company_id = ? AND periodo = ? AND tipo = ?', [companyId, periodo, tipo]);
  const id = await insert(db, 'expediente_docs', { company_id: companyId, periodo, tipo, fecha: fecha || null, folio: folio || null,
    resultado: res, regimen: regimen || null, domicilio: domicilio || null, file_id: fileId || null, notas: notas || null,
    created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  return { id, periodo, tipo, resultado: res };
}

/** Revisión del mes: qué falta, qué opinión es negativa y qué cambió de la CSF. */
export async function revisarMes(db, companyId, periodo) {
  const docs = await db.all('SELECT * FROM expediente_docs WHERE company_id = ? AND periodo = ?', [companyId, periodo]);
  const porTipo = new Map(docs.map((d) => [d.tipo, d]));
  const faltantes = Object.keys(TIPOS).filter((t) => !porTipo.has(t));
  const negativas = docs.filter((d) => d.resultado === 'negativa').map((d) => d.tipo);
  const sinOpinion = docs.filter((d) => d.resultado === 'sin_opinion' && d.tipo !== 'csf').map((d) => d.tipo);

  const alertas = [];
  if (faltantes.length) alertas.push({ tipo: 'faltante', detalle: `Faltan: ${faltantes.join(', ')}` });
  if (negativas.length) alertas.push({ tipo: 'negativa', detalle: `Opinión negativa en: ${negativas.join(', ')}` });
  if (sinOpinion.length) alertas.push({ tipo: 'sin_opinion', detalle: `Sin opinión (sin obligaciones o sin datos): ${sinOpinion.join(', ')}` });
  const sinPdf = docs.filter((d) => !d.file_id).map((d) => d.tipo);
  if (sinPdf.length) alertas.push({ tipo: 'sin_pdf', detalle: `Sin PDF adjunto: ${sinPdf.join(', ')}` });

  const csf = porTipo.get('csf');
  const prev = await db.get(
    `SELECT * FROM expediente_docs WHERE company_id = ? AND tipo = 'csf' AND periodo < ? ORDER BY periodo DESC LIMIT 1`, [companyId, periodo]);
  if (csf && prev) {
    if (csf.regimen && prev.regimen && csf.regimen !== prev.regimen) {
      alertas.push({ tipo: 'cambio_regimen', detalle: `Régimen cambió de ${prev.regimen} a ${csf.regimen} respecto de ${prev.periodo}` });
    }
    if (csf.domicilio && prev.domicilio && csf.domicilio !== prev.domicilio) {
      alertas.push({ tipo: 'cambio_domicilio', detalle: `Domicilio cambió respecto de ${prev.periodo}` });
    }
  }
  return {
    periodo, documentos: docs.map((d) => ({ ...d, nombre: TIPOS[d.tipo] })), faltantes, alertas,
    completo: faltantes.length === 0, actualizado: docs.some((d) => d.file_id),
  };
}

/** Aviso del día 1: qué meses del año llevan el expediente incompleto. */
export async function pendientesDelAnio(db, companyId, anio, hastaHoy) {
  const meses = [];
  // Sólo meses cerrados: el aviso del día 1 revisa el mes que acaba de terminar.
  const limite = Number(String(hastaHoy).slice(5, 7)) - 1;
  for (let m = 1; m <= limite; m += 1) {
    const periodo = `${anio}-${String(m).padStart(2, '0')}`;
    const r = await revisarMes(db, companyId, periodo);
    if (!r.completo) meses.push({ periodo, faltantes: r.faltantes });
  }
  return meses;
}

/** Los doce meses de un año con su estado, para la vista anual del expediente. */
export async function resumenAnual(db, companyId, anio) {
  const meses = [];
  for (let m = 1; m <= 12; m += 1) {
    const periodo = `${anio}-${String(m).padStart(2, '0')}`;
    const r = await revisarMes(db, companyId, periodo);
    meses.push({ periodo, completo: r.completo, faltantes: r.faltantes, alertas: r.alertas.length, documentos: r.documentos.length });
  }
  return { anio: Number(anio), meses, completos: meses.filter((x) => x.completo).length };
}
