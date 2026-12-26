/**
 * Lectura del PDF de la Constancia de Situación Fiscal (CSF) para llenar el
 * asistente de alta de RFC.
 *
 * Se apoya en `pdfToText` (el mismo extractor que usa la conciliación para los
 * estados de cuenta). El texto del PDF llega sin separadores entre celdas, por
 * eso las expresiones toleran que falte el espacio o los dos puntos. Si un dato
 * no se encuentra, se devuelve vacío y se avisa: el usuario lo captura.
 */

import { pdfToText } from './pdftext.js';

const RFC = /R\.?F\.?C\.?[^A-Z0-9]{0,6}([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})/i;
const CP = /(?:C\.?\s?P\.?|C[oó]digo\s*Postal)[^0-9]{0,6}(\d{5})/i;
const REGIMEN = /R[ée]gimen(?:\s+Fiscal)?[^0-9]{0,6}(\d{3})\s*[-–]?\s*([^|•\n]{0,80})/i;
const NOMBRE = /(?:Denominaci[oó]n|Nombre)[^A-Za-zÁÉÍÓÚÑ]{0,6}([A-ZÁÉÍÓÚÑ0-9][^|•\n]{3,90})/i;

export function leerCsfTexto(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  const avisos = [];
  const rfc = RFC.exec(t)?.[1]?.toUpperCase() || '';
  const cp = CP.exec(t)?.[1] || '';
  const reg = REGIMEN.exec(t);
  let nombre = NOMBRE.exec(t)?.[1]?.trim() || '';
  // El texto del PDF llega pegado: el nombre termina donde empieza la siguiente etiqueta.
  for (const corte of ['Régimen', 'Regimen', 'C.P.', 'Código Postal', 'Codigo Postal', 'Domicilio', 'Página', 'Pagina', 'Fecha de', 'RFC']) {
    const i = nombre.indexOf(corte);
    if (i > 0) nombre = nombre.slice(0, i).trim();
  }
  nombre = nombre.slice(0, 90).trim();
  // Limpia descripciones de régimen que se pegan con la siguiente etiqueta.
  let regimenTxt = reg ? String(reg[2] || '').trim() : '';
  for (const corte of ['Código Postal', 'C.P.', 'Domicilio', 'Fecha de', 'Emisor']) {
    const i = regimenTxt.indexOf(corte);
    if (i >= 0) regimenTxt = regimenTxt.slice(0, i).trim();
  }
  const regimen = reg ? reg[1] : '';
  nombre = nombre.replace(/^(?:o\s+)?Raz[oó]n\s*social[:\s-]*/i, '').trim();
  if (!rfc) avisos.push('No se encontró el RFC en el PDF');
  if (!nombre) avisos.push('No se encontró la razón social en el PDF');
  if (!regimen) avisos.push('No se encontró el régimen en el PDF');
  if (!cp) avisos.push('No se encontró el código postal en el PDF');
  return { rfc, nombre, regimen, regimen_texto: regimenTxt, cp, avisos, texto: t.slice(0, 4000) };
}

export function leerCsf(buffer) {
  return leerCsfTexto(pdfToText(buffer));
}
