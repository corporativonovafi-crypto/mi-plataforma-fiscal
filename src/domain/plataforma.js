/**
 * Plataforma multiusuario: cuentas (despacho o cliente), invitaciones,
 * recuperación de contraseña, preferencias, sesiones y métricas de uso.
 *
 * Principios:
 *  - El rol de superadministrador es de PLATAFORMA; los roles por empresa
 *    (Administrador, Contador, Auxiliar, Revisor, Consulta) son otra cosa y
 *    viven en company_users.
 *  - Los tokens (invitación, restablecimiento) viajan al cliente y en la base
 *    sólo queda su SHA-256.
 *  - Suspender o restablecer corta las sesiones activas: el usuario sale en el
 *    acto, no cuando expire su cookie.
 */

import crypto from 'node:crypto';
import { insert, update } from '../db/index.js';
import { nowISO, randomToken, sha256 } from '../core/util.js';
import { createUser, setPassword, revokeAllSessions, ROLES } from '../core/security.js';
import { audit } from '../core/storage.js';

const DIAS_INVITACION = 7;
const HORAS_RESET = 2;

/* ------------------------------- Cuentas -------------------------------- */

export async function createOrg(db, { name, kind = 'despacho', userId }) {
  if (!name || !String(name).trim()) throw new Error('El nombre de la cuenta es obligatorio');
  const id = await insert(db, 'orgs', { name: String(name).trim(), kind, status: 'activa', created_at: nowISO(), updated_at: nowISO() });
  await audit(db, { companyId: null, userId, entity: 'org', entityId: id, action: 'crear', after: { name, kind } });
  return id;
}

export async function listOrgs(db) {
  const orgs = await db.all('SELECT * FROM orgs ORDER BY name');
  const out = [];
  for (const o of orgs) {
    const empresas = await db.get('SELECT COUNT(*) n FROM companies WHERE org_id = ?', [o.id]);
    const usuarios = await db.get(
      'SELECT COUNT(DISTINCT cu.user_id) n FROM company_users cu JOIN companies c ON c.id = cu.company_id WHERE c.org_id = ?',
      [o.id],
    );
    out.push({ ...o, empresas: Number(empresas.n), usuarios: Number(usuarios.n) });
  }
  return out;
}

export async function setOrgStatus(db, { orgId, status, userId }) {
  if (!['activa', 'suspendida'].includes(status)) throw new Error('Estado inválido');
  await update(db, 'orgs', orgId, { status, updated_at: nowISO() });
  if (status === 'suspendida') {
    const users = await db.all(
      'SELECT DISTINCT cu.user_id FROM company_users cu JOIN companies c ON c.id = cu.company_id WHERE c.org_id = ?',
      [orgId],
    );
    for (const u of users) await revokeAllSessions(db, u.user_id);
  }
  await audit(db, { companyId: null, userId, entity: 'org', entityId: orgId, action: `estado:${status}` });
}

export async function assignUser(db, { companyId, userId, role, actorId }) {
  if (!ROLES.includes(role)) throw new Error('Rol inválido');
  const existe = await db.get('SELECT 1 AS x FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  if (existe) {
    await db.run('UPDATE company_users SET role = ? WHERE company_id = ? AND user_id = ?', [role, companyId, userId]);
  } else {
    await insert(db, 'company_users', { company_id: companyId, user_id: userId, role, created_at: nowISO() });
  }
  await audit(db, { companyId, userId: actorId, entity: 'company_user', entityId: userId, action: 'asignar', after: { role } });
}

/* ----------------------------- Invitaciones ----------------------------- */

export async function createInvitation(db, { email, name, orgId, companyId, role = 'consulta', isSuperadmin = false, createdBy }) {
  const correo = String(email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Error('Correo inválido');
  const existente = await db.get('SELECT id FROM users WHERE email = ?', [correo]);
  if (existente) throw new Error('Ya existe un usuario con ese correo; asígnele la empresa en lugar de invitarlo');
  const token = randomToken(32);
  const expires = new Date(Date.now() + DIAS_INVITACION * 86400000).toISOString();
  const id = await insert(db, 'invitations', {
    token_hash: sha256(token),
    email: correo,
    name: name || null,
    org_id: orgId || null,
    company_id: companyId || null,
    role,
    is_superadmin: isSuperadmin ? 1 : 0,
    expires_at: expires,
    created_by: createdBy || null,
    created_at: nowISO(),
  });
  await audit(db, { companyId: companyId || null, userId: createdBy, entity: 'invitation', entityId: id, action: 'crear', after: { email: correo, role } });
  return { id, token, expiresAt: expires };
}

/** Devuelve la invitación vigente o lanza. */
export async function findInvitation(db, token) {
  const row = await db.get('SELECT * FROM invitations WHERE token_hash = ?', [sha256(String(token || ''))]);
  if (!row) throw new Error('Invitación no encontrada');
  if (row.revoked_at) throw new Error('La invitación fue revocada');
  if (row.accepted_at) throw new Error('La invitación ya fue utilizada');
  if (new Date(row.expires_at) < new Date()) throw new Error('La invitación venció');
  return row;
}

export async function acceptInvitation(db, { token, password, name }) {
  const inv = await findInvitation(db, token);
  if (!password || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
  const userId = await createUser(db, { email: inv.email, name: name || inv.name || inv.email, password });
  if (inv.is_superadmin) await update(db, 'users', userId, { is_superadmin: 1 });
  if (inv.company_id) {
    await insert(db, 'company_users', { company_id: inv.company_id, user_id: userId, role: inv.role, created_at: nowISO() });
  } else if (inv.org_id) {
    // Sin empresa concreta: se asignan todas las de la cuenta con el rol indicado.
    const empresas = await db.all('SELECT id FROM companies WHERE org_id = ?', [inv.org_id]);
    for (const e of empresas) {
      await insert(db, 'company_users', { company_id: e.id, user_id: userId, role: inv.role, created_at: nowISO() });
    }
  }
  await update(db, 'invitations', inv.id, { accepted_at: nowISO() });
  await audit(db, { companyId: inv.company_id || null, userId, entity: 'invitation', entityId: inv.id, action: 'aceptar' });
  return { userId, email: inv.email };
}

export async function revokeInvitation(db, { id, actorId }) {
  await update(db, 'invitations', id, { revoked_at: nowISO() });
  await audit(db, { companyId: null, userId: actorId, entity: 'invitation', entityId: id, action: 'revocar' });
}

export async function listInvitations(db) {
  return db.all('SELECT id, email, name, org_id, company_id, role, expires_at, accepted_at, revoked_at FROM invitations ORDER BY id DESC LIMIT 200');
}

/* -------------------------- Contraseñas -------------------------------- */

/**
 * Genera un enlace de restablecimiento. Si no hay proveedor de correo
 * configurado, el administrador entrega el enlace o una contraseña temporal.
 */
export async function createPasswordReset(db, { userId, createdBy }) {
  const user = await db.get('SELECT id, email FROM users WHERE id = ?', [userId]);
  if (!user) throw new Error('Usuario no encontrado');
  const token = randomToken(32);
  const expires = new Date(Date.now() + HORAS_RESET * 3600000).toISOString();
  await insert(db, 'password_resets', {
    user_id: user.id,
    token_hash: sha256(token),
    expires_at: expires,
    created_by: createdBy || null,
    created_at: nowISO(),
  });
  await audit(db, { companyId: null, userId: createdBy, entity: 'password_reset', entityId: user.id, action: 'crear' });
  return { token, expiresAt: expires, email: user.email };
}

export async function consumePasswordReset(db, { token, password }) {
  const row = await db.get('SELECT * FROM password_resets WHERE token_hash = ?', [sha256(String(token || ''))]);
  if (!row) throw new Error('Enlace de restablecimiento inválido');
  if (row.used_at) throw new Error('El enlace ya fue utilizado');
  if (new Date(row.expires_at) < new Date()) throw new Error('El enlace venció');
  if (!password || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
  await setPassword(db, row.user_id, password);
  await update(db, 'password_resets', row.id, { used_at: nowISO() });
  await db.run('UPDATE users SET must_change_password = 0 WHERE id = ?', [row.user_id]);
  await revokeAllSessions(db, row.user_id);
  await audit(db, { companyId: null, userId: row.user_id, entity: 'password_reset', entityId: row.user_id, action: 'consumir' });
  return { userId: row.user_id };
}

/** Contraseña temporal para entregar en mano; obliga a cambiarla al entrar. */
export async function temporaryPassword(db, { userId, actorId }) {
  const password = `Tmp-${randomToken(9)}`;
  await setPassword(db, userId, password);
  await db.run('UPDATE users SET must_change_password = 1 WHERE id = ?', [userId]);
  await revokeAllSessions(db, userId);
  await audit(db, { companyId: null, userId: actorId, entity: 'user', entityId: userId, action: 'password_temporal' });
  return { password };
}

/* ------------------------------ Usuarios -------------------------------- */

export async function setUserStatus(db, { userId, status, actorId }) {
  if (!['activo', 'suspendido'].includes(status)) throw new Error('Estado inválido');
  await update(db, 'users', userId, { status, is_active: status === 'activo' ? 1 : 0, updated_at: nowISO() });
  // Suspender corta las sesiones activas de inmediato.
  if (status === 'suspendido') await revokeAllSessions(db, userId);
  await audit(db, { companyId: null, userId: actorId, entity: 'user', entityId: userId, action: `estado:${status}` });
}

export async function deleteUser(db, { userId, actorId }) {
  const user = await db.get('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) throw new Error('Usuario no encontrado');
  if (user.is_superadmin) throw new Error('No se puede eliminar a un superadministrador desde aquí');
  await revokeAllSessions(db, userId);
  // Baja lógica: se conserva la trazabilidad de lo que contabilizó.
  await update(db, 'users', userId, { status: 'eliminado', is_active: 0, email: `eliminado+${userId}@inválido.local`, updated_at: nowISO() });
  await db.run('DELETE FROM company_users WHERE user_id = ?', [userId]);
  await audit(db, { companyId: null, userId: actorId, entity: 'user', entityId: userId, action: 'eliminar' });
}

export async function listUsers(db, { orgId = null } = {}) {
  const rows = await db.all('SELECT id, email, name, status, is_superadmin, last_login_at, created_at, must_change_password FROM users ORDER BY id');
  const out = [];
  for (const u of rows) {
    const acceso = await db.all(
      `SELECT cu.company_id, cu.role, c.legal_name, c.org_id FROM company_users cu JOIN companies c ON c.id = cu.company_id WHERE cu.user_id = ?`,
      [u.id],
    );
    if (orgId && !acceso.some((a) => Number(a.org_id) === Number(orgId))) continue;
    out.push({ ...u, empresas: acceso });
  }
  return out;
}

/* ---------------------------- Preferencias ------------------------------ */

export async function getPrefs(db, userId) {
  const row = await db.get('SELECT * FROM user_prefs WHERE user_id = ?', [userId]);
  if (!row) return { last_company_id: null, last_year: null, last_month: null, ui: null };
  return { ...row, ui: row.ui ? JSON.parse(row.ui) : null };
}

export async function savePrefs(db, userId, patch) {
  const actual = await getPrefs(db, userId);
  const data = {
    last_company_id: patch.last_company_id !== undefined ? patch.last_company_id : actual.last_company_id,
    last_org_id: patch.last_org_id !== undefined ? patch.last_org_id : actual.last_org_id,
    last_year: patch.last_year !== undefined ? patch.last_year : actual.last_year,
    last_month: patch.last_month !== undefined ? patch.last_month : actual.last_month,
    ui: patch.ui !== undefined ? JSON.stringify(patch.ui) : actual.ui ? JSON.stringify(actual.ui) : null,
    updated_at: nowISO(),
  };
  if (actual.id) await update(db, 'user_prefs', actual.id, data);
  else await insert(db, 'user_prefs', { user_id: userId, ...data, created_at: nowISO() });
  return getPrefs(db, userId);
}

/* ------------------------------ Sesiones -------------------------------- */

export async function listSessions(db, userId, { includeRevoked = false } = {}) {
  const rows = await db.all(
    `SELECT id, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at, remember
       FROM sessions WHERE user_id = ? ${includeRevoked ? '' : 'AND revoked_at IS NULL'} ORDER BY last_seen_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    ...r,
    activa: !r.revoked_at && new Date(r.expires_at) > new Date(),
    dispositivo: /mobile|android|iphone/i.test(r.user_agent || '') ? 'móvil' : 'escritorio',
    navegador: /edg/i.test(r.user_agent || '') ? 'Edge' : /chrome/i.test(r.user_agent || '') ? 'Chrome' : /firefox/i.test(r.user_agent || '') ? 'Firefox' : /safari/i.test(r.user_agent || '') ? 'Safari' : 'otro',
  }));
}

export async function revokeSessionById(db, { sessionId, actorId, userId }) {
  const row = await db.get('SELECT * FROM sessions WHERE id = ?', [sessionId]);
  if (!row) throw new Error('Sesión no encontrada');
  if (userId && Number(row.user_id) !== Number(userId)) throw new Error('La sesión no pertenece al usuario');
  await db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [nowISO(), sessionId]);
  await audit(db, { companyId: null, userId: actorId, entity: 'session', entityId: sessionId, action: 'revocar' });
}

/* ------------------------------- Uso ------------------------------------ */

export async function usageReport(db, userId) {
  const user = await db.get('SELECT id, email, name, status, is_superadmin, created_at, last_login_at FROM users WHERE id = ?', [userId]);
  if (!user) throw new Error('Usuario no encontrado');
  const sesiones = await listSessions(db, userId);
  const accesos = await db.all('SELECT id, created_at, ip FROM audit_log WHERE user_id = ? AND action = ? ORDER BY id DESC LIMIT 20', [userId, 'login']);
  const acciones = await db.all('SELECT id, entity, entity_id, action, company_id, created_at FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 20', [userId]);
  const almacenamiento = await db.get(
    `SELECT COALESCE(SUM(size),0) AS bytes, COUNT(*) AS archivos FROM files WHERE uploaded_by = ?`,
    [userId],
  );
  const empresas = await db.all(
    'SELECT c.id, c.legal_name, c.rfc, cu.role FROM company_users cu JOIN companies c ON c.id = cu.company_id WHERE cu.user_id = ?',
    [userId],
  );
  return {
    user,
    empresas,
    sesiones,
    sesionesActivas: sesiones.filter((s) => s.activa).length,
    accesos,
    acciones,
    almacenamiento: { bytes: Number(almacenamiento.bytes || 0), archivos: Number(almacenamiento.archivos || 0) },
  };
}

/** Bitácora filtrable por usuario, empresa, acción y fecha. */
export async function auditQuery(db, { userId, companyId, action, from, to, limit = 200 } = {}) {
  const where = ['1 = 1'];
  const params = [];
  if (userId) { where.push('a.user_id = ?'); params.push(userId); }
  if (companyId) { where.push('a.company_id = ?'); params.push(companyId); }
  if (action) { where.push('a.action LIKE ?'); params.push(`%${action}%`); }
  if (from) { where.push('a.created_at >= ?'); params.push(from); }
  if (to) { where.push('a.created_at <= ?'); params.push(`${to}T23:59:59`); }
  const rows = await db.all(
    `SELECT a.id, a.user_id, u.email, a.company_id, a.entity, a.entity_id, a.action, a.ip, a.created_at
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ${Math.min(Number(limit) || 200, 1000)}`,
    params,
  );
  return rows;
}
