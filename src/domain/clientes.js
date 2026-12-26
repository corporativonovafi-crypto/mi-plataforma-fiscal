/**
 * Cartera de clientes: varios RFC por contador, cada uno aislado.
 *
 * - `listarClientes` arma la cartera con los pendientes y alertas de cada RFC.
 * - `crearRfc` es el asistente: datos, catálogo, ejercicio y periodos.
 * - archivar / reactivar: el RFC sale de la lista activa sin perder nada.
 * - eliminar definitivamente: respaldo obligatorio, confirmación con el RFC,
 *   30 días de espera con cancelación posible y después purga de datos y
 *   archivos. Todo queda en la bitácora.
 * - equipo: roles por RFC; transferencia por invitación aceptada.
 */

import { insert, update } from '../db/index.js';
import { nowISO, todayISO } from '../core/util.js';
import { audit, backupCompany, readFile, saveFile, deleteFile } from '../core/storage.js';
import { buildZip } from '../export/xlsx.js';
import * as planCuentas from './plan_cuentas.js';
import * as satCatalogo from './sat_catalogo.js';
import * as catalogoOficial from './catalogo.js';
import { createInvitation, findInvitation, acceptInvitation } from './plataforma.js';
import { ROLES } from '../core/security.js';

export const DIAS_ELIMINACION = 30;

const aISO = (d) => new Date(d).toISOString().slice(0, 10);
const hoy = () => nowISO().slice(0, 10);

/* ------------------------------ Cartera ------------------------------- */

export async function listarClientes(db, userId, { incluirArchivados = false } = {}) {
  const filas = await db.all(
    `SELECT c.id, c.legal_name, c.rfc, c.tax_regime, c.fiscal_year, c.is_active, c.archived_at, c.delete_requested_at, c.delete_after, cu.role
       FROM company_users cu JOIN companies c ON c.id = cu.company_id
      WHERE cu.user_id = ? ORDER BY c.legal_name`, [userId]);
  const vistas = [];
  for (const c of filas) {
    const archivado = !!c.archived_at || Number(c.is_active) === 0;
    if (archivado && !incluirArchivados) continue;
    const [periodo, borradores, sinContab, sellos, opinion, buzon, conciliacion] = await Promise.all([
      db.get("SELECT year, month FROM periods WHERE company_id = ? AND status = 'abierto' ORDER BY year DESC, month DESC LIMIT 1", [c.id]),
      db.get("SELECT COUNT(*) AS n FROM polizas WHERE company_id = ? AND status = 'borrador'", [c.id]),
      db.get("SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ? AND estado_contable = 'sin_contabilizar'", [c.id]),
      db.get("SELECT COUNT(*) AS n FROM certificados WHERE company_id = ? AND (fin IS NULL OR fin <= ?)", [c.id, addDays(60)]),
      db.get("SELECT COUNT(*) AS n FROM expediente_docs WHERE company_id = ? AND resultado = 'negativa'", [c.id]),
      db.get("SELECT COUNT(*) AS n FROM buzon_notificaciones WHERE company_id = ? AND estado <> 'atendida' AND vencimiento <= ?", [c.id, addDays(7)]),
      db.get("SELECT COUNT(*) AS n FROM bank_transactions WHERE company_id = ? AND status = 'propuesta'", [c.id]),
    ]);
    const alertas = [];
    if (Number(sellos.n)) alertas.push({ tipo: 'sellos', texto: 'sellos por vencer' });
    if (Number(opinion.n)) alertas.push({ tipo: 'opinion', texto: 'opinión negativa' });
    if (Number(buzon.n)) alertas.push({ tipo: 'buzon', texto: 'buzón con plazo' });
    if (Number(conciliacion.n)) alertas.push({ tipo: 'conciliacion', texto: 'conciliación pendiente' });
    vistas.push({
      id: c.id, rfc: c.rfc, legal_name: c.legal_name, tax_regime: c.tax_regime, fiscal_year: c.fiscal_year, role: c.role,
      archivado, eliminacion_pendiente: !!c.delete_requested_at, delete_after: c.delete_after || null,
      ultimo_periodo: periodo ? `${periodo.year}-${String(periodo.month).padStart(2, '0')}` : null,
      polizas_borrador: Number(borradores.n), cfdi_sin_contabilizar: Number(sinContab.n),
      pendientes: Number(borradores.n) + Number(sinContab.n) + alertas.length, alertas,
    });
  }
  return vistas;
}

function addDays(dias) {
  return new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
}

/* --------------------------- Alta (asistente) -------------------------- */

export async function crearRfc(db, { userId, rfc, legalName, taxRegime, zipCode = '', fiscalYear, periodosHasta = 12, catalogo = 'sat', mask = null, fiscalAddress = '' }) {
  const rfcLimpio = String(rfc || '').toUpperCase().trim();
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfcLimpio)) throw new Error('El RFC no tiene un formato válido');
  if (!legalName || !taxRegime) throw new Error('Razón social y régimen son obligatorios');
  const repetido = await db.get(
    'SELECT c.id FROM companies c JOIN company_users cu ON cu.company_id = c.id WHERE cu.user_id = ? AND c.rfc = ?', [userId, rfcLimpio]);
  if (repetido) throw new Error(`El RFC ${rfcLimpio} ya está en su cartera`);
  if (!['sat', 'base', 'vacio'].includes(catalogo)) throw new Error('Opción de catálogo no válida');
  // El catálogo base del despacho usa códigos de 4-3-3; el del SAT, 3-2-4.
  const maskFinal = mask || (catalogo === 'base' ? '4-3-3' : '3-2-4');
  const year = Number(fiscalYear) || new Date().getFullYear();
  const companyId = await insert(db, 'companies', {
    legal_name: legalName, rfc: rfcLimpio, tax_regime: taxRegime, zip_code: zipCode || null, fiscal_address: fiscalAddress || null,
    currency: 'MXN', account_mask: maskFinal, fiscal_year: year, settings: JSON.stringify({}), is_demo: 0, is_active: 1,
    created_at: nowISO(), updated_at: nowISO(),
  });
  await insert(db, 'company_users', { company_id: companyId, user_id: userId, role: 'admin', created_at: nowISO() });
  for (let m = 1; m <= 12; m += 1) {
    await insert(db, 'periods', { company_id: companyId, year, month: m, status: m <= Number(periodosHasta) ? 'abierto' : 'pendiente',
      opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO() });
  }
  let cuentas = { creadas: 0 };
  if (catalogo === 'base') cuentas = await planCuentas.crearCatalogoBase(db, { companyId, userId, mask: maskFinal, ip: null });
  else if (catalogo === 'sat') {
    // El Anexo 24 viene en el repositorio: si aún no está importado, se carga aquí
    // para que un RFC nuevo nazca con el catálogo del SAT completo.
    await catalogoOficial.ensureOfficialSatCatalog(db);
    cuentas = await satCatalogo.crearCatalogoSat(db, { companyId, userId, mask: maskFinal });
  }
  await audit(db, { companyId, userId, entity: 'empresa', entityId: companyId, action: 'crear', after: { rfc: rfcLimpio, catalogo }, ip: null });
  return { companyId, rfc: rfcLimpio, mask: maskFinal, cuentas };
}

/* ------------------------ Archivar y reactivar ------------------------- */

export async function archivar(db, { companyId, userId }) {
  const esAdmin = await db.get("SELECT role FROM company_users WHERE company_id = ? AND user_id = ?", [companyId, userId]);
  if (!esAdmin || esAdmin.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede archivarlo'); e.status = 403; throw e; }
  await db.run('UPDATE companies SET archived_at = ?, is_active = 0, updated_at = ? WHERE id = ?', [nowISO(), nowISO(), companyId]);
  await audit(db, { companyId, userId, entity: 'empresa', entityId: companyId, action: 'archivar', after: { archivado: true }, ip: null });
  return { companyId, archivado: true };
}

export async function reactivar(db, { companyId, userId }) {
  const esAdmin = await db.get("SELECT role FROM company_users WHERE company_id = ? AND user_id = ?", [companyId, userId]);
  if (!esAdmin || esAdmin.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede reactivarlo'); e.status = 403; throw e; }
  await db.run('UPDATE companies SET archived_at = NULL, is_active = 1, updated_at = ? WHERE id = ?', [nowISO(), companyId]);
  await audit(db, { companyId, userId, entity: 'empresa', entityId: companyId, action: 'reactivar', after: { archivado: false }, ip: null });
  return { companyId, archivado: false };
}

/* ------------------------ Eliminación definitiva ----------------------- */

export async function solicitarEliminacion(db, { companyId, userId, confirmacion }) {
  const fila = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  if (!fila || fila.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede eliminar definitivamente'); e.status = 403; throw e; }
  const c = await db.get('SELECT * FROM companies WHERE id = ?', [companyId]);
  if (!c) throw new Error('RFC no encontrado');
  if (String(confirmacion || '').toUpperCase() !== c.rfc) throw new Error('Escriba el RFC tal como aparece para confirmar la eliminación');
  if (c.delete_requested_at) throw new Error('La eliminación ya estaba solicitada');

  // Respaldo obligatorio antes de cualquier borrado: ZIP con el JSON completo
  // de la empresa y el XML de todos sus CFDI.
  const respaldo = await backupCompany(db, companyId, { byUserId: userId });
  const { data: json } = await readFile(db, respaldo.fileId);
  const xmls = await db.all("SELECT id, name FROM files WHERE company_id = ? AND kind = 'xml'", [companyId]);
  const entries = [{ name: `respaldo-${c.rfc}.json`, data: json }];
  for (const f of xmls) {
    try {
      const { data } = await readFile(db, f.id);
      entries.push({ name: `cfdi/${f.name}`, data });
    } catch { /* archivo ausente: se omite del ZIP */ }
  }
  const zip = buildZip(entries);
  const zipId = await saveFile(db, { companyId, kind: 'backup', name: `respaldo-${c.rfc}.zip`, mime: 'application/zip', data: zip, userId });
  const until = addDays(DIAS_ELIMINACION);
  await db.run('UPDATE companies SET delete_requested_at = ?, delete_requested_by = ?, delete_after = ?, is_active = 0, archived_at = COALESCE(archived_at, ?), updated_at = ? WHERE id = ?',
    [nowISO(), userId, until, nowISO(), nowISO(), companyId]);
  // La bitácora de la eliminación se guarda sin company_id: así sobrevive al
  // borrado en cascada y queda constancia de quién la pidió y cuándo.
  await audit(db, { companyId: null, userId, entity: 'empresa', entityId: companyId, action: 'eliminar_solicitado',
    after: { rfc: c.rfc, respaldo: zipId, json: respaldo.fileId, cfdis: xmls.length, purga: until }, ip: null });
  return { companyId, rfc: c.rfc, respaldo_file_id: zipId, respaldo_bytes: zip.length, cfdis_en_respaldo: xmls.length, purga: until, cancelable_hasta: until };
}

export async function cancelarEliminacion(db, { companyId, userId }) {
  const fila = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  if (!fila || fila.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede cancelar la eliminación'); e.status = 403; throw e; }
  const c = await db.get('SELECT * FROM companies WHERE id = ?', [companyId]);
  if (!c || !c.delete_requested_at) throw new Error('No hay eliminación pendiente');
  await db.run('UPDATE companies SET delete_requested_at = NULL, delete_requested_by = NULL, delete_after = NULL, is_active = 1, archived_at = NULL, updated_at = ? WHERE id = ?', [nowISO(), companyId]);
  await audit(db, { companyId: null, userId, entity: 'empresa', entityId: companyId, action: 'eliminar_cancelado', after: { rfc: c.rfc }, ip: null });
  return { companyId, cancelada: true };
}

/** Tablas con company_id que se purgan al ejecutar la eliminación. */
export async function tablasPorEmpresa(db) {
  const { TABLES } = await import('../db/schema.js');
  // La bitácora y los archivos no se borran con el barrido: los archivos se
  // eliminan uno por uno con su objeto de almacenamiento y la bitácora se
  // conserva para saber quién pidió la eliminación.
  const fuera = new Set(['companies', 'audit_log', 'files']);
  return TABLES.filter((t) => !fuera.has(t.name) && (t.cols || []).some((c) => c.name === 'company_id')).map((t) => t.name);
}

export async function ejecutarEliminaciones(db, { fecha = hoy() } = {}) {
  const pendientes = await db.all('SELECT * FROM companies WHERE delete_requested_at IS NOT NULL AND delete_after <= ?', [fecha]);
  const hechas = [];
  for (const c of pendientes) {
    const archivos = await db.all('SELECT id FROM files WHERE company_id = ?', [c.id]);
    for (const f of archivos) {
      try { await deleteFile(db, f.id); } catch { /* el objeto ya no estaba */ }
    }
    const tablas = await tablasPorEmpresa(db);
    for (const t of tablas) {
      // storage/tenant por empresa
      await db.run(`DELETE FROM ${t} WHERE company_id = ?`, [c.id]);
    }
    await db.run('DELETE FROM company_users WHERE company_id = ?', [c.id]);
    await db.run('DELETE FROM periods WHERE company_id = ?', [c.id]);
    await db.run('DELETE FROM companies WHERE id = ?', [c.id]);
    await audit(db, { companyId: null, userId: c.delete_requested_by, entity: 'empresa', entityId: c.id, action: 'eliminado_definitivo', after: { rfc: c.rfc }, ip: null });
    hechas.push({ companyId: c.id, rfc: c.rfc });
  }
  return { fecha, eliminadas: hechas };
}

/* ------------------------------- Equipo -------------------------------- */

export async function listarEquipo(db, companyId) {
  return db.all(
    `SELECT cu.user_id, u.email, u.name, cu.role, cu.created_at FROM company_users cu JOIN users u ON u.id = cu.user_id
      WHERE cu.company_id = ? ORDER BY cu.role, u.name`, [companyId]);
}

export async function invitarColaborador(db, { companyId, actorId, email, role = 'auxiliar', name = null }) {
  if (!ROLES.includes(role)) throw new Error('Rol no válido');
  const actor = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, actorId]);
  if (!actor || actor.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede invitar colaboradores'); e.status = 403; throw e; }
  if (role === 'admin') throw new Error('Para transferir el RFC use la invitación de administrador');
  const correo = String(email || '').toLowerCase().trim();
  const usuario = await db.get('SELECT id, name FROM users WHERE email = ?', [correo]);
  if (usuario) {
    const ya = await db.get('SELECT user_id FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, usuario.id]);
    if (ya) throw new Error('Ese usuario ya tiene acceso a este RFC');
    await insert(db, 'company_users', { company_id: companyId, user_id: usuario.id, role, created_at: nowISO() });
    await audit(db, { companyId, userId: actorId, entity: 'empresa', entityId: companyId, action: 'invitar_colaborador', after: { email: correo, role }, ip: null });
    return { modo: 'acceso_directo', userId: usuario.id, email: correo, role };
  }
  const inv = await createInvitation(db, { email: correo, name, companyId, role, createdBy: actorId });
  return { modo: 'invitacion', token: inv.token, vence: inv.expiresAt, email: correo, role };
}

export async function aceptarInvitacion(db, { token, password, name }) {
  return acceptInvitation(db, { token, password, name });
}

export async function quitarColaborador(db, { companyId, actorId, userId }) {
  const actor = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, actorId]);
  if (!actor || actor.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede quitar accesos'); e.status = 403; throw e; }
  const destino = await db.get('SELECT role, user_id FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  if (!destino) throw new Error('El usuario no tiene acceso a este RFC');
  if (destino.role === 'admin') {
    const admins = await db.get("SELECT COUNT(*) AS n FROM company_users WHERE company_id = ? AND role = 'admin'", [companyId]);
    if (Number(admins.n) <= 1) throw new Error('El RFC no puede quedarse sin administrador: primero invite a otro');
  }
  await db.run('DELETE FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  await audit(db, { companyId, userId: actorId, entity: 'empresa', entityId: companyId, action: 'quitar_colaborador', after: { user_id: userId }, ip: null });
  return { companyId, userId, quitado: true };
}

/* ---------------------- Transferir a otra cuenta ----------------------- */

export async function invitarAdministrador(db, { companyId, actorId, email }) {
  const actor = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, actorId]);
  if (!actor || actor.role !== 'admin') { const e = new Error('Sólo el administrador del RFC puede transferirlo'); e.status = 403; throw e; }
  const correo = String(email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Error('Correo inválido');
  const usuario = await db.get('SELECT id FROM users WHERE email = ?', [correo]);
  if (usuario) {
    const ya = await db.get('SELECT user_id FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, usuario.id]);
    if (ya) throw new Error('Ese usuario ya es parte del RFC');
    await insert(db, 'company_users', { company_id: companyId, user_id: usuario.id, role: 'admin', created_at: nowISO() });
    await audit(db, { companyId, userId: actorId, entity: 'empresa', entityId: companyId, action: 'transferir_administrador', after: { email: correo }, ip: null });
    return { modo: 'acceso_directo', email: correo, role: 'admin' };
  }
  const inv = await createInvitation(db, { email: correo, companyId, role: 'admin', createdBy: actorId });
  await audit(db, { companyId, userId: actorId, entity: 'empresa', entityId: companyId, action: 'transferir_invitacion', after: { email: correo }, ip: null });
  return { modo: 'invitacion', token: inv.token, vence: inv.expiresAt, email: correo, role: 'admin' };
}

export async function salirDelRfc(db, { companyId, userId }) {
  const fila = await db.get('SELECT role FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  if (!fila) throw new Error('No tiene acceso a este RFC');
  if (fila.role === 'admin') {
    const admins = await db.get("SELECT COUNT(*) AS n FROM company_users WHERE company_id = ? AND role = 'admin'", [companyId]);
    if (Number(admins.n) <= 1) throw new Error('Usted es el único administrador: invite primero al nuevo administrador');
  }
  await db.run('DELETE FROM company_users WHERE company_id = ? AND user_id = ?', [companyId, userId]);
  await audit(db, { companyId, userId, entity: 'empresa', entityId: companyId, action: 'salir', ip: null });
  return { companyId, salida: true };
}
