/**
 * Punto 10 · Enlaces de interés del SAT, editables por empresa.
 *
 * Se siembran una vez con los portales generales; cada empresa puede corregir
 * la URL, añadir o quitar. Nada se descarga automáticamente.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const BASE = [
  ['cfdi', 'Facturación / CFDI', 'https://www.sat.gob.mx/tramites/imptucfdi'],
  ['opinion', 'Opinión de cumplimiento', 'https://www.sat.gob.mx/consultas/operaciones-diversas/obtener-opinion-de-cumplimiento'],
  ['csf', 'Constancia de Situación Fiscal', 'https://www.sat.gob.mx/consultas/operaciones-diversas/obtener-constancia-de-situacion-fiscal'],
  ['buzon', 'Buzón Tributario', 'https://www.sat.gob.mx/consultas/buzon-tributario'],
  ['efos', 'Listado 69-B (EFOS)', 'https://www.sat.gob.mx/consultas/operaciones-diversas/articulo-69-b'],
  ['imss', 'IMSS · Portal empresarial', 'https://www.imss.gob.mx/patrones'],
  ['infonavit', 'Infonavit · Portal patrones', 'https://portal.infonavit.org.mx/'],
  ['fonacot', 'Fonacot', 'https://www.fonacot.gob.mx/'],
];

export async function listar(db, companyId) {
  let rows = await db.all('SELECT clave, titulo, url, notas, updated_at FROM enlaces_sat WHERE company_id = ? ORDER BY clave', [companyId]);
  if (!rows.length) {
    for (const [clave, titulo, url] of BASE) {
      await insert(db, 'enlaces_sat', { company_id: companyId, clave, titulo, url, notas: null, created_at: nowISO(), updated_at: nowISO() });
    }
    rows = await db.all('SELECT clave, titulo, url, notas, updated_at FROM enlaces_sat WHERE company_id = ? ORDER BY clave', [companyId]);
  }
  return rows;
}

export async function guardar(db, companyId, { clave, titulo, url, notas }) {
  if (!titulo || !url) throw new Error('Título y URL son obligatorios');
  if (!/^https:\/\//i.test(String(url))) throw new Error('La URL debe iniciar con https://');
  await db.run('UPDATE enlaces_sat SET titulo = ?, url = ?, notas = ?, updated_at = ? WHERE company_id = ? AND clave = ?',
    [titulo, url, notas || null, nowISO(), companyId, clave]);
  return { clave, titulo, url };
}
