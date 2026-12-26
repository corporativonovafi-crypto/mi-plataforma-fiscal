/**
 * Autenticación, sesiones, roles y permisos.
 *
 * - Contraseñas con scrypt + sal aleatoria. Nunca se guarda la contraseña.
 * - Sesiones por token opaco: al cliente se le entrega el token, en la base
 *   sólo queda su SHA-256 (una copia de la base no permite suplantar sesiones).
 * - El rol es por empresa (company_users), no global: un usuario puede ser
 *   contador en una empresa y consulta en otra.
 */

import crypto from 'node:crypto';
import { insert, update } from '../db/index.js';
import { nowISO, randomToken, sha256 } from './util.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_HOURS = 12;
const REMEMBER_DAYS = 30;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

/* ------------------------------- Permisos ------------------------------- */

export const ROLES = ['admin', 'contador', 'auxiliar', 'revisor', 'consulta'];
export const PERMISSIONS = ['consultar', 'crear', 'editar', 'eliminar', 'autorizar', 'contabilizar', 'cancelar', 'exportar', 'administrar', 'ver_accesos'];

export const ROLE_MATRIX = {
  admin: ['consultar', 'crear', 'editar', 'eliminar', 'autorizar', 'contabilizar', 'cancelar', 'exportar', 'administrar', 'ver_accesos'],
  contador: ['consultar', 'crear', 'editar', 'eliminar', 'autorizar', 'contabilizar', 'cancelar', 'exportar'],
  auxiliar: ['consultar', 'crear', 'editar'],
  revisor: ['consultar', 'autorizar', 'exportar'],
  consulta: ['consultar'],
};

export const can = (role, permission) => (ROLE_MATRIX[role] || []).includes(permission);

/* ------------------------------ Contraseñas ----------------------------- */

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, salt, expected) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(String(expected), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function createUser(db, { email, name, password }) {
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Correo inválido');
  if (!password || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
  const existing = await db.get('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
  if (existing) throw new Error('Ya existe un usuario con ese correo');
  const { hash, salt } = hashPassword(password);
  const id = await insert(db, 'users', {
    email: email.toLowerCase(),
    name,
    password_hash: hash,
    password_salt: salt,
    is_active: 1,
    failed_attempts: 0,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  return id;
}

export async function setPassword(db, userId, password) {
  if (!password || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
  const { hash, salt } = hashPassword(password);
  await update(db, 'users', userId, { password_hash: hash, password_salt: salt, updated_at: nowISO() });
}

/** Verifica credenciales. Devuelve el usuario o lanza un error genérico. */
/** Exige superadministrador de plataforma. */
export function requireSuperadmin(user) {
  if (!user?.is_superadmin) {
    const err = new Error('Se requiere superadministrador de plataforma');
    err.status = 403;
    throw err;
  }
}

export async function authenticate(db, email, password, ctx = {}) {
  const user = await db.get('SELECT * FROM users WHERE email = ?', [String(email || '').toLowerCase()]);
  const generic = new Error('Credenciales incorrectas');
  if (!user || !user.is_active) throw generic;
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    throw new Error('Cuenta bloqueada temporalmente por intentos fallidos');
  }
  if (!verifyPassword(password, user.password_salt, user.password_hash)) {
    const attempts = Number(user.failed_attempts || 0) + 1;
    const patch = { failed_attempts: attempts, updated_at: nowISO() };
    if (attempts >= MAX_ATTEMPTS) {
      patch.locked_until = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
      patch.failed_attempts = 0;
    }
    await update(db, 'users', user.id, patch);
    throw generic;
  }
  await update(db, 'users', user.id, { failed_attempts: 0, locked_until: null, last_login_at: nowISO() });
  return user;
}

/* -------------------------------- Sesiones ------------------------------ */

/**
 * Crea una sesión. Con `remember` dura 30 días y se renueva al usarse; sin él,
 * 12 horas. Devuelve también el token CSRF que el cliente debe enviar en toda
 * petición que modifique datos.
 */
export async function createSession(db, user, ctx = {}) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const remember = Boolean(ctx.remember);
  const expires = new Date(Date.now() + (remember ? REMEMBER_DAYS * 86400000 : SESSION_HOURS * 3600000)).toISOString();
  await insert(db, 'sessions', {
    user_id: user.id,
    token_hash: sha256(token),
    csrf_token: csrf,
    remember: remember ? 1 : 0,
    expires_at: expires,
    ip: ctx.ip || null,
    user_agent: (ctx.userAgent || '').slice(0, 300),
    last_seen_at: nowISO(),
    created_at: nowISO(),
  });
  return { token, csrf, remember, expiresAt: expires };
}

/** Compara el token CSRF en tiempo constante. */
export function verifyCsrf(session, provided) {
  if (!session?.csrf_token || !provided) return false;
  const a = Buffer.from(String(session.csrf_token));
  const b = Buffer.from(String(provided));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function resolveSession(db, token) {
  if (!token) return null;
  const row = await db.get('SELECT * FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!row) return null;
  if (row.revoked_at) return null;
  const now = new Date();
  if (new Date(row.expires_at) < now) return null;
  const user = await db.get(
    'SELECT id, email, name, is_active, status, is_superadmin, must_change_password FROM users WHERE id = ?',
    [row.user_id],
  );
  // Suspender a un usuario corta sus sesiones de inmediato.
  if (!user || !user.is_active || user.status !== 'activo') return null;

  // Renovación deslizante: si queda menos de la mitad del plazo, se extiende.
  const total = (row.remember ? REMEMBER_DAYS * 86400000 : SESSION_HOURS * 3600000);
  const restante = new Date(row.expires_at) - now;
  if (restante < total / 2) {
    const nueva = new Date(now.getTime() + total).toISOString();
    await db.run('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE id = ?', [nueva, nowISO(), row.id]);
    row.expires_at = nueva;
  } else {
    await db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [nowISO(), row.id]);
  }
  return { session: row, user };
}

export async function revokeSession(db, token) {
  if (!token) return;
  await db.run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [nowISO(), sha256(token)]);
}

export async function revokeAllSessions(db, userId) {
  await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowISO(), userId]);
}

/** Empresas del usuario con su rol. */
export async function companiesForUser(db, userId) {
  return db.all(
    `SELECT c.id, c.legal_name, c.rfc, c.currency, c.fiscal_year, c.is_demo, cu.role
       FROM company_users cu JOIN companies c ON c.id = cu.company_id
      WHERE cu.user_id = ? AND c.is_active = 1
      ORDER BY c.legal_name`,
    [userId],
  );
}

/**
 * Verifica que el usuario tenga acceso a la empresa y el permiso.
 * Se llama en cada endpoint con company_id. Es la barrera de aislamiento.
 */
export async function requireCompanyAccess(db, user, companyId, permission = 'consultar') {
  const row = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, user.id]);
  if (!row) {
    const err = new Error('Sin acceso a la empresa solicitada');
    err.status = 403;
    throw err;
  }
  if (permission && !can(row.role, permission)) {
    const err = new Error(`El rol ${row.role} no tiene permiso para ${permission}`);
    err.status = 403;
    throw err;
  }
  return row.role;
}

/* -------------------------- Límite de intentos -------------------------- */

/**
 * Límite por clave (IP o cuenta) con contador en la BASE, no en memoria.
 *
 * En Vercel cada instancia tiene su propio proceso: un Map se reiniciaría y dos
 * instancias no compartirían nada. Con la fila única y `ON CONFLICT` la suma es
 * atómica y el límite vale para todo el despliegue.
 *
 * Lanza un error 429 cuando se excede.
 */
export async function rateLimit(db, clave, max = 20, windowMs = 60000) {
  const ahora = new Date();
  const fin = new Date(ahora.getTime() + windowMs).toISOString();
  const iso = ahora.toISOString();

  await db.run(
    `INSERT INTO rate_limits (clave, contador, ventana_fin, updated_at)
     VALUES (?, 1, ?, ?)
     ON CONFLICT (clave) DO UPDATE SET
       contador = CASE WHEN rate_limits.ventana_fin < ? THEN 1 ELSE rate_limits.contador + 1 END,
       ventana_fin = CASE WHEN rate_limits.ventana_fin < ? THEN ? ELSE rate_limits.ventana_fin END,
       updated_at = ?`,
    [clave, fin, iso, iso, iso, fin, iso],
  );

  const row = await db.get('SELECT contador FROM rate_limits WHERE clave = ?', [clave]);
  const contador = Number(row?.contador || 1);

  // Limpieza oportunista: una de cada 50 llamadas borra ventanas vencidas.
  if (Math.random() < 0.02) {
    await db.run('DELETE FROM rate_limits WHERE ventana_fin < ?', [iso]);
  }

  if (contador > max) {
    const err = new Error('Demasiadas solicitudes. Intente más tarde.');
    err.status = 429;
    throw err;
  }
  return contador;
}
