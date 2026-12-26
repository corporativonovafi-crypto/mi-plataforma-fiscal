/**
 * E1-f · Listas 69 y 69-B (EFOS/EDOS) del SAT.
 *
 * El superadministrador carga el CSV publicado; aquí se guarda con su fecha de
 * publicación y se cruza contra los CFDI: recibidos (el emisor está en la
 * lista) y emitidos (el receptor está en la lista). No se descarga nada del
 * SAT: el archivo lo sube el usuario.
 */

import { nowISO } from '../core/util.js';

const RFC = /^([A-ZÑ&]{3,4})\d{6}[A-Z0-9]{3}$/;
const SITUACION = [
  ['desvirtuado', /desvirtu/i],
  ['definitivo', /definitiv/i],
  ['sentencia', /sentencia|favorable/i],
  ['presunto', /presunt/i],
];

export function parsearLista(texto) {
  const filas = String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const salida = [];
  for (const linea of filas) {
    const celdas = linea.includes('|') ? linea.split('|') : linea.includes(';') ? linea.split(';') : linea.split(',');
    const limpio = celdas.map((c) => c.replace(/^"|"$/g, '').trim());
    const rfc = limpio.map((c) => c.toUpperCase()).find((c) => RFC.test(c));
    if (!rfc) continue;
    const resto = limpio.filter((c) => c.toUpperCase() !== rfc);
    const texto2 = resto.join(' ');
    const sit = SITUACION.find(([, re]) => re.test(texto2));
    const nombre = resto.find((c) => /[A-Za-zÁÉÍÓÚÑ]{3,}/.test(c) && !/^\d{2}\/\d{2}\/\d{4}$/.test(c)) || '';
    salida.push({ rfc, nombre: nombre.slice(0, 200), situacion: sit ? sit[0] : 'presunto' });
  }
  return salida;
}

export async function cargarLista(db, { texto, lista = '69B', publicado, fuente = 'SAT', userId = null }) {
  if (!publicado) throw new Error('Indique la fecha de publicación de la lista');
  const filas = parsearLista(texto);
  if (!filas.length) throw new Error('El archivo no trae RFC reconocibles');
  // Recargar reemplaza la lista anterior de ese tipo y fecha.
  await db.run('DELETE FROM efos WHERE lista = ? AND publicado = ?', [lista, String(publicado)]);
  let n = 0;
  for (const f of filas) {
    await db.run('INSERT INTO efos (rfc, nombre, situacion, lista, publicado, fuente, created_at) VALUES (?,?,?,?,?,?,?)',
      [f.rfc, f.nombre, f.situacion, lista, String(publicado), fuente, nowISO()]);
    n += 1;
  }
  return { cargados: n, lista, publicado: String(publicado) };
}

export async function cruzar(db, companyId) {
  const lista = await db.all('SELECT * FROM efos ORDER BY publicado DESC, rfc');
  const porRfc = new Map();
  for (const e of lista) if (!porRfc.has(e.rfc)) porRfc.set(e.rfc, e); // la publicación más reciente manda
  const cfdis = await db.all(
    `SELECT id, uuid, fecha, total, is_issued, type, rfc_emisor, nombre_emisor, rfc_receptor, nombre_receptor
       FROM cfdi WHERE company_id = ? AND estado_sat = 'vigente'`, [companyId]);
  const afectados = [];
  for (const c of cfdis) {
    const contraparte = Number(c.is_issued) ? c.rfc_receptor : c.rfc_emisor;
    const e = porRfc.get(contraparte);
    if (!e) continue;
    afectados.push({ cfdi_id: Number(c.id), uuid: c.uuid, fecha: String(c.fecha || '').slice(0, 10), total: Number(c.total),
      sentido: Number(c.is_issued) ? 'emitido' : 'recibido', rfc: contraparte,
      nombre: Number(c.is_issued) ? c.nombre_receptor : c.nombre_emisor,
      situacion: e.situacion, lista: e.lista, publicado: e.publicado });
  }
  afectados.sort((a, b) => b.total - a.total);
  return { rfcListados: porRfc.size, afectados, total: afectados.reduce((s, a) => s + a.total, 0) };
}
