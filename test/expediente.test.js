/**
 * Bloque 3 · E1-c expediente mensual, enlaces SAT y E1-e Fonacot.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { registrar, revisarMes, pendientesDelAnio, mesAnterior, resumenAnual } from '../src/domain/expediente.js';
import { listar as enlacesListar, guardar as enlacesGuardar } from '../src/domain/enlaces.js';
import { registrar as fonacotRegistrar, listar as fonacotListar } from '../src/domain/fonacot.js';

let db; let T; let empresa; let userId;

test('preparación', async () => {
  T = await createTestDb('expediente');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'exped@ficticio.mx', password: 'Expediente.2026' });
  empresa = S.companyId; userId = S.userId;
  console.log(`  motor: ${engineLabel()}`);
});

test('E1-c · expediente del mes: faltantes, opinión negativa y cambio de régimen', async () => {
  console.log('  prueba');
  assert.equal(mesAnterior('2026-01'), '2025-12');
  assert.equal(mesAnterior('2026-03'), '2026-02');

  // Sólo la CSF de enero: faltan las tres opiniones.
  await registrar(db, { companyId: empresa, userId, periodo: '2026-01', tipo: 'csf', fecha: '2026-01-08',
    regimen: '601 · General de Ley Personas Morales', domicilio: 'Calle Ficticia 1, Col. Centro, CP 06000' });
  let r = await revisarMes(db, empresa, '2026-01');
  assert.equal(r.completo, false);
  assert.deepEqual(r.faltantes, ['opinion_sat', 'opinion_imss', 'opinion_infonavit']);
  assert.ok(r.alertas.some((a) => a.tipo === 'faltante'));
  assert.ok(r.alertas.some((a) => a.tipo === 'sin_pdf'));

  // Se completan las tres opiniones: SAT negativa.
  await registrar(db, { companyId: empresa, userId, periodo: '2026-01', tipo: 'opinion_sat', fecha: '2026-01-09', resultado: 'negativa' });
  await registrar(db, { companyId: empresa, userId, periodo: '2026-01', tipo: 'opinion_imss', fecha: '2026-01-09', resultado: 'positiva' });
  await registrar(db, { companyId: empresa, userId, periodo: '2026-01', tipo: 'opinion_infonavit', fecha: '2026-01-09', resultado: 'positiva' });
  r = await revisarMes(db, empresa, '2026-01');
  assert.equal(r.completo, true);
  assert.equal(r.alertas.filter((a) => a.tipo === 'negativa').length, 1);
  assert.match(r.alertas.find((a) => a.tipo === 'negativa').detalle, /opinion_sat/);

  // Febrero cambia de régimen y domicilio: dos alertas contra enero.
  await registrar(db, { companyId: empresa, userId, periodo: '2026-02', tipo: 'csf', fecha: '2026-02-06',
    regimen: '605 · Sueldos y Salarios', domicilio: 'Avenida Inventada 2, Col. Norte, CP 64000' });
  const r2 = await revisarMes(db, empresa, '2026-02');
  assert.ok(r2.alertas.some((a) => a.tipo === 'cambio_regimen' && a.detalle.includes('601') && a.detalle.includes('605')));
  assert.ok(r2.alertas.some((a) => a.tipo === 'cambio_domicilio'));

  // Reenviar el mismo tipo y mes reemplaza, no duplica.
  await registrar(db, { companyId: empresa, userId, periodo: '2026-02', tipo: 'opinion_sat', fecha: '2026-02-10', resultado: 'positiva' });
  await registrar(db, { companyId: empresa, userId, periodo: '2026-02', tipo: 'opinion_sat', fecha: '2026-02-11', resultado: 'positiva' });
  const n = await db.get("SELECT COUNT(*) AS n FROM expediente_docs WHERE company_id = ? AND periodo = '2026-02' AND tipo = 'opinion_sat'", [empresa]);
  assert.equal(Number(n.n), 1);

  // Pendientes del año: febrero incompleto (faltan IMSS e Infonavit).
  const pend = await pendientesDelAnio(db, empresa, '2026', '2026-03-01');
  assert.deepEqual(pend.map((p) => p.periodo), ['2026-02']);
  assert.deepEqual(pend[0].faltantes, ['opinion_imss', 'opinion_infonavit']);
});

test('vista anual del expediente: enero y febrero con documentos, los demás vacíos', async () => {
  const r = await resumenAnual(db, empresa, 2026);
  assert.equal(r.meses.length, 12);
  assert.equal(r.meses[0].completo, true, 'enero quedó completo');
  assert.equal(r.meses[1].completo, false, 'febrero incompleto');
  assert.equal(r.meses[11].documentos, 0, 'diciembre sin documentos');
  assert.equal(r.completos, 1);
});

test('Punto 10 · enlaces SAT se siembran una vez y se editan', async () => {
  const lista = await enlacesListar(db, empresa);
  assert.equal(lista.length, 8);
  await enlacesGuardar(db, empresa, { clave: 'buzon', titulo: 'Buzón (nuestro)', url: 'https://www.sat.gob.mx/buzon-ficticio', notas: 'enlace propio' });
  const l2 = await enlacesListar(db, empresa);
  assert.equal(l2.find((x) => x.clave === 'buzon').url, 'https://www.sat.gob.mx/buzon-ficticio');
  assert.equal(l2.length, 8, 'no se duplica al listar');
  await assert.rejects(() => enlacesGuardar(db, empresa, { clave: 'buzon', titulo: 'x', url: 'http://inseguro' }), /https/);
});

test('E1-e · Fonacot: descuento mayor al saldo genera aviso', async () => {
  await fonacotRegistrar(db, { companyId: empresa, trabajador: 'TRABAJADOR UNO FICTICIO', numero: 'FON-001', descuento: 150000, saldo: 450000, inicio: '2026-01-01' });
  await fonacotRegistrar(db, { companyId: empresa, trabajador: 'TRABAJADORA DOS FICTICIA', numero: 'FON-002', descuento: 120000, saldo: 90000, inicio: '2026-02-01' });
  await fonacotRegistrar(db, { companyId: empresa, trabajador: 'TRABAJADOR TRES FICTICIO', numero: 'FON-003', descuento: 100000, saldo: 0, estatus: 'liquidado' });
  const r = await fonacotListar(db, empresa);
  assert.equal(r.totales.activos, 2);
  assert.equal(r.totales.descuento_mensual, 270000);
  assert.equal(r.totales.saldo, 540000);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0], /TRABAJADORA DOS FICTICIA/);
});

test('Fonacot: liquidar deja el saldo en cero y ya no suma al descuento mensual', async () => {
  const { cambiarEstatus } = await import('../src/domain/fonacot.js');
  const antes = await fonacotListar(db, empresa);
  const [primero] = antes.creditos.filter((c) => c.estatus === 'activo');
  const r = await cambiarEstatus(db, { companyId: empresa, creditoId: primero.id, estatus: 'liquidado' });
  assert.equal(r.estatus, 'liquidado');
  assert.equal(r.saldo, 0);
  const despues = await fonacotListar(db, empresa);
  assert.equal(despues.totales.activos, antes.totales.activos - 1);
  assert.equal(despues.totales.descuento_mensual, antes.totales.descuento_mensual - Number(primero.descuento_mensual));
  await assert.rejects(() => cambiarEstatus(db, { companyId: empresa, creditoId: primero.id, estatus: 'volando' }), /Estatus no válido/);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
