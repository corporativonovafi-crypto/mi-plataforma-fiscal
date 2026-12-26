/**
 * E1-b · Bóveda de accesos por empresa (IMSS, Infonavit, ISN, Fonacot, CIEC).
 *
 * La contraseña se guarda cifrada con APP_SECRET y nunca se devuelve en los
 * listados. Verla exige reautenticación (la contraseña del usuario), se oculta
 * a los 30 s en la pantalla y cada consulta queda en la bitácora.
 */

import { encryptSecret, decryptSecret } from './ai.js';
import { nowISO } from '../core/util.js';
import { insert } from '../db/index.js';
import crypto from 'node:crypto';

export function verificarClave(password, user) {
  const hash = crypto.scryptSync(String(password), String(user.password_salt || ''), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  const a = Buffer.from(hash, 'hex'); const b = Buffer.from(String(user.password_hash || ''), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const KINDS = ['imss', 'infonavit', 'isn', 'fonacot', 'ciec', 'otro'];

export async function listar(db, companyId) {
  const rows = await db.all(
    `SELECT id, kind, title, username, url, notes, revoked_at, updated_at,
            CASE WHEN secret IS NULL OR secret = '' THEN 0 ELSE 1 END AS has_secret
       FROM vault_items WHERE company_id = ? ORDER BY kind, title`, [companyId]);
  return rows.map((r) => ({ ...r, has_secret: Number(r.has_secret), revocado: !!r.revoked_at }));
}

export async function guardar(db, { companyId, userId, id = null, kind, title, username, secret, url, notes, ip = null }) {
  if (!KINDS.includes(kind)) throw new Error('Tipo de acceso no válido');
  if (!title) throw new Error('Ponga un título al acceso');
  const cifrado = secret ? encryptSecret(secret) : undefined;
  if (id) {
    const row = { kind, title, username: username || null, url: url || null, notes: notes || null, updated_at: nowISO(), revoked_at: null };
    if (cifrado !== undefined) row.secret = cifrado;
    await db.run(
      `UPDATE vault_items SET kind = ?, title = ?, username = ?, url = ?, notes = ?, updated_at = ?, revoked_at = NULL
         ${cifrado !== undefined ? ', secret = ?' : ''} WHERE id = ? AND company_id = ?`,
      cifrado !== undefined
        ? [row.kind, row.title, row.username, row.url, row.notes, row.updated_at, cifrado, id, companyId]
        : [row.kind, row.title, row.username, row.url, row.notes, row.updated_at, id, companyId]);
    await bitacora(db, { companyId, userId, accion: 'boveda.editar', detalle: `Acceso ${id} (${kind})`, ip, itemId: id });
    return { id };
  }
  const nuevoId = await insert(db, 'vault_items', { company_id: companyId, kind, title, username: username || null, secret: cifrado || null,
    url: url || null, notes: notes || null, created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  await bitacora(db, { companyId, userId, accion: 'boveda.guardar', detalle: `Acceso ${nuevoId} (${kind})`, ip, itemId: nuevoId });
  return { id: nuevoId };
}

export async function revelar(db, { companyId, itemId, user, password, ip }) {
  // El usuario de la sesión no trae el hash: se lee de la base para reautenticar.
  const completo = (await db.get('SELECT id, password_hash, password_salt FROM users WHERE id = ?', [user.id])) || user;
  const item = await db.get('SELECT * FROM vault_items WHERE company_id = ? AND id = ?', [companyId, Number(itemId)]);
  if (!item) throw new Error('Acceso no encontrado');
  if (item.revoked_at) throw new Error('Este acceso fue revocado por el superadministrador');
  if (!item.secret) throw new Error('Este acceso no tiene contraseña guardada');
  if (!password || !verificarClave(password, completo)) {
    await bitacora(db, { companyId, userId: user.id, accion: 'boveda.ver_denegado', detalle: `Acceso ${item.id}`, ip, itemId: item.id });
    const e = new Error('Confirme su contraseña para ver la contraseña guardada'); e.status = 403; throw e;
  }
  await bitacora(db, { companyId, userId: user.id, accion: 'boveda.ver', detalle: `Acceso ${item.id} (${item.kind})`, ip, itemId: item.id });
  return { secreto: decryptSecret(item.secret), visible_hasta_seg: 30 };
}

export async function revocarUsuario(db, { companyId, userId, adminId, ip }) {
  const r = await db.run("UPDATE vault_items SET revoked_at = ?, updated_at = ? WHERE company_id = ? AND created_by = ? AND revoked_at IS NULL",
    [nowISO(), nowISO(), companyId, Number(userId)]);
  await bitacora(db, { companyId, userId: adminId, accion: 'boveda.revocar_usuario', detalle: `Usuario ${userId}`, ip });
  return { revocados: r?.changes ?? r?.rowCount ?? 0 };
}

async function bitacora(db, { companyId, userId, accion, detalle, ip, itemId = null }) {
  await db.run('INSERT INTO audit_log (company_id, user_id, entity, entity_id, action, after, ip, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [companyId, userId, 'vault_items', itemId === null ? null : String(itemId), accion, JSON.stringify({ detalle }), ip || null, nowISO()]);
}

/** Bitácora de un acceso: quién lo consultó (o lo intentó), lo revocó o lo reactivó. */
export async function listarBitacora(db, { companyId, itemId, limit = 50 }) {
  const rows = await db.all(
    `SELECT a.action, a.after, a.ip, a.created_at, u.name, u.email
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.company_id = ? AND a.entity = 'vault_items' AND a.entity_id = ?
      ORDER BY a.id DESC LIMIT ?`, [companyId, String(itemId), limit]);
  return rows.map((r) => {
    let detalle = '';
    try { detalle = JSON.parse(r.after || '{}').detalle || ''; } catch { /* texto viejo */ }
    return { accion: r.action, detalle, usuario: r.name || r.email || 'desconocido', ip: r.ip || '', fecha: r.created_at };
  });
}

/** Revoca un solo acceso (el superadministrador lo saca de circulación sin borrarlo). */
export async function revocarItem(db, { companyId, itemId, adminId, ip }) {
  const row = await db.get('SELECT id, revoked_at FROM vault_items WHERE company_id = ? AND id = ?', [companyId, Number(itemId)]);
  if (!row) throw new Error('Acceso no encontrado');
  if (row.revoked_at) throw new Error('El acceso ya estaba revocado');
  await db.run('UPDATE vault_items SET revoked_at = ?, updated_at = ? WHERE id = ? AND company_id = ?', [nowISO(), nowISO(), row.id, companyId]);
  await bitacora(db, { companyId, userId: adminId, accion: 'boveda.revocar_item', detalle: `Acceso ${row.id}`, ip, itemId: row.id });
  return { id: row.id, revocado: true };
}

/** Reactiva un acceso revocado: vuelve a estar disponible para consultarse. */
export async function reactivarItem(db, { companyId, itemId, adminId, ip }) {
  const row = await db.get('SELECT id, revoked_at FROM vault_items WHERE company_id = ? AND id = ?', [companyId, Number(itemId)]);
  if (!row) throw new Error('Acceso no encontrado');
  if (!row.revoked_at) throw new Error('El acceso no está revocado');
  await db.run('UPDATE vault_items SET revoked_at = NULL, updated_at = ? WHERE id = ? AND company_id = ?', [nowISO(), row.id, companyId]);
  await bitacora(db, { companyId, userId: adminId, accion: 'boveda.reactivar_item', detalle: `Acceso ${row.id}`, ip, itemId: row.id });
  return { id: row.id, revocado: false };
}

/** Duplica un acceso (misma contraseña cifrada, otro título) para reutilizarlo. */
export async function duplicar(db, { companyId, itemId, userId }) {
  const row = await db.get('SELECT * FROM vault_items WHERE company_id = ? AND id = ?', [companyId, Number(itemId)]);
  if (!row) throw new Error('Acceso no encontrado');
  const id = await insert(db, 'vault_items', { company_id: companyId, kind: row.kind, title: `${row.title} (copia)`, username: row.username,
    secret: row.secret, url: row.url, notes: row.notes, created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  return { id };
}
