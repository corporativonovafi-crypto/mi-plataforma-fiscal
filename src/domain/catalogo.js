/**
 * Catálogo de cuentas de la empresa y catálogo oficial de agrupadores SAT.
 *
 * Se mantienen separados a propósito:
 *  - `accounts`           : catálogo interno de cada empresa (libre, jerárquico).
 *  - `sat_account_groups` : catálogo oficial del Anexo 24 (global, sólo lectura
 *                           salvo importación del archivo oficial).
 *
 * La resolución de cuentas "de uso frecuente" (bancos, clientes, proveedores,
 * IVA) NUNCA supone un número de cuenta: usa la configuración de la empresa y,
 * si no existe, busca por nombre y si no encuentra, lo reporta como faltante.
 */

import { insert, update } from '../db/index.js';
import { nowISO, normalizeText } from '../core/util.js';
import { audit } from '../core/storage.js';

/**
 * Semilla mínima de agrupadores. Sólo los grandes grupos, que son estables.
 * El detalle del Anexo 24 vigente se importa con `importSatGroups` o se captura;
 * por eso `is_verified` queda en 0 y la interfaz lo advierte.
 */
export const SAT_GROUPS_SEED = [
  ['100', 'Activo', 1, null, 'D'],
  ['200', 'Pasivo', 1, null, 'A'],
  ['300', 'Capital', 1, null, 'A'],
  ['400', 'Ingresos', 1, null, 'A'],
  ['500', 'Costos', 1, null, 'D'],
  ['600', 'Gastos', 1, null, 'D'],
  ['700', 'Resultado integral de financiamiento', 1, null, 'D'],
  ['800', 'Cuentas de orden', 1, null, 'D'],
];

export async function seedSatGroups(db) {
  const count = await db.get('SELECT COUNT(*) AS n FROM sat_account_groups');
  if (Number(count?.n || 0) > 0) {
    // Con sólo la semilla se carga el Anexo 24 incluido; si ya hay importados, nada.
    await ensureOfficialSatCatalog(db);
    const n = await db.get('SELECT COUNT(*) AS n FROM sat_account_groups');
    return Number(n?.n || 0);
  }
  for (const [code, name, level, parent, nature] of SAT_GROUPS_SEED) {
    await insert(db, 'sat_account_groups', {
      code,
      name,
      level,
      parent_code: parent,
      nature,
      source: 'semilla',
      is_verified: 0,
      created_at: nowISO(),
    });
  }
  await ensureOfficialSatCatalog(db);
  const n = await db.get('SELECT COUNT(*) AS n FROM sat_account_groups');
  return Number(n?.n || 0);
}

/** Ruta del catálogo oficial que viaja con el código. */
const CATALOGO_OFICIAL = new URL('../db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv', import.meta.url);

/**
 * Carga el Anexo 24 incluido en el repositorio cuando la tabla sólo tiene la
 * semilla de grupos. Idempotente: si ya hay códigos importados no hace nada.
 * Fuente: Anexo 24 de la RMF 2026 (DOF 13/01/2026), información pública del SAT.
 */
export async function ensureOfficialSatCatalog(db) {
  const total = Number((await db.get('SELECT COUNT(*) AS n FROM sat_account_groups'))?.n || 0);
  const importados = Number(
    (await db.get("SELECT COUNT(*) AS n FROM sat_account_groups WHERE source = 'importado'"))?.n || 0,
  );
  if (total > 0 && importados > 0) return { imported: 0, skipped: true };

  const { readFileSync } = await import('node:fs');
  const { parseDelimited } = await import('./bancos.js');
  const texto = readFileSync(CATALOGO_OFICIAL, 'utf8');
  const filas = parseDelimited(texto, ',');
  const header = filas[0].map((h) => normalizeText(h).toLowerCase());
  const col = (name, fallback) => {
    const i = header.indexOf(name);
    return i === -1 ? fallback : i;
  };
  const rows = filas.slice(1).map((r) => ({
    code: r[col('codigo', 0)],
    name: r[col('descripcion', 1)],
    level: r[col('nivel', 2)],
    parent_code: r[col('codigo_padre', 3)],
  }));
  return importSatGroups(db, rows);
}

/** Importa agrupadores desde filas [{code,name,parent_code,nature}] (archivo oficial). */
export async function importSatGroups(db, rows) {
  let imported = 0;
  for (const r of rows) {
    const code = String(r.code || '').trim();
    if (!code) continue;
    const existing = await db.get('SELECT id FROM sat_account_groups WHERE code = ?', [code]);
    const data = {
      code,
      name: String(r.name || code).trim(),
      level: Number(r.level) || (code.includes('.') ? 2 : 1),
      parent_code: r.parent_code ? String(r.parent_code) : null,
      nature: r.nature || null,
      source: 'importado',
      is_verified: 1,
      created_at: nowISO(),
    };
    if (existing) await update(db, 'sat_account_groups', existing.id, data);
    else await insert(db, 'sat_account_groups', data);
    imported += 1;
  }
  return { imported };
}

/* ----------------------------- Cuentas ---------------------------------- */

export async function createAccount(db, { companyId, userId, code, name, parentId, nature, type, satCode, isPostable = 1, ip }) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) throw new Error('El número de cuenta es obligatorio');

  // Si la empresa tiene máscara, el código debe respetarla y el padre se deduce
  // del prefijo, no de lo que envíe el cliente.
  const company = await db.get('SELECT account_mask FROM companies WHERE id = ?', [companyId]);
  const { validarCodigo, padreDeCodigo } = await import('./plan_cuentas.js');
  let nivelPorMascara = null;
  if (company?.account_mask) {
    const v = validarCodigo(company.account_mask, cleanCode);
    if (!v.ok) throw new Error(v.error);
    nivelPorMascara = v.nivel;
    if (!parentId && nivelPorMascara > 1) {
      const padre = padreDeCodigo(company.account_mask, cleanCode);
      const fila = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [companyId, padre]);
      if (!fila) throw new Error(`Falta la cuenta superior ${padre}: créela primero`);
      parentId = fila.id;
    }
  }
  if (!name) throw new Error('La descripción es obligatoria');
  const dup = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [companyId, cleanCode]);
  if (dup) {
    const e = new Error(`La cuenta ${cleanCode} ya existe en esta empresa`);
    e.status = 409;
    throw e;
  }
  let level = nivelPorMascara || 1;
  let parent = null;
  if (parentId) {
    parent = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, parentId]);
    if (!parent) throw new Error('La cuenta superior no existe');
    level = nivelPorMascara || Number(parent.level) + 1;
    // Al colgarle una hija, la cuenta deja de aceptar movimientos… salvo que
    // ya los tenga: entonces hay que traspasarlos primero, no ocultarlos.
    const conMovimientos = await db.get(
      'SELECT COUNT(*) AS n FROM poliza_lines WHERE company_id = ? AND account_id = ?',
      [companyId, parent.id],
    );
    if (Number(conMovimientos?.n || 0) > 0 && Number(parent.is_postable)) {
      const err = new Error(
        `La cuenta ${parent.code} tiene ${conMovimientos.n} movimiento(s). Traspáselos a la nueva subcuenta antes de dejar de aceptar pólizas.`,
      );
      err.status = 409;
      throw err;
    }
    await update(db, 'accounts', parent.id, { is_postable: 0, updated_at: nowISO() });
  }
  if (satCode) {
    const group = await db.get('SELECT code FROM sat_account_groups WHERE code = ?', [String(satCode)]);
    if (!group) throw new Error(`El código agrupador ${satCode} no existe en el catálogo SAT`);
  }
  const id = await insert(db, 'accounts', {
    company_id: companyId,
    code: cleanCode,
    name: String(name).trim(),
    parent_id: parent ? parent.id : null,
    level,
    nature: nature || 'D',
    type: type || 'activo',
    sat_code: satCode || null,
    sat_source: satCode ? (String(satCode).length <= 3 ? 'semilla' : 'manual') : null,
    is_postable: isPostable ? 1 : 0,
    is_active: 1,
    currency: 'MXN',
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  await insert(db, 'account_history', {
    company_id: companyId,
    account_id: id,
    action: 'crear',
    before: null,
    after: JSON.stringify({ code: cleanCode, name, parentId: parentId || null }),
    user_id: userId || null,
    created_at: nowISO(),
  });
  await audit(db, { companyId, userId, entity: 'account', entityId: id, action: 'crear', after: { code: cleanCode, name }, ip });
  return id;
}

export async function updateAccount(db, { companyId, userId, accountId, patch, ip }) {
  const before = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, accountId]);
  if (!before) throw new Error('Cuenta no encontrada');
  const allowed = ['name', 'nature', 'type', 'sat_code', 'is_active', 'is_postable', 'notes'];
  const data = {};
  for (const k of allowed) if (patch[k] !== undefined) data[k] = patch[k];
  if (patch.code && patch.code !== before.code) {
    const dup = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [companyId, String(patch.code)]);
    if (dup) throw new Error(`La cuenta ${patch.code} ya existe`);
    data.code = String(patch.code);
  }
  data.updated_at = nowISO();
  await update(db, 'accounts', accountId, data);
  await insert(db, 'account_history', {
    company_id: companyId,
    account_id: accountId,
    action: 'modificar',
    before: JSON.stringify(before),
    after: JSON.stringify({ ...before, ...data }),
    user_id: userId || null,
    created_at: nowISO(),
  });
  await audit(db, { companyId, userId, entity: 'account', entityId: accountId, action: 'modificar', before, after: data, ip });
}

/** Árbol de cuentas ordenado por código, con indicador de uso. */
export async function listAccounts(db, companyId, { includeInactive = false } = {}) {
  const rows = await db.all(
    `SELECT a.*, (SELECT code FROM accounts p WHERE p.id = a.parent_id) AS parent_code,
            (SELECT COUNT(*) FROM poliza_lines l WHERE l.account_id = a.id) AS movements
       FROM accounts a WHERE a.company_id = ? ${includeInactive ? '' : 'AND a.is_active = 1'}
      ORDER BY a.code`,
    [companyId],
  );
  return rows;
}

/** Cuentas con movimientos: no deben desactivarse ni cambiar de naturaleza. */
export async function accountUsage(db, companyId, accountId) {
  const row = await db.get('SELECT COUNT(*) AS n FROM poliza_lines WHERE company_id = ? AND account_id = ?', [companyId, accountId]);
  return Number(row?.n || 0);
}

/** Duplicados por descripción normalizada (no por código, que ya es único). */
export async function findDuplicateAccounts(db, companyId) {
  const rows = await db.all('SELECT id, code, name FROM accounts WHERE company_id = ? ORDER BY code', [companyId]);
  const seen = new Map();
  const dups = [];
  for (const r of rows) {
    const key = normalizeText(r.name);
    if (seen.has(key)) dups.push([seen.get(key), r]);
    else seen.set(key, r);
  }
  return dups;
}

/* ------------------- Resolución de cuentas de uso común ------------------ */

/** Claves que el motor consume de verdad, con su etiqueta para la pantalla. */
export const CLAVES_MOTOR = {
  banco: 'Bancos',
  clientes: 'Clientes',
  proveedores: 'Proveedores',
  ivaAcreditable: 'IVA acreditable pagado',
  ivaTrasladado: 'IVA trasladado cobrado',
  retencionesPorCobrar: 'Retenciones de IVA e ISR por cobrar',
  isrPorPagar: 'ISR por pagar (provisional anual)',
  isrPorPagarSueldos: 'ISR retenido por sueldos y salarios',
  isrPorPagarServicios: 'ISR retenido por servicios profesionales',
  isrPorPagarArrendamiento: 'ISR retenido por arrendamiento',
  imssPorPagar: 'IMSS por pagar',
  sueldosPorPagar: 'Sueldos por pagar',
  sueldos: 'Sueldos y salarios',
  ingresos: 'Ingresos',
  devoluciones: 'Devoluciones y descuentos',
  costo: 'Costo de ventas',
  gastos: 'Gastos',
  impuestosPorPagar: 'Impuestos por pagar (IVA retenido y otras deducciones)',
  suspense: 'Partidas por identificar',
  utilidadEjercicio: 'Utilidad del ejercicio',
  perdidaEjercicio: 'Pérdida del ejercicio',
};

/**
 * Devuelve las cuentas que el motor necesita para proponer pólizas.
 * Sólo cuenta el mapeo confirmado por la empresa; lo demás se reporta como
 * faltante. No hay búsqueda por nombre.
 */
export async function resolveAccounts(db, companyId, bankAccountId = null) {
  const company = await db.get('SELECT settings FROM companies WHERE id = ?', [companyId]);
  let settings = {};
  try {
    settings = company?.settings ? JSON.parse(company.settings) : {};
  } catch {
    settings = {};
  }
  const configured = settings.accountMap || {};
  const accounts = await db.all('SELECT * FROM accounts WHERE company_id = ? AND is_active = 1 AND is_postable = 1 ORDER BY code', [companyId]);
  const byId = new Map(accounts.map((a) => [Number(a.id), a]));

  const resolved = {};
  const missing = [];
  const take = (key, id) => {
    if (id && byId.has(Number(id))) {
      resolved[key] = byId.get(Number(id));
      return true;
    }
    return false;
  };

  // Sólo cuenta lo que el usuario confirmó. No se busca por nombre: un catálogo
  // con dos cuentas parecidas produciría una contabilización silenciosamente
  // equivocada. Lo que falte se reporta para que se confirme en pantalla.
  for (const key of Object.keys(CLAVES_MOTOR)) {
    if (!take(key, configured[key])) missing.push(key);
  }

  if (bankAccountId) {
    const bank = await db.get('SELECT * FROM bank_accounts WHERE company_id = ? AND id = ?', [companyId, bankAccountId]);
    if (bank?.account_id && byId.has(Number(bank.account_id))) resolved.banco = byId.get(Number(bank.account_id));
    else if (configured.banco && byId.has(Number(configured.banco))) resolved.banco = byId.get(Number(configured.banco));
    else missing.push('banco');
  }
  return { accounts: resolved, missing: [...new Set(missing)] };
}

/** Guarda el mapeo de cuentas de la empresa (usado por todos los motores). */
export async function setAccountMap(db, { companyId, userId, map, ip }) {
  const company = await db.get('SELECT settings FROM companies WHERE id = ?', [companyId]);
  let settings = {};
  try {
    settings = company?.settings ? JSON.parse(company.settings) : {};
  } catch {
    settings = {};
  }
  settings.accountMap = { ...(settings.accountMap || {}), ...map };
  await update(db, 'companies', companyId, { settings: JSON.stringify(settings), updated_at: nowISO() });
  await audit(db, { companyId, userId, entity: 'company', entityId: companyId, action: 'accountMap', after: map, ip });
  return settings.accountMap;
}

/* ------------------------ Importación / exportación ---------------------- */

const CSV_HEADERS = ['codigo', 'descripcion', 'cuenta_superior', 'naturaleza', 'tipo', 'codigo_agrupador', 'acepta_movimientos', 'activa'];

export function accountsToCsv(accounts) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [CSV_HEADERS.join(',')];
  for (const a of accounts) {
    lines.push([a.code, a.name, a.parent_code || '', a.nature, a.type, a.sat_code || '', a.is_postable ? 'SI' : 'NO', a.is_active ? 'SI' : 'NO'].map(esc).join(','));
  }
  return lines.join('\r\n');
}

/**
 * Importa cuentas desde filas (CSV ya parseado o XLSX).
 * Crea primero las cuentas superiores para respetar la jerarquía.
 */
export async function importAccounts(db, { companyId, userId, rows, ip }) {
  const { parseDelimited } = await import('./bancos.js');
  let data = rows;
  if (typeof rows === 'string') data = parseDelimited(rows, ',');
  if (!data.length) return { created: 0, updated: 0, errors: [] };

  const header = data[0].map((h) => normalizeText(h).toLowerCase());
  // El encabezado exacto gana sobre el que sólo lo contiene: `codigo` no debe
  // resolverse a `codigo_agrupador` cuando el archivo trae otra orden.
  const idx = (name, fallback) => {
    const exact = header.findIndex((h) => h === name);
    if (exact !== -1) return exact;
    const partial = header.findIndex((h) => h.includes(name));
    return partial === -1 ? fallback : partial;
  };
  /** Primer alias que exista en el encabezado; si ninguno, la posición habitual. */
  const alias = (names, fallback) => {
    for (const n of names) {
      const i = idx(n, -1);
      if (i !== -1) return i;
    }
    return fallback;
  };
  const col = {
    code: idx('codigo', 0),
    name: alias(['descripcion', 'nombre'], 1),
    parent: idx('superior', 2),
    nature: idx('naturaleza', 3),
    type: idx('tipo', 4),
    sat: idx('agrupador', 5),
    postable: idx('acepta', 6),
    active: idx('activa', 7),
  };

  const created = [];
  const updated = 0;
  const errors = [];
  const byCode = new Map((await db.all('SELECT id, code FROM accounts WHERE company_id = ?', [companyId])).map((a) => [a.code, a.id]));

  const pending = data.slice(1).filter((r) => String(r[col.code] || '').trim() !== '');
  let guard = 0;
  while (pending.length && guard < 20) {
    guard += 1;
    const deferred = [];
    for (const r of pending) {
      const code = String(r[col.code] || '').trim();
      const name = String(r[col.name] || '').trim();
      const parentCode = col.parent >= 0 ? String(r[col.parent] || '').trim() : '';
      if (byCode.has(code)) {
        errors.push(`Cuenta ${code}: ya existe (se conserva la actual)`);
        continue;
      }
      if (parentCode && !byCode.has(parentCode)) {
        deferred.push(r);
        continue;
      }
      try {
        const sat = col.sat >= 0 ? String(r[col.sat] || '').trim() : '';
        const id = await createAccount(db, {
          companyId,
          userId,
          code,
          name: name || code,
          parentId: parentCode ? byCode.get(parentCode) : null,
          nature: (col.nature >= 0 ? String(r[col.nature] || '').trim().toUpperCase() : '') === 'A' ? 'A' : 'D',
          type: (col.type >= 0 ? normalizeText(r[col.type]).toLowerCase() : '') || 'activo',
          satCode: sat && /^\d+(\.\d+)*$/.test(sat) ? sat : null,
          isPostable: col.postable >= 0 ? !/^no$/i.test(String(r[col.postable] || '').trim()) : 1,
          ip,
        });
        byCode.set(code, id);
        created.push(code);
      } catch (e) {
        errors.push(`Cuenta ${code}: ${e.message}`);
      }
    }
    if (deferred.length === pending.length) {
      for (const r of deferred) errors.push(`Cuenta ${String(r[col.code] || '').trim()}: la cuenta superior no existe`);
      break;
    }
    pending.length = 0;
    pending.push(...deferred);
  }
  return { created: created.length, createdCodes: created, updated, errors: errors.slice(0, 100) };
}
