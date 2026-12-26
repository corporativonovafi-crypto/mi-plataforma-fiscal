/**
 * API HTTP. Todas las rutas de negocio cuelgan de /api/c/:cid/ y pasan por
 * `requireCompanyAccess`: sin pertenencia a la empresa no hay datos, aunque el
 * identificador sea correcto.
 */

import { insert, update } from './db/index.js';
import { HttpError } from './core/http.js';
import { nowISO, money, toISODate, toCents, monthRange, safeJsonParse } from './core/util.js';
import { authenticate, createSession, revokeSession, companiesForUser, requireCompanyAccess, setPassword, can, ROLES, requireSuperadmin, rateLimit } from './core/security.js';
import * as plataforma from './domain/plataforma.js';
import { saveFile, readFile, audit, backupCompany, restoreCompany } from './core/storage.js';
import { revokeAllSessions } from './core/security.js';
import * as catalogo from './domain/catalogo.js';
import * as planCuentas from './domain/plan_cuentas.js';
import * as cfdi from './domain/cfdi.js';
import * as bancos from './domain/bancos.js';
import * as conciliacion from './domain/conciliacion.js';
import * as contab from './domain/contabilizador.js';
import * as polizas from './domain/polizas.js';
import * as provisiones from './domain/provisiones.js';
import * as reportes from './domain/reportes.js';
import * as procesos from './domain/procesos.js';
import * as lotes from './domain/lotes.js';
import * as eliminar from './domain/eliminar.js';
import * as ai from './domain/ai.js';
import * as ce from './domain/sat/ce.js';
import * as diot from './domain/sat/diot.js';
import * as descarga from './domain/sat/descarga.js';
import * as contpaqi from './export/contpaqi.js';
import * as satCatalogo from './domain/sat_catalogo.js';
import * as cierre from './domain/cierre.js';
import * as fiscalIA from './domain/ia/fiscal.js';
import * as antiguedad from './domain/antiguedad.js';
import * as conciliacionMes from './domain/conciliacion_mes.js';
import * as ivaFlujo from './domain/iva_flujo.js';
import * as exportes from './domain/exportes.js';
import * as boveda from './domain/boveda.js';
import * as efos from './domain/efos.js';
import * as sellos from './domain/sellos.js';
import * as buzon from './domain/buzon.js';
import * as expediente from './domain/expediente.js';
import * as enlaces from './domain/enlaces.js';
import * as fonacot from './domain/fonacot.js';
import * as depreciacion from './domain/depreciacion.js';
import * as moneda from './domain/moneda.js';
import * as pagos from './domain/pagos.js';
import * as perdidas from './domain/perdidas.js';
import * as saldosFavor from './domain/saldos_favor.js';
import * as cufin from './domain/cufin.js';
import * as isn from './domain/isn.js';
import * as ema from './domain/ema.js';
import * as pld from './domain/pld.js';
import * as iaInstrucciones from './domain/ia/instrucciones.js';
import * as efirma from './domain/sat/efirma.js';
import * as clientes from './domain/clientes.js';
import * as validacion from './domain/validacion.js';
import * as csf from './domain/csf.js';
import * as ceXsd from './domain/ce_xsd.js';
import * as alertas from './domain/alertas.js';
import { MODULOS, ESQUELETOS } from './domain/mapa.js';
import * as migracion from './domain/migracion.js';
import * as importar from './domain/importar.js';
import { writeXlsx } from './export/xlsx.js';
import { renderPdf } from './export/pdf.js';

const ok = (data) => ({ ok: true, data });

// Respuesta binaria: app.js la detecta por `__file` y la manda con
// Content-Disposition (src/core/http.js sendFile). Faltaba y por eso las
// descargas —CONTPAQi, Excel, PDF, XML— respondían 500.
const file = (buffer, filename, contentType) => ({ __file: { buffer, filename, contentType } });

export function registerRoutes(router, db) {
  const sessionCookie = (token) => `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 3600}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

  /* ------------------------------ Sesión ------------------------------- */
  router.post('/api/auth/login', async (ctx) => {
    const { email, password, remember } = ctx.body;
    // Límite por IP y por cuenta: frena el ataque distribuido y el dirigido.
    // Límites por defecto: 30 intentos por IP y 8 por cuenta cada minuto. Se
    // pueden ampliar por entorno (las pruebas E2E inician sesión muchas veces).
    await rateLimit(db, `login:ip:${ctx.ip}`, Number(process.env.RATE_LIMIT_LOGIN_IP || 30), 60000);
    await rateLimit(db, `login:cuenta:${String(email || '').toLowerCase()}`, Number(process.env.RATE_LIMIT_LOGIN_CUENTA || 8), 60000);
    const user = await authenticate(db, email, password, { ip: ctx.ip, userAgent: ctx.userAgent });
    if (user.status !== 'activo') throw new HttpError(403, 'La cuenta está suspendida');
    const { token, csrf, expiresAt } = await createSession(db, user, { ip: ctx.ip, userAgent: ctx.userAgent, remember: !!remember });
    const companies = await companiesForUser(db, user.id);
    const prefs = await plataforma.getPrefs(db, user.id);
    await audit(db, { companyId: null, userId: user.id, entity: 'user', entityId: user.id, action: 'login', after: { remember: !!remember }, ip: ctx.ip });
    const maxAge = remember ? 30 * 24 * 3600 : 12 * 3600;
    return {
      ...ok({
        user: { id: user.id, email: user.email, name: user.name, is_superadmin: !!user.is_superadmin, must_change_password: !!user.must_change_password },
        companies,
        prefs,
        csrf,
        expiresAt,
      }),
      headers: { 'Set-Cookie': `${sessionCookie(token)}; Max-Age=${maxAge}` },
    };
  });

  /* --------------------- Recuperación e invitación --------------------- */
  router.post('/api/auth/forgot', async (ctx) => {
    const email = String(ctx.body.email || '').toLowerCase().trim();
    const user = await db.get('SELECT id FROM users WHERE email = ? AND is_active = 1', [email]);
    // Respuesta uniforme: no se revela si el correo existe.
    if (!user) return ok({ enviado: true });
    const { token, expiresAt } = await plataforma.createPasswordReset(db, { userId: user.id, createdBy: null });
    const proveedor = Boolean(process.env.MAIL_PROVIDER && process.env.MAIL_API_KEY);
    if (!proveedor) {
      return ok({ enviado: false, manual: true, mensaje: 'No hay proveedor de correo configurado. Pida al administrador un enlace o una contraseña temporal.', expiresAt });
    }
    return ok({ enviado: true, expiresAt });
  });

  router.post('/api/auth/reset', async (ctx) => {
    const r = await plataforma.consumePasswordReset(db, { token: ctx.body.token, password: ctx.body.password });
    return ok({ userId: r.userId, cambiado: true });
  });

  router.get('/api/auth/invitation/:token', async (ctx) => {
    const inv = await plataforma.findInvitation(db, ctx.params.token);
    const empresa = inv.company_id ? await db.get('SELECT legal_name FROM companies WHERE id = ?', [inv.company_id]) : null;
    return ok({ email: inv.email, name: inv.name, role: inv.role, empresa: empresa?.legal_name || null });
  });

  router.post('/api/auth/invitation/:token', async (ctx) => {
    const r = await plataforma.acceptInvitation(db, { token: ctx.params.token, password: ctx.body.password, name: ctx.body.name });
    return ok(r);
  });

  /* ----------------------------- Sesión -------------------------------- */
  router.post('/api/auth/logout', async (ctx) => {
    await revokeSession(db, ctx.token);
    return { ...ok({}), headers: { 'Set-Cookie': 'sid=; Path=/; HttpOnly; Max-Age=0' } };
  });

  // Mapa de la herramienta: lo usan la pantalla «Próximamente» y el documento.
  router.get('/api/mapa', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok(MODULOS);
  });

  router.get('/api/me', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok({
      user: ctx.user,
      companies: await companiesForUser(db, ctx.user.id),
      prefs: await plataforma.getPrefs(db, ctx.user.id),
      csrf: ctx.session?.csrf_token || null,
    });
  });

  router.put('/api/me/prefs', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok(await plataforma.savePrefs(db, ctx.user.id, ctx.body));
  });

  router.get('/api/me/sessions', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok(await plataforma.listSessions(db, ctx.user.id));
  });

  router.post('/api/me/sessions/:id/revoke', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    await plataforma.revokeSessionById(db, { sessionId: Number(ctx.params.id), actorId: ctx.user.id, userId: ctx.user.id });
    return ok({ revocada: true });
  });

  /* ------------------- Superadministrador de plataforma ----------------- */
  const admin = (method, path, handler) => {
    router[method](`/api/admin${path}`, async (ctx) => {
      if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
      requireSuperadmin(ctx.user);
      return handler(ctx);
    });
  };

  admin('get', '/users', async () => ok(await plataforma.listUsers(db)));

  admin('post', '/invitations', async (ctx) => {
    const { token, expiresAt, id } = await plataforma.createInvitation(db, { ...ctx.body, createdBy: ctx.user.id });
    const base = process.env.PUBLIC_URL || '';
    return ok({ id, expiresAt, enlace: `${base}/?invitacion=${token}` });
  });

  admin('get', '/invitations', async () => ok(await plataforma.listInvitations(db)));

  admin('post', '/invitations/:id/revoke', async (ctx) => {
    await plataforma.revokeInvitation(db, { id: Number(ctx.params.id), actorId: ctx.user.id });
    return ok({ revocada: true });
  });

  admin('post', '/users/:id/status', async (ctx) => {
    await plataforma.setUserStatus(db, { userId: Number(ctx.params.id), status: ctx.body.status, actorId: ctx.user.id });
    return ok({ status: ctx.body.status });
  });

  admin('post', '/users/:id/reset', async (ctx) => {
    const r = await plataforma.createPasswordReset(db, { userId: Number(ctx.params.id), createdBy: ctx.user.id });
    const base = process.env.PUBLIC_URL || '';
    return ok({ enlace: `${base}/?reset=${r.token}`, expiresAt: r.expiresAt });
  });

  admin('post', '/users/:id/temp-password', async (ctx) => ok(await plataforma.temporaryPassword(db, { userId: Number(ctx.params.id), actorId: ctx.user.id })));

  admin('post', '/users/:id/revoke-sessions', async (ctx) => {
    await revokeAllSessions(db, Number(ctx.params.id));
    await audit(db, { companyId: null, userId: ctx.user.id, entity: 'session', entityId: ctx.params.id, action: 'revocar_todas' });
    return ok({ revocadas: true });
  });

  admin('del', '/users/:id', async (ctx) => {
    await plataforma.deleteUser(db, { userId: Number(ctx.params.id), actorId: ctx.user.id });
    return ok({ eliminado: true });
  });

  admin('get', '/companies', async () =>
    ok(
      await db.all(
        `SELECT c.id, c.legal_name, c.rfc, c.org_id, o.name AS org_name,
                (SELECT COUNT(*) FROM company_users cu WHERE cu.company_id = c.id) AS usuarios
           FROM companies c LEFT JOIN orgs o ON o.id = c.org_id
          ORDER BY o.name, c.legal_name`,
      ),
    ),
  );

  /** Alta directa: crea el usuario y devuelve una contraseña temporal. */
  admin('post', '/users', async (ctx) => {
    const { email, name, companyId, role = 'consulta' } = ctx.body;
    const { createUser } = await import('./core/security.js');
    if (!ROLES.includes(role)) throw new HttpError(422, 'Rol inválido');
    const userId = await createUser(db, { email, name: name || email, password: `Tmp-${Math.random().toString(36).slice(2, 12)}` });
    if (companyId) await plataforma.assignUser(db, { companyId: Number(companyId), userId, role, actorId: ctx.user.id });
    const { password } = await plataforma.temporaryPassword(db, { userId, actorId: ctx.user.id });
    return ok({ userId, password });
  });

  admin('get', '/orgs', async () => ok(await plataforma.listOrgs(db)));

  admin('post', '/orgs', async (ctx) => ok({ id: await plataforma.createOrg(db, { name: ctx.body.name, kind: ctx.body.kind, userId: ctx.user.id }) }));

  admin('post', '/orgs/:id/status', async (ctx) => {
    await plataforma.setOrgStatus(db, { orgId: Number(ctx.params.id), status: ctx.body.status, userId: ctx.user.id });
    return ok({ status: ctx.body.status });
  });

  admin('post', '/companies/:id/users', async (ctx) => {
    await plataforma.assignUser(db, { companyId: Number(ctx.params.id), userId: Number(ctx.body.userId), role: ctx.body.role, actorId: ctx.user.id });
    return ok({ asignado: true });
  });

  admin('get', '/usage/:id', async (ctx) => ok(await plataforma.usageReport(db, Number(ctx.params.id))));

  admin('get', '/audit', async (ctx) => ok(await plataforma.auditQuery(db, ctx.query)));
  admin('get', '/ai/consumo', async (ctx) => ok(await iaInstrucciones.consumoPlataforma(db)));

  router.post('/api/me/password', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    await setPassword(db, ctx.user.id, ctx.body.password);
    return ok({ changed: true });
  });

  /* --------------------- Cartera de clientes (varios RFC) --------------------- */
  router.get('/api/clientes', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    // Aprovecha la consulta para purgar los RFC cuyo plazo de 30 días ya venció
    // (no hay verificador automático en este entorno); si falla, no estorba.
    try { await clientes.ejecutarEliminaciones(db); } catch { /* se reintenta en la próxima consulta */ }
    const incluirArchivados = ctx.query.archivados === '1';
    return ok(await clientes.listarClientes(db, ctx.user.id, { incluirArchivados }));
  });

  router.post('/api/clientes', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try {
      const r = await clientes.crearRfc(db, { userId: ctx.user.id, rfc: ctx.body.rfc, legalName: ctx.body.legalName, taxRegime: ctx.body.taxRegime,
        zipCode: ctx.body.zipCode, fiscalYear: ctx.body.fiscalYear, periodosHasta: ctx.body.periodosHasta, catalogo: ctx.body.catalogo,
        fiscalAddress: ctx.body.fiscalAddress });
      return ok(r);
    } catch (e) { throw new HttpError(422, e.message); }
  });

  // Lectura del PDF de la Constancia de Situación Fiscal para llenar el asistente.
  router.post('/api/clientes/csf', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    const f = ctx.files && ctx.files[0];
    if (!f) throw new HttpError(422, 'Cargue el PDF de la constancia');
    try { return ok(csf.leerCsf(f.data)); } catch (e) { throw new HttpError(422, e.message); }
  });

  router.post('/api/clientes/:id/archivar', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.archivar(db, { companyId: Number(ctx.params.id), userId: ctx.user.id })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/reactivar', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.reactivar(db, { companyId: Number(ctx.params.id), userId: ctx.user.id })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/eliminar', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.solicitarEliminacion(db, { companyId: Number(ctx.params.id), userId: ctx.user.id, confirmacion: ctx.body.confirmacion })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/eliminar/cancelar', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.cancelarEliminacion(db, { companyId: Number(ctx.params.id), userId: ctx.user.id })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.get('/api/clientes/:id/equipo', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    await requireCompanyAccess(db, ctx.user, Number(ctx.params.id), 'consultar');
    return ok(await clientes.listarEquipo(db, Number(ctx.params.id)));
  });
  router.post('/api/clientes/:id/equipo', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.invitarColaborador(db, { companyId: Number(ctx.params.id), actorId: ctx.user.id, email: ctx.body.email, role: ctx.body.role, name: ctx.body.name })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/equipo/quitar', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.quitarColaborador(db, { companyId: Number(ctx.params.id), actorId: ctx.user.id, userId: Number(ctx.body.userId) })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/transferir', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.invitarAdministrador(db, { companyId: Number(ctx.params.id), actorId: ctx.user.id, email: ctx.body.email })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  router.post('/api/clientes/:id/salir', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    try { return ok(await clientes.salirDelRfc(db, { companyId: Number(ctx.params.id), userId: ctx.user.id })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  admin('post', '/clientes/eliminaciones/ejecutar', async (ctx) => ok(await clientes.ejecutarEliminaciones(db, { fecha: ctx.body.fecha })));

  /* ----------------------------- Empresas ------------------------------ */
  router.get('/api/companies', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok(await companiesForUser(db, ctx.user.id));
  });

  router.post('/api/companies', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    const b = ctx.body;
    for (const k of ['legal_name', 'rfc', 'tax_regime']) if (!b[k]) throw new HttpError(422, `Falta ${k}`);
    if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(String(b.rfc).toUpperCase())) throw new HttpError(422, 'El RFC no tiene un formato válido');
    const companyId = await insert(db, 'companies', {
      legal_name: b.legal_name,
      rfc: String(b.rfc).toUpperCase(),
      tax_regime: b.tax_regime,
      fiscal_address: b.fiscal_address || null,
      zip_code: b.zip_code || null,
      currency: b.currency || 'MXN',
      account_mask: b.account_mask || '3-2-4',
      fiscal_year: Number(b.fiscal_year) || new Date().getFullYear(),
      settings: JSON.stringify({}),
      is_demo: 0,
      is_active: 1,
      created_at: nowISO(),
      updated_at: nowISO(),
    });
    await insert(db, 'company_users', { company_id: companyId, user_id: ctx.user.id, role: 'admin', created_at: nowISO() });
    const year = Number(b.fiscal_year) || new Date().getFullYear();
    for (let m = 1; m <= 12; m++) {
      await insert(db, 'periods', { company_id: companyId, year, month: m, status: 'abierto', opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO() });
    }

    // Catálogo: por omisión (y con 'sat') va el del SAT con la máscara elegida;
    // 'base' es el catálogo estándar corto y 'vacio' deja la empresa sin cuentas.
    const opcion = b.catalogo || 'sat';
    const mask = b.account_mask || (opcion === 'base' ? '4-3-3' : '3-2-4');
    let catalogo = { creadas: 0 };
    if (opcion === 'base') {
      catalogo = await planCuentas.crearCatalogoBase(db, { companyId, userId: ctx.user.id, mask, ip: ctx.ip });
    } else if (opcion === 'sat') {
      catalogo = await satCatalogo.crearCatalogoSat(db, { companyId, mask });
    }
    return ok({ companyId, mask, catalogo });
  });

  /* ------------------------- Contexto de empresa ----------------------- */
  const companyRoute = (method, path, permission, handler) => {
    router[method](`/api/c/:cid${path}`, async (ctx) => {
      if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
      const companyId = Number(ctx.params.cid);
      const role = await requireCompanyAccess(db, ctx.user, companyId, permission);
      const company = await db.get('SELECT * FROM companies WHERE id = ?', [companyId]);
      if (!company) throw new HttpError(404, 'Empresa no encontrada');
      return handler({ ...ctx, cid: companyId, company, role });
    });
  };

  companyRoute('get', '', 'consultar', async (ctx) => ok(ctx.company));

  companyRoute('put', '', 'administrar', async (ctx) => {
    const allowed = ['legal_name', 'tax_regime', 'fiscal_address', 'zip_code', 'currency', 'settings'];
    const patch = {};
    for (const k of allowed) if (ctx.body[k] !== undefined) patch[k] = ctx.body[k];
    patch.updated_at = nowISO();
    await update(db, 'companies', ctx.cid, patch);
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'company', entityId: ctx.cid, action: 'modificar', after: patch, ip: ctx.ip });
    return ok({ updated: true });
  });

  companyRoute('get', '/periods', 'consultar', async (ctx) =>
    ok(await db.all('SELECT * FROM periods WHERE company_id = ? ORDER BY year DESC, month DESC', [ctx.cid])),
  );

  companyRoute('post', '/periods/:pid/status', 'administrar', async (ctx) => {
    const status = String(ctx.body.status);
    if (!['abierto', 'cerrado', 'bloqueado'].includes(status)) throw new HttpError(422, 'Estado inválido');
    const p = await db.get('SELECT * FROM periods WHERE company_id = ? AND id = ?', [ctx.cid, ctx.params.pid]);
    if (!p) throw new HttpError(404, 'Periodo no encontrado');
    if (status !== 'abierto') {
      const draft = await db.get(
        `SELECT COUNT(*) n FROM polizas WHERE company_id = ? AND period_id = ? AND status IN ('borrador','pendiente_revision','autorizada')`,
        [ctx.cid, p.id],
      );
      if (Number(draft.n) > 0 && !ctx.body.force) throw new HttpError(409, `Hay ${draft.n} pólizas sin contabilizar en el periodo. Contabilícelas o confirme con force=true.`);
    }
    await update(db, 'periods', p.id, {
      status,
      closed_at: status === 'abierto' ? null : nowISO(),
      closed_by: status === 'abierto' ? null : ctx.user.id,
      notes: ctx.body.notes || p.notes,
      updated_at: nowISO(),
    });
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'period', entityId: p.id, action: `estado:${status}`, before: p, ip: ctx.ip });
    return ok({ status });
  });

  companyRoute('get', '/users', 'administrar', async (ctx) =>
    ok(
      await db.all(
        `SELECT u.id, u.email, u.name, cu.role, u.is_active FROM company_users cu JOIN users u ON u.id = cu.user_id
          WHERE cu.company_id = ? ORDER BY u.name`,
        [ctx.cid],
      ),
    ),
  );

  companyRoute('post', '/users', 'administrar', async (ctx) => {
    const { email, role, password, name } = ctx.body;
    if (!ROLES.includes(role)) throw new HttpError(422, 'Rol inválido');
    if (password && String(password).length < 10) throw new HttpError(422, 'La contraseña temporal debe tener al menos 10 caracteres');
    let user = await db.get('SELECT * FROM users WHERE email = ?', [String(email).toLowerCase()]);
    let invitacion = null;
    if (!user) {
      // Sin contraseña fija: si el administrador no escribe una temporal, el
      // usuario recibe una invitación con token y él mismo define su clave.
      if (!password) {
        const inv = await plataforma.createInvitation(db, {
          email, name: name || email, companyId: ctx.cid, role, createdBy: ctx.user.id,
        });
        return ok({ userId: null, invitation: { token: inv.token, expiresAt: inv.expiresAt, email: String(email).toLowerCase() } });
      }
      const { createUser } = await import('./core/security.js');
      const id = await createUser(db, { email, name: name || email, password });
      // Contraseña temporal: el usuario debe cambiarla al entrar.
      await db.run('UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?', [nowISO(), id]);
      user = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    }
    const exists = await db.get('SELECT 1 AS x FROM company_users WHERE company_id = ? AND user_id = ?', [ctx.cid, user.id]);
    if (exists) throw new HttpError(409, 'El usuario ya tiene acceso a esta empresa');
    await insert(db, 'company_users', { company_id: ctx.cid, user_id: user.id, role, created_at: nowISO() });
    return ok({ userId: user.id });
  });

  /* --------------------------- Catálogo -------------------------------- */
  companyRoute('get', '/third-parties', 'consultar', async (ctx) =>
    ok(await db.all('SELECT * FROM third_parties WHERE company_id = ? ORDER BY name', [ctx.cid])),
  );

  // El tipo de retención lo define el usuario; manda sobre la clave del CFDI.
  companyRoute('put', '/third-parties/:id', 'editar', async (ctx) => {
    const TIPOS = ['sueldos', 'servicios', 'arrendamiento', 'otro'];
    const tipo = String(ctx.body.isr_retention_type || '').toLowerCase();
    if (tipo && !TIPOS.includes(tipo)) throw new HttpError(422, `Tipo de retención inválido. Use: ${TIPOS.join(', ')}`);
    const fila = await db.get('SELECT * FROM third_parties WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!fila) throw new HttpError(404, 'Tercero no encontrado');
    await update(db, 'third_parties', fila.id, {
      isr_retention_type: tipo || null,
      isr_retention_origin: tipo ? 'manual' : null,
      updated_at: new Date().toISOString(),
    });
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'third_parties', entityId: fila.id, action: 'editar', before: fila, after: { isr_retention_type: tipo }, ip: ctx.ip });
    return ok({ id: fila.id, isr_retention_type: tipo || null });
  });

  companyRoute('get', '/cost-centers', 'consultar', async (ctx) =>
    ok(await db.all('SELECT * FROM cost_centers WHERE company_id = ? ORDER BY code', [ctx.cid])),
  );

  companyRoute('post', '/cost-centers', 'crear', async (ctx) => {
    const b = ctx.body;
    if (!b.code || !b.name) throw new HttpError(422, 'Código y nombre son obligatorios');
    const id = await insert(db, 'cost_centers', {
      company_id: ctx.cid, code: b.code, name: b.name, kind: b.kind || 'centro',
      responsible: b.responsible || null, is_active: 1, created_at: nowISO(), updated_at: nowISO(),
    });
    return ok({ id });
  });

  companyRoute('get', '/accounts', 'consultar', async (ctx) => {
    const cuentas = await catalogo.listAccounts(db, ctx.cid, { includeInactive: ctx.query.includeInactive === '1' });
    if (String(ctx.query.uso || '') !== '1') return ok(cuentas);
    // «Ocultar cuentas sin uso»: con movimientos, con saldo o marcadas favoritas.
    const usadas = new Set(
      (await db.all(
        'SELECT DISTINCT account_id FROM poliza_lines WHERE company_id = ? AND account_id IS NOT NULL',
        [ctx.cid],
      )).map((r) => Number(r.account_id)),
    );
    // Se conservan las usadas, sus favoritas y los padres necesarios para
    // que el árbol no quede huérfano.
    const porId = new Map(cuentas.map((c) => [Number(c.id), c]));
    const visibles = new Set();
    const subir = (c) => {
      let actual = c;
      for (let i = 0; actual && i < 10; i += 1) {
        visibles.add(Number(actual.id));
        actual = actual.parent_id ? porId.get(Number(actual.parent_id)) : null;
      }
    };
    for (const c of cuentas) if (c.is_favorite || usadas.has(Number(c.id))) subir(c);
    return ok(cuentas.filter((c) => visibles.has(Number(c.id))));
  });

  companyRoute('post', '/accounts', 'crear', async (ctx) => {
    const b = ctx.body;
    return ok({ id: await catalogo.createAccount(db, { companyId: ctx.cid, userId: ctx.user.id, code: b.code, name: b.name, parentId: b.parent_id, nature: b.nature, type: b.type, satCode: b.sat_code, isPostable: b.is_postable, ip: ctx.ip }) });
  });

  companyRoute('put', '/accounts/:id', 'editar', async (ctx) => {
    await catalogo.updateAccount(db, { companyId: ctx.cid, userId: ctx.user.id, accountId: Number(ctx.params.id), patch: ctx.body, ip: ctx.ip });
    return ok({ updated: true });
  });

  companyRoute('get', '/accounts/duplicates', 'consultar', async (ctx) => ok(await catalogo.findDuplicateAccounts(db, ctx.cid)));

  companyRoute('post', '/accounts/import', 'crear', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte un archivo CSV o XLSX');
    let rows;
    if (/\.xlsx$/i.test(f.filename)) {
      const { readXlsx } = await import('./export/xlsx.js');
      rows = readXlsx(f.data).sheets[0]?.rows || [];
    } else rows = f.data.toString('utf8');
    return ok(await catalogo.importAccounts(db, { companyId: ctx.cid, userId: ctx.user.id, rows, ip: ctx.ip }));
  });

  companyRoute('get', '/accounts/export', 'exportar', async (ctx) => {
    const rows = await catalogo.listAccounts(db, ctx.cid, { includeInactive: true });
    if (ctx.query.format === 'xlsx') {
      const buffer = writeXlsx({
        sheets: [
          {
            name: 'Catálogo',
            freezeHeader: true,
            autoFilter: true,
            columns: [
              { header: 'Código', width: 14 },
              { header: 'Descripción', width: 42 },
              { header: 'Superior', width: 12 },
              { header: 'Naturaleza', width: 12 },
              { header: 'Tipo', width: 14 },
              { header: 'Agrupador SAT', width: 16 },
              { header: 'Acepta mov.', width: 12 },
              { header: 'Activa', width: 10 },
            ],
            rows: rows.map((a) => [a.code, a.name, a.parent_code || '', a.nature, a.type, a.sat_code || '', a.is_postable ? 'SÍ' : 'NO', a.is_active ? 'SÍ' : 'NO']),
          },
        ],
      });
      return file(buffer, 'catalogo_cuentas.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
    return file(Buffer.from(`\uFEFF${catalogo.accountsToCsv(rows)}`, 'utf8'), 'catalogo_cuentas.csv', 'text/csv; charset=utf-8');
  });

  companyRoute('get', '/account-map', 'consultar', async (ctx) => {
    const company = await db.get('SELECT settings FROM companies WHERE id = ?', [ctx.cid]);
    let settings = {};
    try { settings = company?.settings ? JSON.parse(company.settings) : {}; } catch { settings = {}; }
    const map = settings.accountMap || {};
    const claves = Object.keys(catalogo.CLAVES_MOTOR);
    const detalle = [];
    for (const clave of claves) {
      const id = map[clave];
      const cuenta = id ? await db.get('SELECT id, code, name, is_postable FROM accounts WHERE company_id = ? AND id = ?', [ctx.cid, id]) : null;
      detalle.push({ clave, label: catalogo.CLAVES_MOTOR[clave] || clave, account_id: cuenta?.id || null, code: cuenta?.code || null, name: cuenta?.name || null, falta: !cuenta });
    }
    return ok({ map, detalle, faltantes: detalle.filter((d) => d.falta).map((d) => d.clave) });
  });

  companyRoute('patch', '/account-map', 'administrar', async (ctx) => ok(await catalogo.setAccountMap(db, { companyId: ctx.cid, userId: ctx.user.id, map: ctx.body, ip: ctx.ip })));

  companyRoute('put', '/account-mask', 'administrar', async (ctx) =>
    ok(await planCuentas.cambiarMascara(db, { companyId: ctx.cid, mask: ctx.body.mask, userId: ctx.user.id, ip: ctx.ip })),
  );

  companyRoute('post', '/catalogo-base', 'crear', async (ctx) => {
    const mask = ctx.body.mask || ctx.company.account_mask;
    // Por omisión, la estructura del Anexo 24; «base» y «vacio» siguen disponibles.
    const base = ctx.body.base || 'sat';
    if (base === 'sat') {
      const r = await satCatalogo.crearCatalogoSat(db, { companyId: ctx.cid, userId: ctx.user.id, mask });
      await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'accounts', action: 'catalogo_sat', after: r, ip: ctx.ip });
      return ok(r);
    }
    return ok(await planCuentas.crearCatalogoBase(db, {
      companyId: ctx.cid, userId: ctx.user.id, mask, base, ip: ctx.ip,
    }));
  });

  companyRoute('put', '/accounts/:id/favorite', 'capturar', async (ctx) => ok(await satCatalogo.marcarFavorita(db, {
    companyId: ctx.cid, accountId: ctx.params.id, favorite: Boolean(ctx.body.favorite),
  })));

  companyRoute('get', '/account-code-preview', 'consultar', async (ctx) => {
    const padre = await db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [ctx.cid, String(ctx.query.padre || '')]);
    if (!padre) throw new HttpError(404, 'La cuenta padre no existe');
    const { largos } = planCuentas.validarMascara(ctx.company.account_mask);
    const largo = largos[padre.level] || largos[largos.length - 1];
    const hijos = await db.all('SELECT code FROM accounts WHERE company_id = ? AND parent_id = ? ORDER BY code DESC LIMIT 1', [ctx.cid, padre.id]);
    const sufijo = hijos.length ? String(Number(hijos[0].code.slice(padre.code.length)) + 1) : '1';
    const code = `${padre.code}${sufijo.padStart(Math.max(1, largo - padre.code.length), '0')}`;
    return ok({
      code,
      visible: satCatalogo.codigoVisible(code, ctx.company.account_mask),
      nature: padre.nature,
      type: padre.type,
      sat_code: padre.sat_code,
      parent_id: padre.id,
    });
  });

  router.post('/api/sat-groups/import', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    requireSuperadmin(ctx.user);
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte el catálogo en CSV o XLSX');
    let rows;
    if (/\.xlsx$/i.test(f.filename)) {
      const { readXlsx } = await import('./export/xlsx.js');
      rows = readXlsx(f.data).sheets[0]?.rows || [];
    } else {
      const { parseDelimited, detectDelimiter } = await import('./domain/bancos.js');
      const texto = f.data.toString('utf8').replace(/^\uFEFF/, '');
      rows = parseDelimited(texto, detectDelimiter(texto));
    }
    if (!rows.length) throw new HttpError(422, 'El archivo no tiene filas');
    const header = rows[0].map((h) => String(h).toLowerCase().trim());
    const col = {
      code: header.findIndex((h) => /c[oó]digo|clave/.test(h) && !/padre|agrupador/.test(h)),
      name: header.findIndex((h) => /descripci[oó]n|nombre/.test(h)),
      level: header.findIndex((h) => /nivel/.test(h)),
      parent: header.findIndex((h) => /padre|superior/.test(h)),
    };
    if (col.code === -1 || col.name === -1) throw new HttpError(422, 'Se requieren las columnas "código" y "descripción"');
    const normalizadas = rows.slice(1)
      .filter((r) => String(r[col.code] ?? '').trim())
      .map((r) => ({
        code: String(r[col.code]).trim(),
        name: String(r[col.name] ?? '').trim(),
        level: col.level >= 0 ? Number(r[col.level]) || undefined : undefined,
        parent_code: col.parent >= 0 ? String(r[col.parent] ?? '').trim() || null : null,
      }));
    const r = await catalogo.importSatGroups(db, normalizadas);
    await audit(db, { companyId: null, userId: ctx.user.id, entity: 'sat_account_groups', entityId: null, action: 'importar', after: r });
    return ok(r);
  });

  router.get('/api/sat-groups', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sesión no válida');
    return ok(await db.all('SELECT * FROM sat_account_groups ORDER BY code'));
  });

  /* ------------------------------ CFDI --------------------------------- */
  companyRoute('get', '/cfdi', 'consultar', async (ctx) =>
    ok(await cfdi.listCfdi(db, ctx.cid, { ...ctx.query, limit: ctx.query.limit, offset: ctx.query.offset })),
  );

  companyRoute('get', '/cfdi-counters', 'consultar', async (ctx) =>
    ok(await cfdi.contadoresCfdi(db, ctx.cid, ctx.company.rfc)),
  );

  // Referencia, notas y etiquetas: editables y auditadas.
  companyRoute('put', '/cfdi/:id/meta', 'capturar', async (ctx) => {
    const fila = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!fila) throw new HttpError(404, 'El CFDI no existe');
    const antes = { referencia: fila.referencia, notas: fila.notas, tags: fila.tags };
    const despues = {
      referencia: ctx.body.referencia !== undefined ? String(ctx.body.referencia).slice(0, 120) : fila.referencia,
      notas: ctx.body.notas !== undefined ? String(ctx.body.notas).slice(0, 2000) : fila.notas,
      tags: ctx.body.tags !== undefined ? String(ctx.body.tags).slice(0, 200) : fila.tags,
    };
    await update(db, 'cfdi', fila.id, { ...despues, updated_at: new Date().toISOString() });
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'cfdi', entityId: fila.id, action: 'editar_meta', before: antes, after: despues, ip: ctx.ip });
    return ok(despues);
  });

  companyRoute('post', '/cfdi/upload', 'crear', async (ctx) => {
    const results = { nuevos: 0, duplicados: 0, errores: [], pdfs: 0 };
    // Archivos subidos antes con URL firmada: se leen del almacén.
    const claves = ctx.body.keys ? (Array.isArray(ctx.body.keys) ? ctx.body.keys : JSON.parse(ctx.body.keys)) : [];
    const archivos = [...ctx.files];
    if (claves.length) {
      const { s3Get } = await import('./core/s3.js');
      for (const key of claves) {
        if (!String(key).startsWith(`${ctx.cid}/`)) throw new HttpError(403, 'La ruta no pertenece a la empresa');
        archivos.push({ filename: String(key).split('/').pop(), data: await s3Get(key) });
      }
    }
    for (const f of archivos) {
      if (/\.zip$/i.test(f.filename)) {
        const r = await cfdi.ingestZip(db, { companyId: ctx.cid, company: ctx.company, userId: ctx.user.id, buffer: f.data, filename: f.filename, source: 'zip' });
        results.nuevos += r.nuevos;
        results.duplicados += r.duplicados;
        results.errores.push(...r.detalles);
      } else if (/\.xml$/i.test(f.filename)) {
        const r = await cfdi.ingestXml(db, { companyId: ctx.cid, company: ctx.company, userId: ctx.user.id, buffer: f.data, filename: f.filename, source: 'manual' });
        if (r.status === 'nuevo') results.nuevos += 1;
        else if (r.status === 'duplicado') results.duplicados += 1;
        else results.errores.push(r.message);
      } else if (/\.pdf$/i.test(f.filename)) {
        await cfdi.ingestPdf(db, { companyId: ctx.cid, userId: ctx.user.id, buffer: f.data, filename: f.filename });
        results.pdfs += 1;
      }
    }
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'cfdi', entityId: null, action: 'cargar', after: results, ip: ctx.ip });
    return ok(results);
  });

  companyRoute('get', '/cfdi/:id', 'consultar', async (ctx) => {
    const d = await cfdi.cfdiDetail(db, ctx.cid, Number(ctx.params.id));
    if (!d) throw new HttpError(404, 'CFDI no encontrado');
    return ok(d);
  });

  // Eliminar CFDI: sólo administrador y contador; nunca si está en una póliza.
  companyRoute('del', '/cfdi/:id', 'eliminar', async (ctx) => ok(await eliminar.deleteCfdi(db, {
    companyId: ctx.cid, cfdiId: ctx.params.id, userId: ctx.user.id, ip: ctx.ip,
  })));

  companyRoute('post', '/cfdi/delete', 'eliminar', async (ctx) => {
    const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids : [];
    if (!ids.length) throw new HttpError(422, 'Seleccione al menos un CFDI');
    return ok(await eliminar.deleteCfdiBulk(db, { companyId: ctx.cid, ids, userId: ctx.user.id, ip: ctx.ip }));
  });

  companyRoute('post', '/polizas/import', 'contabilizar', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte el TXT de pólizas de CONTPAQi');
    return ok(await importar.importContpaqi(db, {
      companyId: ctx.cid, userId: ctx.user.id, buffer: f.data, filename: f.filename, ip: ctx.ip,
    }));
  });

  // Migración desde CONTPAQi: catálogo, saldos iniciales, pólizas y comparación.
  companyRoute('post', '/migracion/catalogo', 'crear', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte el catálogo exportado de CONTPAQi');
    return ok(await migracion.importarCatalogo(db, { companyId: ctx.cid, userId: ctx.user.id, buffer: f.data, nombre: f.filename }));
  });

  companyRoute('post', '/migracion/balanza', 'contabilizar', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte la balanza de comprobación');
    return ok(await migracion.importarBalanza(db, {
      companyId: ctx.cid, userId: ctx.user.id, buffer: f.data, nombre: f.filename,
      fecha: ctx.body.fecha || null, concepto: ctx.body.concepto || null,
    }));
  });

  companyRoute('post', '/migracion/comparar', 'consultar', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte la balanza de CONTPAQi para comparar');
    return ok(await migracion.compararBalanza(db, {
      companyId: ctx.cid, buffer: f.data, nombre: f.filename, to: ctx.body.to || null,
    }));
  });

  // Cierre del ejercicio: vista previa, cierre, reapertura y estado.
  companyRoute('get', '/cierre/:year', 'consultar', async (ctx) => ok(await cierre.estadoCierre(db, {
    companyId: ctx.cid, year: ctx.params.year,
  })));

  companyRoute('get', '/cierre/:year/preview', 'consultar', async (ctx) => ok(await cierre.vistaPreviaCierre(db, {
    companyId: ctx.cid, year: ctx.params.year,
  })));

  companyRoute('get', '/cierre/:year/validar', 'consultar', async (ctx) => ok(await cierre.validarCierre(db, {
    companyId: ctx.cid, year: ctx.params.year,
  })));

  companyRoute('post', '/cierre/:year', 'administrar', async (ctx) => ok(await cierre.cerrarEjercicio(db, {
    companyId: ctx.cid, userId: ctx.user.id, year: ctx.params.year, motivo: ctx.body.motivo || null, ip: ctx.ip,
  })));

  companyRoute('post', '/cierre/:year/reabrir', 'administrar', async (ctx) => {
    // El rol viene de company_users, no de la tabla companies (ahí no existe).
    if (ctx.role !== 'admin') throw new HttpError(403, 'Sólo el administrador puede reabrir el ejercicio');
    return ok(await cierre.reabrirEjercicio(db, {
      companyId: ctx.cid, userId: ctx.user.id, year: ctx.params.year, motivo: ctx.body.motivo, ip: ctx.ip,
    }));
  });

  // Asesoría fiscal: citas verificadas contra la base cargada.
  companyRoute('post', '/ia/fiscal', 'consultar', async (ctx) => {
    const pregunta = String(ctx.body.pregunta || '').trim();
    if (pregunta.length < 5) throw new HttpError(422, 'Escriba la pregunta');
    const r = await fiscalIA.responderFiscal(db, { pregunta, companyId: ctx.cid });
    await insert(db, 'ai_conversations', {
      company_id: ctx.cid, user_id: ctx.user.id, title: pregunta.slice(0, 120), mode: 'fiscal',
      question: pregunta, answer: r.respuesta, citations: JSON.stringify(r.citas.map((c) => c.clave)),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    return ok(r);
  });

  companyRoute('get', '/ia/kb', 'consultar', async (ctx) => ok(await db.all(
    'SELECT clave, titulo, fuente, publicado FROM ai_kb_docs WHERE company_id IS NULL OR company_id = ? ORDER BY clave',
    [ctx.cid],
  )));

  // Carga de leyes: sólo superadministrador. Se divide por artículo y
  // reemplaza la versión anterior de la misma ley.
  companyRoute('post', '/ia/kb', 'administrar', async (ctx) => {
    if (!ctx.user.is_superadmin) throw new HttpError(403, 'Sólo el superadministrador carga textos de ley');
    const { dividirLey } = await import('./domain/ia/leyes.js');
    const ley = String(ctx.body.ley || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!ley) throw new HttpError(422, 'Indique la ley (CFF, LISR, LIVA…)');
    let texto = String(ctx.body.texto || '');
    const archivo = ctx.files?.[0];
    if (archivo) {
      if (/\.docx$/i.test(archivo.filename)) {
        const { readZip } = await import('./export/xlsx.js');
        const xml = readZip(archivo.data).get('word/document.xml')?.toString('utf8') || '';
        texto = xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      } else {
        texto = archivo.data.toString('utf8');
      }
    }
    if (texto.trim().length < 50) throw new HttpError(422, 'El texto es demasiado corto');
    const partes = dividirLey(texto, ley);
    if (!partes.length) throw new HttpError(422, 'No se encontró ningún artículo con el formato «Artículo N.-»');

    // Reemplazo de versión: se borra la anterior de esa ley y se recargan sus
    // artículos, sin duplicar claves.
    await db.run("DELETE FROM ai_kb_docs WHERE company_id IS NULL AND clave LIKE ?", [`${ley}-%`]);
    let n = 0;
    for (const parte of partes.slice(0, 5000)) {
      await insert(db, 'ai_kb_docs', {
        company_id: null,
        clave: parte.clave,
        titulo: parte.titulo,
        fuente: ctx.body.fuente || 'DOF',
        publicado: ctx.body.publicado || '',
        url: ctx.body.url || '',
        texto: parte.texto,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      n += 1;
    }
    return ok({ ley, articulos: n });
  });

  // Punto 7 · saldos por tercero y antigüedad (0-30, 31-60, 61-90, +90).
  companyRoute('get', '/saldos/antiguedad', 'consultar', async (ctx) =>
    ok(await antiguedad.saldosPorTercero(db, ctx.cid, { al: ctx.query.al || null })),
  );
  companyRoute('get', '/saldos/tercero', 'consultar', async (ctx) =>
    ok(await antiguedad.estadoDeCuenta(db, ctx.cid, { rfc: ctx.query.rfc || '', al: ctx.query.al || null })),
  );

  // Bloque 3 · Cumplimiento: bóveda de accesos y listas EFOS/EDOS.
  // ------------------- Bloque 6 · IA contable por instrucciones -------------------
  companyRoute('get', '/ai/consentimiento', 'consultar', async (ctx) => {
    const row = await iaInstrucciones.consentimiento(db, ctx.cid);
    return ok(row ? { ...row, aceptado: true } : { aceptado: false });
  });
  companyRoute('post', '/ai/consentimiento', 'administrar', async (ctx) => ok(await iaInstrucciones.otorgarConsentimiento(db, { companyId: ctx.cid, userId: ctx.user.id })));
  companyRoute('post', '/ai/consentimiento/revocar', 'administrar', async (ctx) => ok(await iaInstrucciones.revocarConsentimiento(db, ctx.cid)));
  companyRoute('get', '/ai/instrucciones', 'consultar', async (ctx) => ok(await iaInstrucciones.listar(db, ctx.cid)));
  companyRoute('post', '/ai/instrucciones', 'crear', async (ctx) => {
    try { return ok(await iaInstrucciones.proponer(db, { companyId: ctx.cid, userId: ctx.user.id, texto: ctx.body.texto, ip: ctx.ip })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/ai/instrucciones/:id/aceptar', 'contabilizar', async (ctx) =>
    ok(await iaInstrucciones.aceptar(db, { companyId: ctx.cid, id: ctx.params.id })));
  companyRoute('post', '/ai/instrucciones/:id/responder', 'crear', async (ctx) => {
    try { return ok(await iaInstrucciones.responder(db, { companyId: ctx.cid, userId: ctx.user.id, id: ctx.params.id, cuenta: ctx.body.cuenta, ip: ctx.ip })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/ai/instrucciones/:id/descartar', 'contabilizar', async (ctx) =>
    ok(await iaInstrucciones.descartar(db, { companyId: ctx.cid, id: ctx.params.id })));

  // --------------------------- Bloque 5 · PLD ---------------------------
  companyRoute('get', '/pld', 'consultar', async (ctx) => {
    const periodo = ctx.query.periodo || new Date().toISOString().slice(0, 7);
    return ok({ config: await pld.config(db, ctx.cid), umbrales: await pld.listarUmbrales(db), acumulado: await pld.acumulado(db, ctx.cid, periodo),
      calendario: await pld.calendario(db, ctx.cid, periodo), expedientes: await pld.listarExpedientes(db, ctx.cid), periodo });
  });
  companyRoute('post', '/pld/umbrales', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    try { return ok(await pld.guardarUmbral(db, ctx.body)); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/pld/config', 'editar', async (ctx) => {
    try { return ok(await pld.configurar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/pld/detectar', 'crear', async (ctx) => {
    try { return ok(await pld.detectarDesdeCfdi(db, { companyId: ctx.cid, periodo: ctx.body.periodo })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/pld/operaciones', 'crear', async (ctx) => {
    try { return ok(await pld.operacionManual(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/pld/aviso/:periodo', 'exportar', async (ctx) => {
    try {
      const a = await pld.archivoAviso(db, ctx.cid, ctx.params.periodo);
      if (ctx.query.formato === 'xml') return file(Buffer.from(a.xml, 'utf8'), `aviso_pld_${a.periodo}.xml`, 'application/xml');
      return file(Buffer.from(a.csv, 'utf8'), `aviso_pld_${a.periodo}.csv`, 'text/csv');
    } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/pld/ceros/:periodo', 'exportar', async (ctx) => {
    try { return file(await pld.informeCeros(db, ctx.cid, ctx.params.periodo), `informe_en_ceros_${ctx.params.periodo}.pdf`, 'application/pdf'); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/pld/avisos/presentar', 'editar', async (ctx) => {
    try { return ok(await pld.presentarAviso(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/pld/expedientes', 'crear', async (ctx) => {
    try { return ok(await pld.guardarExpediente(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });

  // ------------------------- Bloque 4 · Fiscal --------------------------
  companyRoute('get', '/alertas', 'consultar', async (ctx) => ok(await alertas.alertasEmpresa(db, ctx.cid)));
  // Índices oficiales (UMA e INPC): los carga el superadministrador con fuente y fecha.
  companyRoute('get', '/indices', 'consultar', async (ctx) => ok(await db.all('SELECT id, clave, fecha, valor, fuente FROM indices_economicos ORDER BY clave, fecha DESC')));
  companyRoute('post', '/indices', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    try {
      const { clave, fecha, valor, fuente } = ctx.body;
      if (!clave || !fecha || !(Number(valor) > 0)) throw new Error('Clave, fecha y valor son obligatorios');
      const id = await insert(db, 'indices_economicos', { clave: String(clave).toUpperCase(), fecha: String(fecha), valor: Number(valor), fuente: fuente || null });
      return ok({ id });
    } catch (e) { throw new HttpError(422, e.message); }
  });


  companyRoute('get', '/fiscal/activos', 'consultar', async (ctx) => ok({ activos: await depreciacion.listarActivos(db, ctx.cid), tasas: await depreciacion.listarTasas(db) }));
  companyRoute('post', '/fiscal/activos', 'crear', async (ctx) => {
    try { return ok(await depreciacion.altaActivo(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/depreciar', 'contabilizar', async (ctx) => {
    try { return ok(await depreciacion.depreciar(db, { companyId: ctx.cid, periodo: ctx.body.periodo, userId: ctx.user.id, generarPoliza: ctx.body.generarPoliza !== false, ip: ctx.ip })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/fiscal/activos/:id/baja', 'contabilizar', async (ctx) => {
    try { return ok(await depreciacion.bajaActivo(db, { companyId: ctx.cid, activoId: ctx.params.id, ...ctx.body, userId: ctx.user.id, ip: ctx.ip })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/fiscal/activos/:id/recuperacion', 'contabilizar', async (ctx) => {
    try { return ok(await depreciacion.recuperarSeguro(db, { companyId: ctx.cid, activoId: ctx.params.id, ...ctx.body, userId: ctx.user.id, ip: ctx.ip })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('get', '/fiscal/moneda', 'consultar', async (ctx) => ok(await moneda.listarCuentas(db, ctx.cid)));
  companyRoute('post', '/fiscal/moneda/cuentas', 'crear', async (ctx) => {
    try { return ok(await moneda.altaCuenta(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/moneda/revaluar', 'contabilizar', async (ctx) => {
    try { return ok(await moneda.revaluar(db, { companyId: ctx.cid, ...ctx.body, userId: ctx.user.id, ip: ctx.ip })); } catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('get', '/fiscal/pagos', 'consultar', async (ctx) => ok(await pagos.listar(db, ctx.cid, ctx.query.ejercicio)));
  companyRoute('post', '/fiscal/pagos', 'crear', async (ctx) => {
    try { return ok(await pagos.registrar(db, { companyId: ctx.cid, userId: ctx.user.id, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/perdidas', 'consultar', async (ctx) => ok(await perdidas.listar(db, ctx.cid)));
  companyRoute('post', '/fiscal/perdidas', 'crear', async (ctx) => {
    try { return ok(await perdidas.registrar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/perdidas/aplicar', 'contabilizar', async (ctx) => {
    try { return ok(await perdidas.aplicar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/saldos', 'consultar', async (ctx) => ok(await saldosFavor.listar(db, ctx.cid)));
  companyRoute('post', '/fiscal/saldos', 'crear', async (ctx) => {
    try { return ok(await saldosFavor.registrar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/saldos/:id/aplicar', 'contabilizar', async (ctx) => {
    try { return ok(await saldosFavor.aplicar(db, { companyId: ctx.cid, saldoId: ctx.params.id, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/saldos/:id/actualizar', 'contabilizar', async (ctx) => {
    try { return ok(await saldosFavor.actualizar(db, { companyId: ctx.cid, saldoId: ctx.params.id, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/saldos/:id/constancia', 'exportar', async (ctx) => {
    try { return file(await saldosFavor.constanciaSaldo(db, ctx.cid, ctx.params.id), `saldo_favor_${ctx.params.id}.pdf`, 'application/pdf'); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/cufin', 'consultar', async (ctx) => ok(await cufin.listar(db, ctx.cid)));
  companyRoute('post', '/fiscal/cufin', 'crear', async (ctx) => {
    try { return ok(await cufin.guardarCufin(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/cuca', 'crear', async (ctx) => {
    try { return ok(await cufin.guardarCuca(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/isn', 'consultar', async (ctx) => ok(await isn.listarTarifas(db)));
  companyRoute('post', '/fiscal/isn/tarifas', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    try { return ok(await isn.guardarTarifa(db, ctx.body)); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fiscal/isn/calcular', 'consultar', async (ctx) => {
    try { return ok(await isn.calcular(db, ctx.body)); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/fiscal/ema', 'consultar', async (ctx) => ok(await ema.cruzar(db, { companyId: ctx.cid, periodo: ctx.query.periodo || new Date().toISOString().slice(0, 7), provisionado: ctx.query.provisionado })));
  companyRoute('post', '/fiscal/ema', 'crear', async (ctx) => {
    try { return ok(await ema.importar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });

  // ---------------- Descarga masiva con e.firma (punto 10) ----------------
  companyRoute('get', '/sat/efirma', 'consultar', async (ctx) => ok(await efirma.estado(db, ctx.cid)));
  companyRoute('post', '/sat/efirma', 'administrar', async (ctx) => {
    // Se suben en orden: primero el certificado .cer y luego la llave .key.
    const cer = ctx.files[0]; const key = ctx.files[1];
    if (!cer || !key) throw new HttpError(422, 'Cargue el certificado .cer y la llave .key');
    try { return ok(await efirma.guardar(db, { companyId: ctx.cid, userId: ctx.user.id, cer: cer.data, key: key.data, password: ctx.body.password })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/sat/efirma/xml', 'exportar', async (ctx) => {
    try {
      const r = await descarga.guardarSolicitudXml(db, { companyId: ctx.cid, userId: ctx.user.id, kind: ctx.body.kind || 'recibidos', filters: ctx.body.filters || {}, company: ctx.company });
      return ok({ jobId: r.jobId, xml: r.xml });
    } catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/sat/efirma/solicitud', 'exportar', async (ctx) => {
    try {
      return ok(await descarga.enviarSolicitud(db, { companyId: ctx.cid, userId: ctx.user.id, kind: ctx.body.kind || 'recibidos', filters: ctx.body.filters || {}, company: ctx.company }));
    } catch (e) { throw new HttpError(e.status || 422, e.message); }
  });

  // Acciones del visor: PDF del CFDI, cruce EFOS y expediente.
  companyRoute('get', '/cfdi-pdf/:id', 'consultar', async (ctx) => {
    const d = await cfdi.cfdiDetail(db, ctx.cid, Number(ctx.params.id));
    if (!d) throw new HttpError(404, 'CFDI no encontrado');
    const rows = d.items.map((it) => [it.descripcion || 'Concepto', String(it.cantidad ?? ''), it.unidad || '', (Number(it.valor_unitario || 0) / 100).toFixed(2), (Number(it.importe || 0) / 100).toFixed(2)]);
    const buffer = renderPdf({
      title: 'Representación impresa de CFDI',
      subtitle: `${d.type === 'I' ? 'Ingreso' : d.type === 'E' ? 'Egreso' : d.type === 'P' ? 'Pago' : d.type === 'N' ? 'Nómina' : 'Traslado'} · ${d.serie || ''}${d.folio || ''} · ${d.metodo_pago || ''}`,
      company: ctx.company.legal_name, rfc: ctx.company.rfc, period: String(d.fecha || '').slice(0, 10),
      columns: [{ header: 'Concepto', key: 'c' }, { header: 'Cant.', key: 'q', align: 'right' }, { header: 'Unidad', key: 'u' },
        { header: 'P. unitario', key: 'p', align: 'right' }, { header: 'Importe', key: 'i', align: 'right' }],
      rows,
      totals: ['Total', '', '', '', (Number(d.total || 0) / 100).toFixed(2)],
      summary: [`UUID: ${d.uuid}`, `Emisor: ${d.nombre_emisor} (${d.rfc_emisor})`, `Receptor: ${d.nombre_receptor} (${d.rfc_receptor})`,
        `Subtotal ${(Number(d.subtotal || 0) / 100).toFixed(2)} · IVA trasladado ${(Number(d.iva_trasladado || 0) / 100).toFixed(2)} · Retenido ${((Number(d.iva_retenido || 0) + Number(d.isr_retenido || 0)) / 100).toFixed(2)}`,
        `Estado ante el SAT: ${d.estado_sat || 'vigente'}`],
      footerNote: 'Representación impresa generada por la plataforma. No sustituye al CFDI ni a su acuse.',
      generatedAt: new Date(),
    });
    return file(buffer, `cfdi-${d.uuid}.pdf`, 'application/pdf');
  });
  companyRoute('get', '/cfdi-efos', 'consultar', async (ctx) => ok(await efos.cruzar(db, ctx.cid)));
  companyRoute('get', '/cfdi-efos.xlsx', 'exportar', async (ctx) => file(await exportes.exportarEfos(db, ctx.cid), 'cfdi_efos_69_69b.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
  companyRoute('get', '/cfdi-validar/:id', 'consultar', async (ctx) => ok(await validacion.validarCfdi(db, ctx.cid, Number(ctx.params.id))));
  companyRoute('post', '/buzon/:id/atender', 'editar', async (ctx) => {
    const f = ctx.files && ctx.files[0];
    let fileId = null;
    if (f) fileId = await saveFile(db, { companyId: ctx.cid, kind: 'pdf', name: f.filename, mime: f.contentType || 'application/pdf', data: f.data, userId: ctx.user.id });
    try { return ok(await buzon.atender(db, { companyId: ctx.cid, id: ctx.params.id, userId: ctx.user.id, acuse: ctx.body.acuse, nota: ctx.body.nota, fileId })); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/buzon/:id/evidencia', 'consultar', async (ctx) => {
    const row = await db.get('SELECT evidencia_file_id FROM buzon_notificaciones WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!row || !row.evidencia_file_id) throw new HttpError(404, 'La notificación no tiene evidencia adjunta');
    const { record, data } = await readFile(db, row.evidencia_file_id);
    return file(data, record.name, record.mime || 'application/pdf');
  });
  companyRoute('post', '/boveda/:id/duplicar', 'crear', async (ctx) => ok(await boveda.duplicar(db, { companyId: ctx.cid, itemId: ctx.params.id, userId: ctx.user.id })));
  companyRoute('post', '/boveda/:id/revocar', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    try { return ok(await boveda.revocarItem(db, { companyId: ctx.cid, itemId: ctx.params.id, adminId: ctx.user.id, ip: ctx.ip })); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/boveda/:id/bitacora', 'consultar', async (ctx) => ok(await boveda.listarBitacora(db, { companyId: ctx.cid, itemId: ctx.params.id })));
  companyRoute('post', '/buzon/:id/evidencia', 'editar', async (ctx) => {
    const f = ctx.files && ctx.files[0];
    if (!f) throw new HttpError(422, 'Cargue el PDF de la evidencia');
    const row = await db.get('SELECT id FROM buzon_notificaciones WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!row) throw new HttpError(404, 'Notificación no encontrada');
    const fileId = await saveFile(db, { companyId: ctx.cid, kind: 'pdf', name: f.filename, mime: f.contentType || 'application/pdf', data: f.data, userId: ctx.user.id });
    await db.run('UPDATE buzon_notificaciones SET evidencia_file_id = ?, updated_at = ? WHERE id = ? AND company_id = ?', [fileId, new Date().toISOString(), row.id, ctx.cid]);
    return ok({ id: row.id, evidencia_file_id: fileId });
  });
  companyRoute('post', '/boveda/:id/reactivar', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    try { return ok(await boveda.reactivarItem(db, { companyId: ctx.cid, itemId: ctx.params.id, adminId: ctx.user.id, ip: ctx.ip })); }
    catch (e) { throw new HttpError(422, e.message); }
  });

  // E1-c · expediente mensual: CSF y opiniones SAT/IMSS/Infonavit.
  companyRoute('get', '/expediente/:periodo', 'consultar', async (ctx) => ok(await expediente.revisarMes(db, ctx.cid, ctx.params.periodo)));
  companyRoute('get', '/expediente-doc/:id/archivo', 'consultar', async (ctx) => {
    const row = await db.get('SELECT file_id FROM expediente_docs WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!row || !row.file_id) throw new HttpError(404, 'El documento no tiene PDF adjunto');
    const { record, data } = await readFile(db, row.file_id);
    return file(data, record.name, record.mime || 'application/pdf');
  });
  companyRoute('get', '/expediente-anual/:anio', 'consultar', async (ctx) => ok(await expediente.resumenAnual(db, ctx.cid, ctx.params.anio)));
  companyRoute('get', '/expediente-pendientes/:anio', 'consultar', async (ctx) =>
    ok(await expediente.pendientesDelAnio(db, ctx.cid, ctx.params.anio, new Date().toISOString().slice(0, 10))));
  companyRoute('post', '/expediente', 'crear', async (ctx) => {
    const f = ctx.files && ctx.files[0];
    let fileId = null;
    if (f) {
      fileId = await saveFile(db, { companyId: ctx.cid, kind: 'pdf', name: f.filename, mime: f.contentType || 'application/pdf', data: f.data, userId: ctx.user.id });
    }
    try {
      return ok(await expediente.registrar(db, { companyId: ctx.cid, userId: ctx.user.id, fileId, ...ctx.body }));
    } catch (e) { throw new HttpError(422, e.message); }
  });
  // Punto 10 · enlaces SAT editables.
  companyRoute('get', '/enlaces', 'consultar', async (ctx) => ok(await enlaces.listar(db, ctx.cid)));
  companyRoute('post', '/enlaces', 'editar', async (ctx) => {
    try { return ok(await enlaces.guardar(db, ctx.cid, ctx.body)); } catch (e) { throw new HttpError(422, e.message); }
  });
  // E1-e · expediente Fonacot.
  companyRoute('get', '/fonacot', 'consultar', async (ctx) => ok(await fonacot.listar(db, ctx.cid)));
  companyRoute('post', '/fonacot/:id/estatus', 'editar', async (ctx) => {
    try { return ok(await fonacot.cambiarEstatus(db, { companyId: ctx.cid, creditoId: ctx.params.id, estatus: ctx.body.estatus })); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/fonacot', 'crear', async (ctx) => {
    try { return ok(await fonacot.registrar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });

  // E1-a · vigencia de sellos a partir del .cer.
  companyRoute('get', '/sellos', 'consultar', async (ctx) => ok(await sellos.tablero(db, ctx.cid, new Date().toISOString().slice(0, 10))));
  companyRoute('post', '/sellos', 'administrar', async (ctx) => {
    const f = ctx.files && ctx.files[0];
    const buffer = f ? f.data : Buffer.from(String(ctx.body.base64 || ''), 'base64');
    if (!buffer || !buffer.length) throw new HttpError(422, 'Adjunte el archivo .cer de la empresa');
    try {
      return ok(await sellos.registrar(db, { companyId: ctx.cid, userId: ctx.user.id, buffer, tipo: ctx.body.tipo || 'CSD', archivo: f ? f.filename : null }));
    } catch (e) { throw new HttpError(422, e.message); }
  });
  // E1-d · buzones SAT e IMSS con plazo en días hábiles.
  companyRoute('get', '/buzon', 'consultar', async (ctx) => ok(await buzon.listar(db, ctx.cid, new Date().toISOString().slice(0, 10))));
  companyRoute('post', '/buzon', 'crear', async (ctx) => {
    try { return ok(await buzon.registrar(db, { companyId: ctx.cid, ...ctx.body })); } catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('get', '/dias-inhabiles', 'consultar', async (ctx) => ok(await db.all('SELECT fecha, descripcion FROM dias_inhabiles WHERE company_id = ? ORDER BY fecha', [ctx.cid])));
  companyRoute('get', '/miembros', 'consultar', async (ctx) => ok(await clientes.listarEquipo(db, ctx.cid)));
  companyRoute('post', '/dias-inhabiles', 'administrar', async (ctx) => {
    await insert(db, 'dias_inhabiles', { company_id: ctx.cid, fecha: String(ctx.body.fecha).slice(0, 10), descripcion: ctx.body.descripcion || null });
    return ok({ fecha: ctx.body.fecha });
  });


  companyRoute('get', '/boveda', 'consultar', async (ctx) => ok(await boveda.listar(db, ctx.cid)));
  companyRoute('post', '/boveda', 'ver_accesos', async (ctx) => ok(await boveda.guardar(db, { companyId: ctx.cid, userId: ctx.user.id, ...ctx.body })));
  companyRoute('post', '/boveda/:id/revelar', 'ver_accesos', async (ctx) =>
    ok(await boveda.revelar(db, { companyId: ctx.cid, itemId: ctx.params.id, user: ctx.user, password: ctx.body.password, ip: ctx.ip })));
  companyRoute('post', '/boveda/revocar', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    return ok(await boveda.revocarUsuario(db, { companyId: ctx.cid, userId: ctx.body.userId, adminId: ctx.user.id, ip: ctx.ip }));
  });
  companyRoute('get', '/efos', 'consultar', async (ctx) => ok(await efos.cruzar(db, ctx.cid)));
  companyRoute('post', '/efos', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    return ok(await efos.cargarLista(db, { texto: ctx.body.texto, lista: ctx.body.lista || '69B', publicado: ctx.body.publicado, fuente: ctx.body.fuente || 'SAT', userId: ctx.user.id }));
  });

  // Visor de CFDI: árbol, vistas guardadas, edición en masa y ZIP de XML.
  companyRoute('get', '/cfdi-arbol', 'consultar', async (ctx) => ok(await cfdi.arbolCfdi(db, ctx.cid)));
  companyRoute('get', '/cfdi-views', 'consultar', async (ctx) =>
    ok(await db.all('SELECT id, name, rama, config, updated_at FROM cfdi_views WHERE company_id = ? AND user_id = ? ORDER BY name', [ctx.cid, ctx.user.id])));
  companyRoute('post', '/cfdi-views', 'consultar', async (ctx) => {
    const id = await insert(db, 'cfdi_views', { company_id: ctx.cid, user_id: ctx.user.id, name: String(ctx.body.name || 'Vista'),
      rama: String(ctx.body.rama || 'recibidos'), config: JSON.stringify(ctx.body.config || {}), created_at: nowISO(), updated_at: nowISO() });
    return ok({ id, name: ctx.body.name, rama: ctx.body.rama, config: ctx.body.config });
  });
  companyRoute('put', '/cfdi-views/:id', 'consultar', async (ctx) => {
    const fila = await db.get('SELECT * FROM cfdi_views WHERE company_id = ? AND user_id = ? AND id = ?', [ctx.cid, ctx.user.id, Number(ctx.params.id)]);
    if (!fila) throw new HttpError(404, 'Vista no encontrada');
    await update(db, 'cfdi_views', fila.id, { name: String(ctx.body.name || fila.name), config: JSON.stringify(ctx.body.config || {}), updated_at: nowISO() });
    return ok({ id: fila.id });
  });
  companyRoute('del', '/cfdi-views/:id', 'consultar', async (ctx) => {
    await db.run('DELETE FROM cfdi_views WHERE company_id = ? AND user_id = ? AND id = ?', [ctx.cid, ctx.user.id, Number(ctx.params.id)]);
    return ok({ borrada: true });
  });
  companyRoute('post', '/cfdi-meta', 'editar', async (ctx) => {
    const ids = (ctx.body.ids || []).map(Number).filter(Boolean);
    if (!ids.length) throw new HttpError(422, 'Seleccione al menos un CFDI');
    const campos = {};
    for (const k of ['referencia', 'notas', 'responsable', 'proceso']) if (ctx.body[k] !== undefined) campos[k] = ctx.body[k] === null ? null : String(ctx.body[k]).slice(0, 400);
    if (!Object.keys(campos).length) throw new HttpError(422, 'No hay campos que guardar');
    for (const id of ids) {
      const f = await db.get('SELECT id FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, id]);
      if (f) await update(db, 'cfdi', f.id, { ...campos, updated_at: nowISO() });
    }
    return ok({ actualizados: ids.length, campos });
  });
  companyRoute('get', '/cfdi-zip', 'consultar', async (ctx) => {
    const ids = String(ctx.query.ids || '').split(',').map(Number).filter(Boolean);
    const { buildZip } = await import('./export/xlsx.js');
    const entries = [];
    for (const id of ids) {
      const c = await db.get('SELECT uuid, file_id FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, id]);
      if (!c) continue;
      const f = await db.get('SELECT name, data FROM files WHERE id = ?', [c.file_id]);
      if (f && f.data) entries.push({ name: `${c.uuid}.xml`, data: Buffer.from(f.data) });
    }
    if (!entries.length) throw new HttpError(422, 'Los CFDI seleccionados no tienen XML guardado');
    return file(buildZip(entries), 'cfdi.zip', 'application/zip');
  });

  // Bloque 2 · preferencias por usuario (selector de columnas) y exportaciones.
  companyRoute('get', '/prefs/:key', 'consultar', async (ctx) => {
    const row = await db.get('SELECT ui FROM user_prefs WHERE user_id = ?', [ctx.user.id]);
    const ui = row && row.ui ? safeJsonParse(row.ui) || {} : {};
    return ok({ key: ctx.params.key, value: ui[String(ctx.params.key)] ?? null });
  });
  companyRoute('put', '/prefs/:key', 'consultar', async (ctx) => {
    const row = await db.get('SELECT ui FROM user_prefs WHERE user_id = ?', [ctx.user.id]);
    const ui = row && row.ui ? safeJsonParse(row.ui) || {} : {};
    ui[String(ctx.params.key)] = ctx.body.value === undefined ? null : ctx.body.value;
    if (row) await db.run('UPDATE user_prefs SET ui = ?, updated_at = ? WHERE user_id = ?', [JSON.stringify(ui), nowISO(), ctx.user.id]);
    else await db.run('INSERT INTO user_prefs (user_id, ui, created_at) VALUES (?,?,?)', [ctx.user.id, JSON.stringify(ui), nowISO()]);
    return ok({ key: ctx.params.key, value: ui[String(ctx.params.key)] });
  });
  companyRoute('get', '/cfdi/export/completo.xlsx', 'exportar', async (ctx) => {
    const buf = await exportes.exportarCfdiCompleto(db, ctx.cid, { from: ctx.query.from || null, to: ctx.query.to || null });
    return file(buf, 'cfdi_completo.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
  companyRoute('get', '/polizas/export.xlsx', 'exportar', async (ctx) => {
    const buf = await exportes.exportarPolizas(db, ctx.cid, { year: ctx.query.year || null, month: ctx.query.month || null });
    return file(buf, 'polizas.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  // 1.1 · reporte de conciliación del mes y su cierre.
  companyRoute('get', '/conciliacion/mes', 'consultar', async (ctx) =>
    ok(await conciliacionMes.resumenMes(db, ctx.cid, {
      bankAccountId: Number(ctx.query.bankAccountId), year: Number(ctx.query.year), month: Number(ctx.query.month),
    })),
  );
  companyRoute('post', '/conciliacion/mes/cerrar', 'contabilizar', async (ctx) =>
    ok(await conciliacionMes.cerrarMes(db, {
      companyId: ctx.cid, userId: ctx.user.id, ip: ctx.ip,
      bankAccountId: Number(ctx.body.bankAccountId), year: Number(ctx.body.year), month: Number(ctx.body.month),
    })),
  );

  // 1.3 · IVA en flujo de efectivo: reporte del mes y acciones.
  companyRoute('get', '/iva/facturas', 'consultar', async (ctx) => {
    const year = Number(ctx.query.year); const month = Number(ctx.query.month);
    const desde = `${year}-${String(month).padStart(2, '0')}-01`;
    const hasta = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const rows = await db.all(
      `SELECT c.id, c.uuid, c.fecha, c.total, c.subtotal, c.iva_trasladado, c.iva_retenido, c.isr_retenido, c.metodo_pago, c.is_issued,
              c.rfc_emisor, c.rfc_receptor, c.nombre_emisor, c.nombre_receptor,
              (SELECT COUNT(*) FROM poliza_cfdi pc WHERE pc.cfdi_id = c.id AND pc.relation = 'provision') AS provisiones
         FROM cfdi c WHERE c.company_id = ? AND c.type = 'I' AND c.estado_sat = 'vigente' AND c.fecha BETWEEN ? AND ?
        ORDER BY c.fecha, c.id LIMIT 200`,
      [ctx.cid, desde, hasta],
    );
    return ok(rows.map((r) => ({ ...r, provisiones: Number(r.provisiones) })));
  });

  companyRoute('get', '/iva/reporte', 'consultar', async (ctx) =>
    ok(await ivaFlujo.reporteIvaMes(db, ctx.cid, { year: Number(ctx.query.year), month: Number(ctx.query.month) })),
  );
  companyRoute('post', '/iva/provisionar', 'contabilizar', async (ctx) => {
    const cfdi = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.body.cfdiId)]);
    if (!cfdi) throw new HttpError(404, 'CFDI no encontrado');
    return ok(await ivaFlujo.provisionarFactura(db, { companyId: ctx.cid, userId: ctx.user.id, cfdi, ip: ctx.ip, tipoRetencionIsr: ctx.body.tipoRetencionIsr || cfdi.tipo_retencion_isr || null }));
  });
  companyRoute('post', '/iva/pagar', 'contabilizar', async (ctx) => {
    const cfdi = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.body.cfdiId)]);
    if (!cfdi) throw new HttpError(404, 'CFDI no encontrado');
    const args = { companyId: ctx.cid, userId: ctx.user.id, cfdi, monto: ctx.body.monto, fecha: ctx.body.fecha, ip: ctx.ip, retencionIva: ctx.body.retencionIva || 0, retencionIsr: ctx.body.retencionIsr || 0, tipoRetencionIsr: ctx.body.tipoRetencionIsr || cfdi.tipo_retencion_isr || null };
    return ok(Number(cfdi.is_issued) === 1
      ? await ivaFlujo.cobrarFactura(db, args)
      : await ivaFlujo.pagarFactura(db, args));
  });

  // Módulos del mapa que todavía son esqueleto: responden 501 y lo dicen. Así
  // nadie confunde una pantalla descriptiva con una función terminada.
  for (const { prefijo, nombre } of ESQUELETOS) {
    const negar = async () => {
      throw new HttpError(501, `${nombre} todavía no está implementado: la pantalla es descriptiva y no guarda ni calcula nada.`);
    };
    for (const verbo of ['get', 'post', 'put', 'del']) {
      companyRoute(verbo, prefijo, 'consultar', negar);
      companyRoute(verbo, `${prefijo}/:id`, 'consultar', negar);
    }
  }

  companyRoute('get', '/statements', 'consultar', async (ctx) => ok(await db.all(
    `SELECT s.*, b.bank_name, b.alias,
            (SELECT COUNT(*) FROM bank_transactions t WHERE t.statement_id = s.id) AS movimientos
       FROM bank_statements s JOIN bank_accounts b ON b.id = s.bank_account_id
      WHERE s.company_id = ? ORDER BY s.year DESC, s.month DESC, s.id DESC LIMIT 200`,
    [ctx.cid],
  )));

  companyRoute('del', '/statements/:id', 'eliminar', async (ctx) => ok(await eliminar.deleteStatement(db, {
    companyId: ctx.cid, statementId: ctx.params.id, userId: ctx.user.id, ip: ctx.ip,
  })));

  companyRoute('get', '/cfdi/:id/xml', 'consultar', async (ctx) => {
    const d = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!d?.file_id) throw new HttpError(404, 'El CFDI no tiene XML guardado');
    const { record, data } = await readFile(db, d.file_id);
    return file(data, record.name, 'application/xml');
  });

  companyRoute('post', '/cfdi/:id/status', 'editar', async (ctx) => {
    const estado = String(ctx.body.estado_sat);
    if (!['vigente', 'cancelado'].includes(estado)) throw new HttpError(422, 'Estado inválido');
    await update(db, 'cfdi', Number(ctx.params.id), {
      estado_sat: estado,
      estado_contable: estado === 'cancelado' ? 'cancelada' : 'sin_contabilizar',
      updated_at: nowISO(),
    });
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'cfdi', entityId: ctx.params.id, action: `estado:${estado}`, ip: ctx.ip });
    return ok({ estado });
  });

  /* ------------------------- Descarga SAT ------------------------------ */
  companyRoute('get', '/sat/jobs', 'consultar', async (ctx) => ok(await descarga.listJobs(db, ctx.cid)));
  companyRoute('post', '/sat/jobs/:id/verificar', 'exportar', async (ctx) => {
    try { return ok(await descarga.verificarSolicitud(db, { companyId: ctx.cid, jobId: ctx.params.id, company: ctx.company })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/sat/jobs/:id/paquete', 'exportar', async (ctx) => {
    try { return ok(await descarga.descargarPaquete(db, { companyId: ctx.cid, jobId: ctx.params.id, paqueteId: ctx.body.paqueteId, company: ctx.company, userId: ctx.user.id })); }
    catch (e) { throw new HttpError(e.status || 422, e.message); }
  });
  companyRoute('post', '/sat/jobs/:id/importar', 'crear', async (ctx) => {
    const f = ctx.files && ctx.files[0];
    if (!f) throw new HttpError(422, 'Cargue el paquete .zip descargado del SAT');
    try { return ok(await descarga.importarPaquete(db, { companyId: ctx.cid, company: ctx.company, userId: ctx.user.id, buffer: f.data, nombre: f.filename })); }
    catch (e) { throw new HttpError(422, e.message); }
  });

  companyRoute('post', '/sat/jobs', 'crear', async (ctx) => {
    try {
      return ok(await descarga.requestDownload(db, { companyId: ctx.cid, userId: ctx.user.id, kind: ctx.body.kind, filters: ctx.body.filters }));
    } catch (e) {
      if (e.code === 'SAT_NO_CONFIGURADO') throw new HttpError(422, e.message, { code: e.code });
      throw e;
    }
  });

  companyRoute('post', '/sat/measure', 'consultar', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte un archivo de pólizas real (TXT)');
    const measured = contpaqi.measureFile(f.data);
    return ok({ measured, comparison: contpaqi.compareLayout(measured) });
  });

  /* ----------------------------- Bancos -------------------------------- */
  companyRoute('get', '/banks', 'consultar', async (ctx) => ok(await db.all('SELECT * FROM bank_accounts WHERE company_id = ? ORDER BY bank_name', [ctx.cid])));

  companyRoute('post', '/banks', 'crear', async (ctx) => {
    const b = ctx.body;
    if (!b.bank_name) throw new HttpError(422, 'Falta el banco');
    const id = await insert(db, 'bank_accounts', {
      company_id: ctx.cid,
      bank_name: b.bank_name,
      alias: b.alias || null,
      account_number: b.account_number || null,
      clabe: b.clabe || null,
      currency: b.currency || 'MXN',
      account_id: b.account_id || null,
      opening_balance: toCents(b.opening_balance || 0),
      is_active: 1,
      created_at: nowISO(),
      updated_at: nowISO(),
    });
    return ok({ id });
  });

  companyRoute('post', '/banks/preview', 'crear', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte un estado de cuenta');
    const preview = bancos.previewStatement(f.data, f.filename);
    return ok({ ...preview, rows: preview.rows.slice(0, 40), totalRows: preview.rows.length });
  });

  companyRoute('post', '/banks/import', 'crear', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte un estado de cuenta');
    const b = ctx.body;
    const res = await bancos.importStatement(db, {
      companyId: ctx.cid,
      bankAccountId: Number(b.bankAccountId),
      userId: ctx.user.id,
      buffer: f.data,
      filename: f.filename,
      year: Number(b.year),
      month: Number(b.month),
      mapping: b.mapping ? JSON.parse(b.mapping) : null,
      headerRow: Number(b.headerRow || 0),
      decimalStyle: b.decimalStyle || 'mx',
      signConvention: b.signConvention || 'columns',
    });
    await audit(db, { companyId: ctx.cid, userId: ctx.user.id, entity: 'bank_statement', entityId: res.statementId, action: 'importar', after: res, ip: ctx.ip });
    return ok(res);
  });

  companyRoute('get', '/transactions', 'consultar', async (ctx) => ok(await bancos.listTransactions(db, ctx.cid, ctx.query)));

  /* ------------------ E2 · Conciliación bancaria ------------------------- */
  companyRoute('post', '/conciliacion/restablecer', 'contabilizar', async (ctx) => ok(
    await conciliacion.restablecerDescartes(db, { companyId: ctx.companyId, userId: ctx.user.id, statementId: ctx.body.statementId ? Number(ctx.body.statementId) : null, days: Number(ctx.body.days) || 5 }),
  ));

  companyRoute('post', '/conciliacion/propuestas', 'consultar', async (ctx) => ok(await conciliacion.propuestasDelEstado(db, ctx.cid, {
    statementId: Number(ctx.body.statementId), days: ctx.body.days === undefined ? undefined : Number(ctx.body.days),
  })));
  companyRoute('post', '/conciliacion/analizar', 'contabilizar', async (ctx) => ok(await conciliacion.guardarPropuestas(db, {
    companyId: ctx.cid, userId: ctx.user.id, statementId: Number(ctx.body.statementId), days: Number(ctx.body.days) || 5,
  })));
  companyRoute('post', '/conciliacion/:matchId/aceptar', 'contabilizar', async (ctx) => ok(await conciliacion.aceptarPropuesta(db, {
    companyId: ctx.cid, userId: ctx.user.id, matchId: Number(ctx.params.matchId), ip: ctx.ip,
  })));
  companyRoute('post', '/conciliacion/:matchId/descartar', 'contabilizar', async (ctx) => ok(await conciliacion.descartarPropuesta(db, {
    companyId: ctx.cid, matchId: Number(ctx.params.matchId),
  })));

  companyRoute('get', '/reconciliation', 'consultar', async (ctx) =>
    ok(
      await db.all(
        `SELECT r.*, b.bank_name, b.alias FROM bank_reconciliations r JOIN bank_accounts b ON b.id = r.bank_account_id
          WHERE r.company_id = ? ORDER BY r.year DESC, r.month DESC`,
        [ctx.cid],
      ),
    ),
  );

  /* -------------------------- Contabilizador ---------------------------- */
  companyRoute('get', '/contab/suggest/:txId', 'consultar', async (ctx) => ok(await contab.suggestMatches(db, ctx.cid, Number(ctx.params.txId))));

  companyRoute('post', '/contab/proposal', 'consultar', async (ctx) =>
    ok(
      await contab.buildProposal(db, ctx.cid, {
        transactionId: Number(ctx.body.transactionId),
        cfdiIds: (ctx.body.cfdiIds || []).map(Number),
        amounts: ctx.body.amounts || {},
      }),
    ),
  );

  companyRoute('post', '/contab/associate', 'editar', async (ctx) =>
    ok(await contab.associate(db, { companyId: ctx.cid, userId: ctx.user.id, transactionId: Number(ctx.body.transactionId), links: ctx.body.links || [], ip: ctx.ip })),
  );

  companyRoute('post', '/contab/unassociate', 'editar', async (ctx) =>
    ok(await contab.unassociate(db, { companyId: ctx.cid, userId: ctx.user.id, matchId: Number(ctx.body.matchId), reason: ctx.body.reason, ip: ctx.ip })),
  );

  companyRoute('post', '/contab/commit', 'contabilizar', async (ctx) => {
    const proposal = ctx.body.proposal;
    if (!proposal?.lines?.length) throw new HttpError(422, 'La propuesta no tiene partidas');
    const created = await contab.commitProposal(db, { companyId: ctx.cid, userId: ctx.user.id, proposal, ip: ctx.ip });
    return ok(created);
  });

  companyRoute('post', '/contab/auto', 'contabilizar', async (ctx) =>
    ok(
      await contab.autoProcess(db, {
        companyId: ctx.cid,
        userId: ctx.user.id,
        transactionIds: (ctx.body.transactionIds || []).map(Number),
        minConfidence: Number(ctx.body.minConfidence || 85),
        requireRule: !!ctx.body.requireRule,
        ip: ctx.ip,
      }),
    ),
  );

  companyRoute('get', '/contab/bulk-preview', 'consultar', async (ctx) => {
    const filters = ctx.query;
    const { rows } = await bancos.listTransactions(db, ctx.cid, { ...filters, limit: 500 });
    const list = [];
    for (const t of rows.filter((r) => !r.poliza_id)) {
      const { candidates } = await contab.suggestMatches(db, ctx.cid, t.id);
      const best = candidates[0];
      list.push({
        transactionId: t.id,
        date: t.date,
        description: t.description,
        amount: t.amount,
        bestLevel: best?.level || null,
        bestScore: best?.score || 0,
        cfdi: best ? { id: best.cfdi_id, uuid: best.uuid, pending: best.pending, nombre: best.nombre } : null,
        reasons: best?.reasons || [],
      });
    }
    return ok({ list, willGenerate: list.filter((x) => x.bestLevel === 'A').length, total: list.length });
  });

  companyRoute('post', '/contab/transfers/detect', 'editar', async (ctx) => {
    const pairs = await contab.detectInternalTransfers(db, ctx.cid, ctx.body || {});
    return ok({ pairs, marked: await contab.markInternalTransfers(db, { companyId: ctx.cid, pairs }) });
  });

  companyRoute('get', '/rules', 'consultar', async (ctx) => ok(await db.all('SELECT * FROM accounting_rules WHERE company_id = ? ORDER BY priority', [ctx.cid])));

  companyRoute('post', '/rules', 'crear', async (ctx) =>
    ok({ id: await contab.saveRule(db, { companyId: ctx.cid, userId: ctx.user.id, ...ctx.body, ip: ctx.ip }) }),
  );

  companyRoute('get', '/rules/mine', 'consultar', async (ctx) => ok(await contab.mineRules(db, ctx.cid, { minEvidence: Number(ctx.query.minEvidence || 3) })));

  /* ----------------------------- Pólizas ------------------------------- */
  companyRoute('get', '/polizas', 'consultar', async (ctx) => ok(await polizas.listPolizas(db, ctx.cid, ctx.query)));

  companyRoute('get', '/polizas/:id', 'consultar', async (ctx) => {
    const p = await polizas.polizaDetail(db, ctx.cid, Number(ctx.params.id));
    if (!p) throw new HttpError(404, 'Póliza no encontrada');
    return ok(p);
  });

  companyRoute('post', '/polizas', 'crear', async (ctx) => {
    const b = ctx.body;
    return ok(
      await polizas.createPoliza(db, {
        companyId: ctx.cid,
        userId: ctx.user.id,
        type: b.type,
        date: b.date,
        concept: b.concept,
        lines: (b.lines || []).map((l) => ({ ...l, debit: toCents(l.debit || 0), credit: toCents(l.credit || 0) })),
        source: 'manual',
        cfdiLinks: b.cfdiLinks || [],
        ip: ctx.ip,
      }),
    );
  });

  companyRoute('put', '/polizas/:id', 'editar', async (ctx) =>
    ok(
      await polizas.updateDraft(db, {
        companyId: ctx.cid,
        userId: ctx.user.id,
        polizaId: Number(ctx.params.id),
        concept: ctx.body.concept,
        date: ctx.body.date,
        lines: (ctx.body.lines || []).map((l) => ({ ...l, debit: toCents(l.debit || 0), credit: toCents(l.credit || 0) })),
        ip: ctx.ip,
      }),
    ),
  );

  companyRoute('post', '/polizas/:id/status', 'contabilizar', async (ctx) => {
    const status = String(ctx.body.status);
    // 'contabilizar' habilita el endpoint; autorizar exige además ese permiso.
    if (status === 'autorizada' && !can(ctx.role, 'autorizar')) throw new HttpError(403, 'Su rol no puede autorizar pólizas');
    return ok(await polizas.changeStatus(db, { companyId: ctx.cid, userId: ctx.user.id, polizaId: Number(ctx.params.id), status, ip: ctx.ip }));
  });

  companyRoute('post', '/polizas/:id/reverse', 'cancelar', async (ctx) =>
    ok(await polizas.reversePoliza(db, { companyId: ctx.cid, userId: ctx.user.id, polizaId: Number(ctx.params.id), reason: ctx.body.reason, ip: ctx.ip })),
  );

  companyRoute('get', '/polizas/export/contpaqi.txt', 'exportar', async (ctx) => {
    const from = ctx.query.from || `${new Date().getFullYear()}-01-01`;
    const to = ctx.query.to || new Date().toISOString().slice(0, 10);
    const cfg = safeJsonParse(ctx.company.settings, {}) || {};
    const res = await contpaqi.exportPolizas(db, ctx.cid, { from, to, config: { sistOrig: cfg.sistOrig || '11' } });
    return file(res.buffer, `polizas_contpaqi_${from}_${to}.txt`, 'text/plain; charset=windows-1252');
  });

  /* ---------------------------- Provisiones ---------------------------- */
  companyRoute('get', '/provisions/preview', 'consultar', async (ctx) =>
    ok(await provisiones.previewProvisions(db, ctx.cid, { year: Number(ctx.query.year), month: Number(ctx.query.month) })),
  );

  companyRoute('post', '/provisions/apply', 'contabilizar', async (ctx) =>
    ok(
      await provisiones.applyProvisions(db, {
        companyId: ctx.cid,
        userId: ctx.user.id,
        year: Number(ctx.body.year),
        month: Number(ctx.body.month),
        only: (ctx.body.only || []).map(Number),
        kinds: ctx.body.kinds,
        authorize: !!ctx.body.authorize,
        ip: ctx.ip,
      }),
    ),
  );

  /* --------------------------- Proceso mensual ------------------------- */
  companyRoute('post', '/process-month', 'contabilizar', async (ctx) =>
    ok(
      await procesos.procesarMes(db, {
        companyId: ctx.cid,
        company: ctx.company,
        userId: ctx.user.id,
        year: Number(ctx.body.year),
        month: Number(ctx.body.month),
        autoCommit: ctx.body.autoCommit !== false,
        minConfidence: Number(ctx.body.minConfidence || 85),
        ip: ctx.ip,
      }),
    ),
  );

  // Proceso mensual por lotes: cada llamada procesa un tramo y guarda el
  // cursor, para no rebasar el límite de tiempo de una función serverless.
  companyRoute('post', '/process/start', 'contabilizar', async (ctx) => {
    const { job, reanudado } = await lotes.iniciarProcesoMes(db, {
      companyId: ctx.cid,
      year: Number(ctx.body.year),
      month: Number(ctx.body.month),
      userId: ctx.user.id,
    });
    return ok({ ...lotes.jobResumen(job), reanudado });
  });

  companyRoute('post', '/process/:id/step', 'contabilizar', async (ctx) => {
    const r = await lotes.avanzarProcesoMes(db, {
      companyId: ctx.cid,
      jobId: Number(ctx.params.id),
      lote: Number(ctx.body.lote || 100),
      userId: ctx.user.id,
      ip: ctx.ip,
      minConfidence: Number(ctx.body.minConfidence || 85),
    });
    return ok({ ...lotes.jobResumen(r.job), hechos: r.hechos, terminado: r.terminado, resultados: r.resultados });
  });

  companyRoute('get', '/process/:id', 'contabilizar', async (ctx) => {
    const job = await db.get('SELECT * FROM process_jobs WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!job) {
      const err = new Error('El trabajo no existe.');
      err.status = 404;
      throw err;
    }
    return ok(lotes.jobResumen(job));
  });

  // Carga directa: los archivos que no caben en el cuerpo de una función
  // serverless se suben al almacén con URL firmada y luego se registran.
  companyRoute('post', '/files/presign', 'capturar', async (ctx) => {
    const { presignPut } = await import('./core/s3.js');
    const nombre = String(ctx.body.name || 'archivo');
    const tamano = Number(ctx.body.size || 0);
    const LIMITE = 4.5 * 1024 * 1024;
    if (tamano <= LIMITE) return ok({ directa: false, motivo: 'El archivo cabe en la carga normal.' });
    const key = `${ctx.cid}/directo/${Date.now()}-${nombre.replace(/[^\w.\-]+/g, '_').slice(0, 80)}`;
    let firmada;
    try {
      firmada = presignPut({ key, mime: ctx.body.mime || 'application/octet-stream' });
    } catch (e) {
      return ok({ directa: false, motivo: e.message });
    }
    if (!firmada.supported) return ok({ directa: false, motivo: firmada.reason });
    return ok({ directa: true, url: firmada.url, method: firmada.method, headers: firmada.headers, key, expires: firmada.expires });
  });

  companyRoute('post', '/files/register', 'capturar', async (ctx) => {
    const { s3Head } = await import('./core/s3.js');
    const key = String(ctx.body.key || '');
    if (!key.startsWith(`${ctx.cid}/`)) throw Object.assign(new Error('La ruta no pertenece a la empresa.'), { status: 403 });
    const head = await s3Head({ key });
    if (!head.exists) throw Object.assign(new Error('El archivo no llegó al almacén.'), { status: 422 });
    const id = await insert(db, 'files', {
      company_id: ctx.cid,
      kind: ctx.body.kind || 'documento',
      name: String(ctx.body.name || 'archivo'),
      mime: ctx.body.mime || 'application/octet-stream',
      size: head.size || Number(ctx.body.size || 0),
      hash: null,
      storage: 's3',
      path: key,
      uploaded_by: ctx.user.id,
      created_at: new Date().toISOString(),
    });
    return ok({ id, path: key, size: head.size });
  });

  /* ----------------------------- Reportes ------------------------------ */
  const range = (q) => {
    if (q.from && q.to) return { from: q.from, to: q.to };
    const now = new Date();
    const y = Number(q.year) || now.getUTCFullYear();
    const m = Number(q.month) || now.getUTCMonth() + 1;
    return monthRange(y, m);
  };

  companyRoute('get', '/reports/balanza', 'consultar', async (ctx) => ok(await reportes.balanza(db, ctx.cid, range(ctx.query))));
  companyRoute('get', '/reports/auxiliar', 'consultar', async (ctx) =>
    ok(await reportes.auxiliar(db, ctx.cid, { accountId: Number(ctx.query.accountId), ...range(ctx.query), includeChildren: ctx.query.children === '1' })),
  );
  companyRoute('get', '/reports/diario', 'consultar', async (ctx) => ok(await reportes.libroDiario(db, ctx.cid, { ...range(ctx.query), type: ctx.query.type })));
  companyRoute('get', '/reports/mayor', 'consultar', async (ctx) => ok(await reportes.libroMayor(db, ctx.cid, range(ctx.query))));
  companyRoute('get', '/reports/resultados', 'consultar', async (ctx) => ok(await reportes.estadoResultados(db, ctx.cid, range(ctx.query))));
  companyRoute('get', '/reports/balance', 'consultar', async (ctx) => ok(await reportes.balanceGeneral(db, ctx.cid, { to: range(ctx.query).to, from: ctx.query.from })));
  companyRoute('get', '/reports/analisis', 'consultar', async (ctx) =>
    ok(await reportes.analisisFinanciero(db, ctx.cid, { year: Number(ctx.query.year) || new Date().getFullYear(), accountType: ctx.query.type || 'gastos' })),
  );
  companyRoute('get', '/reports/indicadores', 'consultar', async (ctx) => ok(await reportes.indicadores(db, ctx.cid, { to: range(ctx.query).to })));

  companyRoute('get', '/reports/:kind/export', 'exportar', async (ctx) => {
    const kind = ctx.params.kind;
    const r = range(ctx.query);
    let title = '';
    let columns = [];
    let rows = [];
    let subtitle = '';
    if (kind === 'balanza') {
      const b = await reportes.balanza(db, ctx.cid, r);
      title = 'Balanza de comprobación';
      columns = [
        { header: 'Cuenta', width: 60, type: 'text' },
        { header: 'Nombre', width: 180, type: 'text' },
        { header: 'Saldo inicial', width: 60, type: 'money' },
        { header: 'Cargos', width: 55, type: 'money' },
        { header: 'Abonos', width: 55, type: 'money' },
        { header: 'Saldo final', width: 60, type: 'money' },
      ];
      rows = b.rows.map((x) => [x.code, x.name, x.initial / 100, x.debit / 100, x.credit / 100, x.final / 100]);
      rows.push(['', 'TOTALES', b.totals.initial / 100, b.totals.debit / 100, b.totals.credit / 100, (b.totals.debit - b.totals.credit + b.totals.initial) / 100]);
      subtitle = `${r.from} a ${r.to}`;
    } else if (kind === 'resultados') {
      const er = await reportes.estadoResultados(db, ctx.cid, r);
      title = 'Estado de resultados';
      columns = [
        { header: 'Concepto', width: 260, type: 'text' },
        { header: 'Importe', width: 80, type: 'money' },
      ];
      const add = (label, cents) => rows.push([label, cents / 100]);
      add('Ingresos netos', er.subtotals.ingresosNetos);
      add('Costos', er.subtotals.costoTotal);
      add('Utilidad bruta', er.subtotals.utilidadBruta);
      add('Gastos de administración', er.gastos.administracion.total);
      add('Gastos de venta', er.gastos.venta.total);
      add('Otros gastos', er.gastos.otros.total);
      add('Resultado de operación', er.result.resultadoOperacion);
      add('Resultado integral de financiamiento', er.rif.total);
      add('Resultado antes de impuestos', er.result.antesImpuestos);
      add('Impuestos', er.result.impuestos);
      add(`${er.result.tipo} neta`, er.result.utilidadNeta);
      subtitle = `${r.from} a ${r.to}`;
    } else if (kind === 'balance') {
      const bg = await reportes.balanceGeneral(db, ctx.cid, { to: r.to });
      title = 'Balance general';
      columns = [
        { header: 'Concepto', width: 260, type: 'text' },
        { header: 'Importe', width: 80, type: 'money' },
      ];
      const add = (label, cents) => rows.push([label, cents / 100]);
      add('Total activo circulante', bg.activo.circulante.total);
      add('Total activo no circulante', bg.activo.noCirculante.total);
      add('TOTAL ACTIVO', bg.activo.total);
      add('Total pasivo a corto plazo', bg.pasivo.cortoPlazo.total);
      add('Total pasivo a largo plazo', bg.pasivo.largoPlazo.total);
      add('TOTAL PASIVO', bg.pasivo.total);
      add('Capital contable', bg.capital.total);
      add('Resultado del ejercicio', bg.capital.resultadoEjercicio);
      add('TOTAL CAPITAL', bg.capital.totalConResultado);
      add('TOTAL PASIVO Y CAPITAL', bg.ecuacion.pasivoMasCapital);
      subtitle = `Al ${r.to} · ${bg.ecuacion.cumple ? 'Activo = Pasivo + Capital' : `Diferencia ${bg.ecuacion.diferencia / 100}`}`;
    } else {
      throw new HttpError(404, 'Reporte no soportado');
    }

    if (ctx.query.format === 'xlsx') {
      const buffer = writeXlsx({ sheets: [{ name: title.slice(0, 30), freezeHeader: true, columns, rows }] });
      return file(buffer, `${kind}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
    const buffer = renderPdf({
      title,
      subtitle,
      company: ctx.company.legal_name,
      rfc: ctx.company.rfc,
      columns,
      rows,
      generatedAt: new Date(),
    });
    return file(buffer, `${kind}.pdf`, 'application/pdf');
  });

  /* --------------------------- Contabilidad electrónica ---------------- */
  companyRoute('get', '/ce', 'consultar', async (ctx) => ok(await db.all('SELECT * FROM electronic_accounting WHERE company_id = ? ORDER BY year DESC, month DESC', [ctx.cid])));

  // XSD de Contabilidad Electrónica: los carga el superadministrador y con ellos
  // se revisa el XML generado.
  companyRoute('get', '/ce-xsd', 'consultar', async (ctx) => ok(await ceXsd.listarXsd(db)));
  companyRoute('post', '/ce-xsd', 'administrar', async (ctx) => {
    requireSuperadmin(ctx.user);
    const f = ctx.files && ctx.files[0];
    const contenido = f ? f.data.toString('utf8') : ctx.body.contenido;
    try { return ok(await ceXsd.guardarXsd(db, { tipo: ctx.body.tipo, contenido, version: ctx.body.version || null, userId: ctx.user.id })); }
    catch (e) { throw new HttpError(422, e.message); }
  });
  companyRoute('post', '/ce-validar', 'exportar', async (ctx) => {
    const b = ctx.body;
    const builders = { catalogo: ce.buildCatalogoXml, balanza: ce.buildBalanzaXml, polizas: ce.buildPolizasXml, auxfolios: ce.buildAuxFoliosXml, auxcuenta: ce.buildAuxCtasXml };
    const builder = builders[b.kind];
    if (!builder) throw new HttpError(422, `Tipo de archivo no soportado: ${b.kind}`);
    try {
      const out = await builder(db, ctx.company, { year: Number(b.year), month: Number(b.month) });
      const tipo = b.kind === 'auxcuenta' ? 'auxctas' : b.kind;
      const r = await ceXsd.validarContra(db, { tipo, xml: out.xml });
      return ok({ kind: b.kind, year: Number(b.year), month: Number(b.month), filename: out.filename, ...r });
    } catch (e) { throw new HttpError(422, e.message); }
  });

  companyRoute('post', '/ce/generate', 'exportar', async (ctx) => {
    const b = ctx.body;
    const out = await ce.generate(db, ctx.company, { kind: b.kind, year: Number(b.year), month: Number(b.month), userId: ctx.user.id, tipoEnvio: b.tipoEnvio, tipoSolicitud: b.tipoSolicitud, numOrden: b.numOrden });
    return ok({ fileId: out.fileId, filename: out.filename, validation: out.validation });
  });

  companyRoute('get', '/ce/:id/download', 'exportar', async (ctx) => {
    const row = await db.get('SELECT * FROM electronic_accounting WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!row?.file_id) throw new HttpError(404, 'Archivo no encontrado');
    const { record, data } = await readFile(db, row.file_id);
    return file(data, record.name, 'application/xml');
  });

  /* -------------------------------- DIOT ------------------------------- */
  companyRoute('get', '/diot/preview', 'consultar', async (ctx) =>
    ok(await diot.buildDiot(db, ctx.cid, { year: Number(ctx.query.year), month: Number(ctx.query.month), mode: ctx.query.mode || 'pagado' })),
  );

  companyRoute('post', '/diot/generate', 'exportar', async (ctx) => {
    const out = await diot.generateDiot(db, ctx.company, { year: Number(ctx.body.year), month: Number(ctx.body.month), mode: ctx.body.mode || 'pagado', userId: ctx.user.id });
    return ok({ fileId: out.fileId, declarationId: out.declarationId, validation: out.validation, totals: out.totals, rows: out.rows.length });
  });

  companyRoute('get', '/diot/:id/download', 'exportar', async (ctx) => {
    const row = await db.get('SELECT * FROM diot_declarations WHERE company_id = ? AND id = ?', [ctx.cid, Number(ctx.params.id)]);
    if (!row?.file_id) throw new HttpError(404, 'Archivo no encontrado');
    const { record, data } = await readFile(db, row.file_id);
    return file(data, record.name, 'text/plain');
  });

  /* --------------------------------- IA -------------------------------- */
  companyRoute('post', '/ai/ask', 'consultar', async (ctx) =>
    ok(await ai.chat(db, { companyId: ctx.cid, company: ctx.company, userId: ctx.user.id, question: ctx.body.question, conversationId: ctx.body.conversationId, year: Number(ctx.body.year), month: Number(ctx.body.month) })),
  );

  companyRoute('get', '/ai/conversations', 'consultar', async (ctx) =>
    ok(await db.all('SELECT * FROM ai_conversations WHERE company_id = ? AND user_id = ? ORDER BY id DESC LIMIT 30', [ctx.cid, ctx.user.id])),
  );

  companyRoute('get', '/ai/conversations/:id', 'consultar', async (ctx) =>
    ok(await db.all('SELECT * FROM ai_messages WHERE company_id = ? AND conversation_id = ? ORDER BY id', [ctx.cid, Number(ctx.params.id)])),
  );

  companyRoute('post', '/ai/keys', 'administrar', async (ctx) => {
    const { provider, apiKey, baseUrl, model } = ctx.body;
    return ok({ id: await ai.saveProviderKey(db, { companyId: ctx.cid, userId: ctx.user.id, provider, apiKey, baseUrl, model }) });
  });

  /* ---------------------- Búsqueda y trazabilidad ---------------------- */
  companyRoute('get', '/search', 'consultar', async (ctx) => {
    const q = String(ctx.query.q || '').trim();
    if (q.length < 2) return ok({ results: [] });
    const like = `%${q}%`;
    const results = [];
    const cfdis = await db.all(
      `SELECT id, uuid, nombre_emisor, nombre_receptor, total, fecha FROM cfdi WHERE company_id = ? AND (uuid LIKE ? OR nombre_emisor LIKE ? OR nombre_receptor LIKE ? OR rfc_emisor LIKE ? OR folio LIKE ?) LIMIT 20`,
      [ctx.cid, like, like, like, like, like],
    );
    cfdis.forEach((c) => results.push({ kind: 'cfdi', id: c.id, label: `${c.uuid.slice(0, 8)} · ${c.nombre_emisor || c.nombre_receptor} · ${money(c.total)}`, date: c.fecha }));
    const txs = await db.all(`SELECT id, date, description, amount FROM bank_transactions WHERE company_id = ? AND (description LIKE ? OR reference LIKE ? OR beneficiary LIKE ?) LIMIT 20`, [ctx.cid, like, like, like]);
    txs.forEach((t) => results.push({ kind: 'transaction', id: t.id, label: `${t.description || ''} · ${money(t.amount)}`, date: t.date }));
    const pols = await db.all(`SELECT id, type, number, date, concept, total_debit FROM polizas WHERE company_id = ? AND (concept LIKE ? OR CAST(number AS TEXT) = ?) LIMIT 20`, [ctx.cid, like, q]);
    pols.forEach((p) => results.push({ kind: 'poliza', id: p.id, label: `${p.type}-${p.number} · ${p.concept}`, date: p.date }));
    const accs = await db.all(`SELECT id, code, name FROM accounts WHERE company_id = ? AND (code LIKE ? OR name LIKE ?) LIMIT 15`, [ctx.cid, like, like]);
    accs.forEach((a) => results.push({ kind: 'account', id: a.id, label: `${a.code} ${a.name}` }));
    return ok({ results });
  });

  /* ------------------------------- Admin ------------------------------- */
  companyRoute('get', '/audit', 'administrar', async (ctx) =>
    ok(await db.all('SELECT * FROM audit_log WHERE company_id = ? ORDER BY id DESC LIMIT 300', [ctx.cid])),
  );

  companyRoute('post', '/backup', 'administrar', async (ctx) => ok(await backupCompany(db, ctx.cid, { byUserId: ctx.user.id })));

  companyRoute('post', '/restore', 'administrar', async (ctx) => {
    const f = ctx.files[0];
    if (!f) throw new HttpError(422, 'Adjunte el respaldo JSON');
    if (ctx.body.confirm !== 'RESTAURAR') throw new HttpError(422, 'Escriba RESTAURAR para confirmar');
    return ok(await restoreCompany(db, f.data, { confirmCompanyId: ctx.cid, byUserId: ctx.user.id }));
  });

  /* ------------------------------ Dashboard ---------------------------- */
  companyRoute('get', '/dashboard', 'consultar', async (ctx) => {
    const now = new Date();
    const y = Number(ctx.query.year) || now.getUTCFullYear();
    const m = Number(ctx.query.month) || now.getUTCMonth() + 1;
    const { from, to } = monthRange(y, m);
    const count = async (sql, p) => Number((await db.get(sql, p))?.n || 0);
    const bal = await reportes.balanza(db, ctx.cid, { from, to });
    return ok({
      period: { year: y, month: m },
      cfdis: await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id = ? AND substr(fecha,1,10) BETWEEN ? AND ?`, [ctx.cid, from, to]),
      sinContabilizar: await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id = ? AND estado_contable IN ('sin_contabilizar','pendiente_asociacion')`, [ctx.cid]),
      movimientos: await count(`SELECT COUNT(*) n FROM bank_transactions WHERE company_id = ? AND date BETWEEN ? AND ?`, [ctx.cid, from, to]),
      sinPoliza: await count(`SELECT COUNT(*) n FROM bank_transactions WHERE company_id = ? AND date BETWEEN ? AND ? AND poliza_id IS NULL`, [ctx.cid, from, to]),
      polizas: await count(`SELECT COUNT(*) n FROM polizas WHERE company_id = ? AND date BETWEEN ? AND ?`, [ctx.cid, from, to]),
      borradores: await count(`SELECT COUNT(*) n FROM polizas WHERE company_id = ? AND status IN ('borrador','pendiente_revision','autorizada')`, [ctx.cid]),
      descuadradas: await count(`SELECT COUNT(*) n FROM polizas WHERE company_id = ? AND total_debit <> total_credit`, [ctx.cid]),
      balanza: { cargos: bal.totals.debit, abonos: bal.totals.credit, cuadra: bal.balanced, cuentas: bal.rows.length },
      ultimosCfdi: await db.all(`SELECT id, uuid, nombre_emisor, total, fecha FROM cfdi WHERE company_id = ? ORDER BY fecha DESC LIMIT 5`, [ctx.cid]),
      ultimasPolizas: await db.all(`SELECT id, type, number, date, concept, total_debit, status FROM polizas WHERE company_id = ? ORDER BY id DESC LIMIT 5`, [ctx.cid]),
    });
  });
}
