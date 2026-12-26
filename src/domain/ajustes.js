/**
 * Ajustes por empresa que viven en `companies.settings` (JSON).
 * Se leen y escriben por parche para no perder lo que ya estaba guardado.
 */

import { update } from '../db/index.js';
import { nowISO } from '../core/util.js';

export async function leerAjustes(db, companyId) {
  const row = await db.get('SELECT settings FROM companies WHERE id = ?', [companyId]);
  try { return row && row.settings ? JSON.parse(row.settings) : {}; } catch { return {}; }
}

export async function guardarAjustes(db, companyId, patch) {
  const actual = await leerAjustes(db, companyId);
  const nuevo = { ...actual, ...patch };
  await update(db, 'companies', companyId, { settings: JSON.stringify(nuevo), updated_at: nowISO() });
  return nuevo;
}
