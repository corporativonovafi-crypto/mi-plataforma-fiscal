/**
 * Catálogo de cuentas a partir del Anexo 24.
 *
 * Estructura por omisión (máscara 3-2-4):
 *   nivel 1  102              cuenta de mayor del SAT
 *   nivel 2  10201            subcuenta del SAT (agrupador 102.01)
 *   nivel 3  102010001        cuenta propia de la empresa
 *
 * Los títulos del SAT (100 Activo, 100.01 Activo a corto plazo, …) no son
 * cuentas: sólo agrupan la presentación y no reciben movimientos.
 */

import { insert, update } from '../db/index.js';
import { validarMascara } from './plan_cuentas.js';
import { nowISO } from '../core/util.js';

/** Títulos de presentación que no se convierten en cuentas. */
const TITULOS = new Set(['100', '200', '300', '400', '500', '600', '700', '800',
  '100.01', '100.02', '200.01', '200.02', '300.01', '400.01', '500.01', '600.01', '700.01', '800.01']);

const GRUPO_TIPO = { 1: 'activo', 2: 'pasivo', 3: 'capital', 4: 'ingresos', 5: 'costos', 6: 'gastos', 7: 'rif', 8: 'orden' };

/** Agrupadores que son acreedores aunque estén en el activo. */
const ACREEDORAS = new Set(['108', '116', '171', '172', '183', '189']);

/**
 * Naturaleza de una cuenta según su código agrupador.
 * Deudora: activo, costos y gastos. Acreedora: pasivo, capital e ingresos.
 * Excepciones del Anexo 24: estimaciones, depreciaciones y amortizaciones
 * acumuladas son acreedoras; 402 y 503 son deudora y acreedora respectivamente;
 * 701 y 703 deudoras, 702 y 704 acreedoras; en el 800 la contra cuenta es
 * acreedora y las demás deudoras.
 */
export function naturalezaDe(codigo, descripcion = '') {
  const code = String(codigo || '');
  const mayor = code.split('.')[0].slice(0, 3);
  const grupo = Number(mayor[0]);
  if (grupo === 1) return ACREEDORAS.has(mayor) ? 'A' : 'D';
  if (grupo === 2 || grupo === 3) return 'A';
  if (grupo === 4) return mayor === '402' ? 'D' : 'A';
  if (grupo === 5) return mayor === '503' ? 'A' : 'D';
  if (grupo === 6) return 'D';
  if (grupo === 7) return ['701', '703'].includes(mayor) ? 'D' : 'A';
  if (grupo === 8) return /contra\s*cuenta/i.test(descripcion) ? 'A' : 'D';
  return 'D';
}

/** Tipo contable según el primer dígito del agrupador. */
export function tipoDe(codigo) {
  return GRUPO_TIPO[Number(String(codigo || '')[0])] || 'activo';
}

/** Código de plataforma a partir del código SAT y la máscara. */
export function codigoPlataforma(satCode, mask) {
  const { niveles } = validarMascara(mask);
  const partes = String(satCode).split('.');
  // 102 -> nivel 1; 102.01 -> nivel 2 (3 + 2 dígitos con 3-2-4).
  if (partes.length === 1) return partes[0].padStart(niveles[0], '0').slice(0, niveles[0]);
  const uno = partes[0].padStart(niveles[0], '0').slice(0, niveles[0]);
  const dos = partes[1].padStart(niveles[1], '0').slice(0, niveles[1]);
  return `${uno}${dos}`;
}

/** Código con guiones para mostrar (102-01) sin tocar el almacenado. */
export function codigoVisible(code, mask) {
  const { largos } = validarMascara(mask);
  const s = String(code || '');
  const partes = [];
  let desde = 0;
  for (const largo of largos) {
    if (s.length < largo) break;
    partes.push(s.slice(desde, largo));
    desde = largo;
  }
  if (desde < s.length) partes.push(s.slice(desde));
  return partes.join('-');
}

/**
 * Crea el catálogo de la empresa con la estructura del Anexo 24.
 * Devuelve { creadas, nivel1, nivel2, sinCuentas }.
 */
export async function crearCatalogoSat(db, { companyId, userId = null, mask = '3-2-4' }) {
  const { largos, niveles } = validarMascara(mask);
  if (niveles.length < 3) {
    const err = new Error('La estructura del SAT necesita al menos tres niveles (por ejemplo 3-2-4).');
    err.status = 422;
    throw err;
  }
  const grupos = await db.all('SELECT code, name, level, parent_code FROM sat_account_groups ORDER BY code');
  if (!grupos.length) {
    const err = new Error('El catálogo del SAT no está cargado.');
    err.status = 422;
    throw err;
  }

  const yaHay = Number((await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [companyId]))?.n || 0);
  if (yaHay) {
    const err = new Error('La empresa ya tiene cuentas: el catálogo del SAT se crea sobre una empresa vacía.');
    err.status = 409;
    throw err;
  }

  const mayores = grupos.filter((g) => !g.code.includes('.') && !TITULOS.has(g.code) && g.code.length === 3);
  const subcuentas = grupos.filter((g) => g.code.includes('.'));

  const porCodigo = new Map();
  let nivel1 = 0;
  let nivel2 = 0;

  for (const g of mayores) {
    const code = codigoPlataforma(g.code, mask);
    const id = await insert(db, 'accounts', {
      company_id: companyId,
      code,
      name: String(g.name || g.code).toUpperCase().slice(0, 120),
      parent_id: null,
      level: 1,
      nature: naturalezaDe(g.code, g.name),
      type: tipoDe(g.code),
      sat_code: g.code,
      sat_source: 'anexo24',
      is_postable: 0, // tiene hijas: no recibe movimientos
      is_active: 1,
      currency: 'MXN',
      created_at: nowISO(),
      updated_at: nowISO(),
    });
    porCodigo.set(g.code, { id, code });
    nivel1 += 1;
  }

  for (const g of subcuentas) {
    const padre = porCodigo.get(g.code.split('.')[0]);
    if (!padre) continue;
    const code = codigoPlataforma(g.code, mask);
    const id = await insert(db, 'accounts', {
      company_id: companyId,
      code,
      name: String(g.name || g.code).toUpperCase().slice(0, 120),
      parent_id: padre.id,
      level: 2,
      nature: naturalezaDe(g.code, g.name),
      type: tipoDe(g.code),
      sat_code: g.code,
      sat_source: 'anexo24',
      is_postable: 1, // sin hijas todavía: acepta pólizas
      is_active: 1,
      currency: 'MXN',
      created_at: nowISO(),
      updated_at: nowISO(),
    });
    porCodigo.set(g.code, { id, code });
    nivel2 += 1;
  }

  return { creadas: nivel1 + nivel2, nivel1, nivel2, largos, mask };
}

/** Marca/desmarca una cuenta como favorita (para el filtro de uso). */
export async function marcarFavorita(db, { companyId, accountId, favorite }) {
  const fila = await db.get('SELECT id FROM accounts WHERE company_id = ? AND id = ?', [companyId, Number(accountId)]);
  if (!fila) {
    const err = new Error('La cuenta no existe.');
    err.status = 404;
    throw err;
  }
  await update(db, 'accounts', fila.id, { is_favorite: favorite ? 1 : 0, updated_at: nowISO() });
  return { id: fila.id, is_favorite: favorite ? 1 : 0 };
}
