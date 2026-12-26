/**
 * Fase B: plataforma multiusuario.
 * Invitación, alta, sesión persistente, preferencias, suspensión, restablecimiento
 * y aislamiento entre cuentas. Todo con datos ficticios.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import {
  authenticate, createSession, resolveSession, verifyCsrf, revokeAllSessions, can,
} from '../src/core/security.js';
import * as plataforma from '../src/domain/plataforma.js';

let db;
let T;
let S;

test('preparación', async () => {
  T = await createTestDb('plataforma');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: `admin-${Date.now()}@ficticio.mx`, password: 'Admin.Ficticio.2026' });
  console.log(`  motor: ${engineLabel()}`);
});

test('el usuario demo NO es superadministrador; sólo administra su empresa', async () => {
  const u = await db.get('SELECT * FROM users WHERE id = ?', [S.userId]);
  assert.equal(u.is_superadmin, 0, 'el demo nunca es superadministrador');
  const rol = await db.get('SELECT role FROM company_users WHERE user_id = ? AND company_id = ?', [S.userId, S.companyId]);
  assert.equal(rol.role, 'admin', 'sí es administrador de su empresa ficticia');
  const org = await db.get('SELECT * FROM orgs WHERE id = ?', [S.orgId]);
  assert.equal(org.kind, 'despacho');
  const company = await db.get('SELECT * FROM companies WHERE id = ?', [S.companyId]);
  assert.equal(Number(company.org_id), Number(S.orgId), 'la empresa cuelga de la cuenta');
});

test('invitación → alta → inicio de sesión con "mantener sesión"', async () => {
  const inv = await plataforma.createInvitation(db, {
    email: 'contador@ficticio.mx', name: 'CONTADOR FICTICIO',
    orgId: S.orgId, companyId: S.companyId, role: 'contador', createdBy: S.userId,
  });
  assert.ok(inv.token);

  // El enlace muestra los datos mínimos sin revelar nada más.
  const vista = await plataforma.findInvitation(db, inv.token);
  assert.equal(vista.email, 'contador@ficticio.mx');
  assert.equal(vista.role, 'contador');

  const alta = await plataforma.acceptInvitation(db, { token: inv.token, password: 'Contador.Ficticio.2026', name: 'CONTADOR FICTICIO' });
  assert.ok(alta.userId);

  // Un enlace no se puede usar dos veces.
  await assert.rejects(() => plataforma.acceptInvitation(db, { token: inv.token, password: 'Otra.Clave.2026' }), /ya fue utilizada/);

  const user = await authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026');
  const ses = await createSession(db, user, { remember: true, ip: '10.0.0.1', userAgent: 'Mozilla/5.0 Chrome' });
  assert.equal(ses.remember, true);
  assert.ok(ses.csrf, 'la sesión trae token CSRF');

  // 30 días, no 12 horas.
  const dias = (new Date(ses.expiresAt) - Date.now()) / 86400000;
  assert.ok(dias > 29 && dias < 31, `duración recordada: ${dias.toFixed(2)} días`);

  const resuelta = await resolveSession(db, ses.token);
  assert.equal(resuelta.user.email, 'contador@ficticio.mx');
  assert.equal(resuelta.user.is_superadmin, 0, 'un contador no es superadministrador');
  const rol = await db.get('SELECT role FROM company_users WHERE user_id = ? AND company_id = ?', [user.id, S.companyId]);
  assert.equal(rol.role, 'contador');
  assert.equal(can(rol.role, 'contabilizar'), true);
  assert.equal(can(rol.role, 'administrar'), false);
});

test('la sesión sin "mantener" dura 12 horas', async () => {
  const user = await authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026');
  const s = await createSession(db, user, {});
  const horas = (new Date(s.expiresAt) - Date.now()) / 3600000;
  assert.ok(horas > 11.9 && horas < 12.1, `duración: ${horas.toFixed(2)} h`);
});

test('preferencias: al volver entra en la misma empresa y periodo', async () => {
  const user = await authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026');
  await plataforma.savePrefs(db, user.id, { last_company_id: S.companyId, last_org_id: S.orgId, last_year: 2026, last_month: 11, ui: { filtro: 'pendientes' } });

  // "Cerrar el navegador": se descarta la sesión y se vuelve a leer de la base.
  await revokeAllSessions(db, user.id);
  const p = await plataforma.getPrefs(db, user.id);
  assert.equal(Number(p.last_company_id), Number(S.companyId));
  assert.equal(p.last_year, 2026);
  assert.equal(p.last_month, 11);
  assert.deepEqual(p.ui, { filtro: 'pendientes' });
});

test('suspender corta las sesiones activas en el acto', async () => {
  const user = await authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026');
  const s = await createSession(db, user, { remember: true });
  assert.ok(await resolveSession(db, s.token), 'antes de suspender hay sesión');

  await plataforma.setUserStatus(db, { userId: user.id, status: 'suspendido', actorId: S.userId });
  assert.equal(await resolveSession(db, s.token), null, 'la sesión deja de valer de inmediato');
  const u = await db.get('SELECT * FROM users WHERE id = ?', [user.id]);
  assert.equal(u.status, 'suspendido');
  assert.equal(u.is_active, 0);

  await assert.rejects(() => authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026'));

  await plataforma.setUserStatus(db, { userId: user.id, status: 'activo', actorId: S.userId });
  assert.ok(await authenticate(db, 'contador@ficticio.mx', 'Contador.Ficticio.2026'), 'reactivar permite volver a entrar');
});

test('restablecimiento: enlace de un solo uso que revoca sesiones', async () => {
  const user = await db.get('SELECT * FROM users WHERE email = ?', ['contador@ficticio.mx']);
  const s = await createSession(db, user, {});
  const r = await plataforma.createPasswordReset(db, { userId: user.id, createdBy: S.userId });

  await plataforma.consumePasswordReset(db, { token: r.token, password: 'Nueva.Clave.Ficticia.1' });
  assert.equal(await resolveSession(db, s.token), null, 'las sesiones previas se cortan');
  assert.ok(await authenticate(db, 'contador@ficticio.mx', 'Nueva.Clave.Ficticia.1'));

  await assert.rejects(() => plataforma.consumePasswordReset(db, { token: r.token, password: 'Otra.Clave.Ficticia.2' }), /ya fue utilizado/);
});

test('contraseña temporal: obliga a cambiarla y corta sesiones', async () => {
  const user = await db.get('SELECT * FROM users WHERE email = ?', ['contador@ficticio.mx']);
  const s = await createSession(db, user, {});
  const { password } = await plataforma.temporaryPassword(db, { userId: user.id, actorId: S.userId });
  assert.ok(password.length > 10);
  assert.equal(await resolveSession(db, s.token), null);
  const u = await db.get('SELECT * FROM users WHERE id = ?', [user.id]);
  assert.equal(u.must_change_password, 1);
  const login = await authenticate(db, 'contador@ficticio.mx', password);
  assert.equal(login.must_change_password, 1);
});

test('aislamiento entre cuentas: una empresa de otra cuenta no se alcanza', async () => {
  const otraOrg = await plataforma.createOrg(db, { name: 'DESPACHO FICTICIO DOS', kind: 'despacho', userId: S.userId });
  const otraEmpresa = await insert(db, 'companies', {
    org_id: otraOrg, legal_name: 'EMPRESA FICTICIA DOS SA DE CV', rfc: 'XAXX010101000',
    tax_regime: '601', currency: 'MXN', fiscal_year: 2026, is_active: 1, is_demo: 1,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });

  const contador = await db.get('SELECT * FROM users WHERE email = ?', ['contador@ficticio.mx']);
  const acceso = await db.get('SELECT role FROM company_users WHERE user_id = ? AND company_id = ?', [contador.id, otraEmpresa]);
  assert.equal(acceso, null, 'no tiene acceso a la empresa de la otra cuenta');

  const { requireCompanyAccess } = await import('../src/core/security.js');
  await assert.rejects(() => requireCompanyAccess(db, contador, otraEmpresa, 'consultar'), /Sin acceso/);

  // Las cuentas listan sólo sus empresas.
  const orgs = await plataforma.listOrgs(db);
  const dos = orgs.find((o) => Number(o.id) === Number(otraOrg));
  assert.equal(dos.empresas, 1);
  assert.equal(dos.usuarios, 0, 'sin usuarios asignados');
});

test('CSRF: token correcto, ausente y distinto', async () => {
  const cuenta = await db.get('SELECT * FROM users WHERE email = ?', ['contador@ficticio.mx']);
  const { password } = await plataforma.temporaryPassword(db, { userId: cuenta.id, actorId: S.userId });
  const user = await authenticate(db, 'contador@ficticio.mx', password);
  const s = await createSession(db, user, {});
  const { session } = await resolveSession(db, s.token);
  assert.equal(verifyCsrf(session, s.csrf), true);
  assert.equal(verifyCsrf(session, 'otro-token'), false);
  assert.equal(verifyCsrf(session, ''), false);
  assert.equal(verifyCsrf(session, null), false);
});

test('límite de intentos por cuenta, con contador en la base', async () => {
  const { rateLimit } = await import('../src/core/security.js');
  const clave = `prueba:${Date.now()}`;
  for (let i = 0; i < 5; i++) await rateLimit(db, clave, 5, 60000);
  await assert.rejects(() => rateLimit(db, clave, 5, 60000), /Demasiadas solicitudes/);

  // Dos conexiones distintas a la MISMA base comparten el contador: es lo que
  // simula dos instancias de Vercel.
  const otra = await openDb(T.url);
  await assert.rejects(() => rateLimit(otra, clave, 5, 60000), /Demasiadas solicitudes/);
  await otra.close();

  const fila = await db.get('SELECT contador FROM rate_limits WHERE clave = ?', [clave]);
  assert.ok(Number(fila.contador) >= 6, `contador compartido: ${fila.contador}`);
});

test('seedDemo se niega a correr en producción', async () => {
  const previo = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(() => seedDemo(db, { email: 'x@y.mx', password: 'Clave.Ficticia.2026' }), /production/);
  } finally {
    process.env.NODE_ENV = previo;
  }
});

test('reporte de uso: sesiones activas, último acceso y almacenamiento', async () => {
  const cuenta = await db.get('SELECT * FROM users WHERE email = ?', ['contador@ficticio.mx']);
  const { password } = await plataforma.temporaryPassword(db, { userId: cuenta.id, actorId: S.userId });
  const user = await authenticate(db, 'contador@ficticio.mx', password);
  // Sin una sesión abierta no hay "sesiones activas" que reportar.
  await createSession(db, user, { remember: true, ip: '10.0.0.9', userAgent: 'Mozilla/5.0 Chrome' });
  const r = await plataforma.usageReport(db, user.id);
  assert.equal(r.user.email, 'contador@ficticio.mx');
  assert.ok(Array.isArray(r.sesiones));
  assert.ok(r.sesionesActivas >= 1);
  assert.ok(r.empresas.length >= 1);
  assert.equal(typeof r.almacenamiento.bytes, 'number');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
