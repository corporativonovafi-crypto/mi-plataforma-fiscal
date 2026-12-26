/**
 * Cartera de clientes: 3 RFC en una cuenta, aislamiento, archivar, eliminar
 * con respaldo y cancelación, equipo por RFC y transferencia.
 */

process.env.APP_SECRET = process.env.APP_SECRET || 'secreto-ficticio-de-pruebas-2026-CLIENTES';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { createUser, requireCompanyAccess } from '../src/core/security.js';
import * as clientes from '../src/domain/clientes.js';

let db; let T; let contador; let otro;

test('preparación', async () => {
  T = await createTestDb('clientes');
  db = await openDb(T.url);
  await migrate(db);
  contador = await createUser(db, { email: 'contador@ficticio.mx', name: 'Contador Ficticio', password: 'Contador.Ficticio.2026' });
  otro = await createUser(db, { email: 'otro@ficticio.mx', name: 'Otro Usuario Ficticio', password: 'Otro.Usuario.2026' });
  console.log(`  motor: ${engineLabel()}`);
});

test('tres RFC en una cuenta: cada uno con su catálogo y sus periodos, sin RFC repetido', async () => {
  console.log('  prueba');
  const a = await clientes.crearRfc(db, { userId: contador, rfc: 'XAXX010101000', legalName: 'EMPRESA UNO FICTICIA, S.A. DE C.V.', taxRegime: '601', fiscalYear: 2026, catalogo: 'base' });
  const b = await clientes.crearRfc(db, { userId: contador, rfc: 'XAXX010101001', legalName: 'EMPRESA DOS FICTICIA, S.A. DE C.V.', taxRegime: '605', fiscalYear: 2026, catalogo: 'base' });
  const c = await clientes.crearRfc(db, { userId: contador, rfc: 'XAXX010101002', legalName: 'EMPRESA TRES FICTICIA, S.C.', taxRegime: '603', fiscalYear: 2026, catalogo: 'vacio' });
  assert.ok(a.companyId && b.companyId && c.companyId);
  const cuentasA = await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [a.companyId]);
  const cuentasB = await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [b.companyId]);
  const cuentasC = await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [c.companyId]);
  assert.ok(Number(cuentasA.n) > 10, `catálogo base: ${cuentasA.n}`);
  assert.ok(Number(cuentasB.n) > 10 && Number(cuentasC.n) === 0, 'base carga cuentas; vacío no');
  const periodos = await db.all('SELECT month, status FROM periods WHERE company_id = ? ORDER BY month', [b.companyId]);
  assert.equal(periodos.length, 12);
  assert.equal(periodos[0].status, 'abierto');
  await assert.rejects(() => clientes.crearRfc(db, { userId: contador, rfc: 'XAXX010101000', legalName: 'REPETIDA', taxRegime: '601' }), /ya está en su cartera/);
  await assert.rejects(() => clientes.crearRfc(db, { userId: contador, rfc: 'ABC', legalName: 'MALA', taxRegime: '601' }), /formato válido/);
  // Una póliza en borrador y un CFDI sin contabilizar en el RFC uno se ven en la cartera.
  await insert(db, 'cfdi', { company_id: a.companyId, uuid: 'CART-1', version: '4.0', type: 'I', fecha: '2026-02-01T10:00:00', subtotal: 10000,
    iva_trasladado: 1600, total: 11600, moneda: 'MXN', is_issued: 1, rfc_emisor: 'XAXX010101000', nombre_emisor: 'EMPRESA UNO FICTICIA',
    rfc_receptor: 'CLIE010101CC3', nombre_receptor: 'CLIENTE FICTICIO', estado_sat: 'vigente', estado_contable: 'sin_contabilizar', created_at: nowISO(), updated_at: nowISO() });
  const cartera = await clientes.listarClientes(db, contador);
  assert.equal(cartera.length, 3);
  assert.equal(cartera.find((x) => x.id === a.companyId).cfdi_sin_contabilizar, 1);
  assert.equal(cartera.find((x) => x.id === b.companyId).cfdi_sin_contabilizar, 0);
});

test('aislamiento: otro usuario no ve ningún RFC y no puede entrar aunque adivine el número', async () => {
  const cartera = await clientes.listarClientes(db, contador);
  const carteraOtro = await clientes.listarClientes(db, otro);
  assert.equal(carteraOtro.length, 0);
  const uno = cartera[0];
  await assert.rejects(() => requireCompanyAccess(db, { id: otro }, uno.id, 'consultar'), /Sin acceso/);
  const cuentas = await db.all('SELECT DISTINCT company_id FROM accounts WHERE company_id = ?', [uno.id]);
  assert.equal(cuentas.length, 1, 'las cuentas de un RFC no aparecen en otro');
});

test('archivar y reactivar: sale de la lista activa sin perder datos', async () => {
  const [uno] = await clientes.listarClientes(db, contador);
  await assert.rejects(() => clientes.archivar(db, { companyId: uno.id, userId: otro }), /Sólo el administrador/);
  await clientes.archivar(db, { companyId: uno.id, userId: contador });
  assert.equal((await clientes.listarClientes(db, contador)).length, 2);
  const conArchivados = await clientes.listarClientes(db, contador, { incluirArchivados: true });
  assert.equal(conArchivados.length, 3);
  assert.equal(conArchivados.find((x) => x.id === uno.id).archivado, true);
  // Los datos siguen ahí.
  const cuentas = await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [uno.id]);
  assert.ok(Number(cuentas.n) > 0);
  await clientes.reactivar(db, { companyId: uno.id, userId: contador });
  assert.equal((await clientes.listarClientes(db, contador)).length, 3);
});

test('eliminar definitivamente: respaldo, confirmación con el RFC, 30 días y cancelación', async () => {
  const cartera = await clientes.listarClientes(db, contador);
  const objetivo = cartera.find((x) => x.rfc === 'XAXX010101002');
  await assert.rejects(() => clientes.solicitarEliminacion(db, { companyId: objetivo.id, userId: contador, confirmacion: 'NO' }), /Escriba el RFC/);
  const r = await clientes.solicitarEliminacion(db, { companyId: objetivo.id, userId: contador, confirmacion: 'XAXX010101002' });
  assert.ok(r.respaldo_bytes > 0);
  const respaldo = await db.get('SELECT name, kind, company_id FROM files WHERE id = ?', [r.respaldo_file_id]);
  assert.equal(respaldo.kind, 'backup');
  assert.match(respaldo.name, /respaldo-XAXX010101002\.zip/);
  // Queda oculto y marcado como eliminación pendiente.
  assert.equal((await clientes.listarClientes(db, contador)).length, 2);
  // Antes de los 30 días no se purga nada.
  const antes = await clientes.ejecutarEliminaciones(db, { fecha: new Date().toISOString().slice(0, 10) });
  assert.equal(antes.eliminadas.length, 0);
  // Se cancela y vuelve.
  await clientes.cancelarEliminacion(db, { companyId: objetivo.id, userId: contador });
  assert.equal((await clientes.listarClientes(db, contador)).length, 3);
  // Se vuelve a pedir y esta vez se ejecuta ya pasados los 30 días.
  const r2 = await clientes.solicitarEliminacion(db, { companyId: objetivo.id, userId: contador, confirmacion: 'XAXX010101002' });
  const despues = new Date(Date.now() + 31 * 86400000).toISOString().slice(0, 10);
  const hechas = await clientes.ejecutarEliminaciones(db, { fecha: despues });
  assert.equal(hechas.eliminadas.length, 1);
  assert.equal(await db.get('SELECT id FROM companies WHERE id = ?', [objetivo.id]), null);
  const sobrantes = await db.get('SELECT COUNT(*) AS n FROM company_users WHERE company_id = ?', [objetivo.id]);
  assert.equal(Number(sobrantes.n), 0);
  const bitacora = await db.all("SELECT action FROM audit_log WHERE entity = 'empresa' AND entity_id = ? ORDER BY id", [String(objetivo.id)]);
  assert.ok(bitacora.some((b) => b.action === 'eliminar_solicitado'));
  assert.ok(bitacora.some((b) => b.action === 'eliminar_cancelado'));
  assert.ok(bitacora.some((b) => b.action === 'eliminado_definitivo'));
  assert.ok(r2.purga);
});

test('equipo por RFC: un auxiliar invitado ve sólo el RFC donde fue invitado', async () => {
  const cartera = await clientes.listarClientes(db, contador);
  const [uno, dos] = cartera;
  await assert.rejects(() => clientes.invitarColaborador(db, { companyId: uno.id, actorId: otro, email: 'otro@ficticio.mx', role: 'auxiliar' }), /Sólo el administrador/);
  const inv = await clientes.invitarColaborador(db, { companyId: uno.id, actorId: contador, email: 'otro@ficticio.mx', role: 'auxiliar' });
  assert.equal(inv.modo, 'acceso_directo');
  const suya = await clientes.listarClientes(db, otro);
  assert.equal(suya.length, 1);
  assert.equal(suya[0].id, uno.id);
  await assert.rejects(() => requireCompanyAccess(db, { id: otro }, dos.id, 'consultar'), /Sin acceso/);
  // Con rol auxiliar no puede administrar el RFC.
  await assert.rejects(() => clientes.archivar(db, { companyId: uno.id, userId: otro }), /Sólo el administrador/);
  const equipo = await clientes.listarEquipo(db, uno.id);
  assert.equal(equipo.length, 2);
  await clientes.quitarColaborador(db, { companyId: uno.id, actorId: contador, userId: otro });
  assert.equal((await clientes.listarClientes(db, otro)).length, 0);
  // El último administrador no puede quitarse solo.
  await assert.rejects(() => clientes.salirDelRfc(db, { companyId: uno.id, userId: contador }), /único administrador/);
});

test('transferir el RFC: se invita al nuevo administrador y sólo después el anterior puede salir', async () => {
  const [uno] = await clientes.listarClientes(db, contador);
  const nuevo = await createUser(db, { email: 'nuevo@ficticio.mx', name: 'Nuevo Contador Ficticio', password: 'Nuevo.Contador.2026' });
  const inv = await clientes.invitarAdministrador(db, { companyId: uno.id, actorId: contador, email: 'nuevo@ficticio.mx' });
  assert.equal(inv.role, 'admin');
  const suya = await clientes.listarClientes(db, nuevo);
  assert.equal(suya.length, 1);
  // Invitación para alguien que aún no tiene cuenta.
  const inv2 = await clientes.invitarAdministrador(db, { companyId: uno.id, actorId: contador, email: 'futura@ficticio.mx' });
  assert.equal(inv2.modo, 'invitacion');
  const acep = await clientes.aceptarInvitacion(db, { token: inv2.token, password: 'Futura.Contadora.2026', name: 'Futura Contadora' });
  assert.ok(acep.userId);
  // Ahora sí: el administrador original puede salir.
  await clientes.salirDelRfc(db, { companyId: uno.id, userId: contador });
  const suCartera = await clientes.listarClientes(db, contador);
  assert.ok(!suCartera.some((x) => x.id === uno.id), 'ya no ve el RFC transferido');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
