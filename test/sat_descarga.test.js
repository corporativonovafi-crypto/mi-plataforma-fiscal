/**
 * Descarga masiva: lectura de las respuestas del SAT (solicitud y verificación)
 * e importación del paquete ZIP sin duplicar UUID.
 * La llamada real al SAT se prueba desde la pantalla con la e.firma del usuario.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { parseRespuestaSolicitud, parseRespuestaVerificacion, importarPaquete } from '../src/domain/sat/descarga.js';

let db; let T; let empresa; let company; let userId;

test('preparación', async () => {
  T = await createTestDb('sat_descarga');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'descarga@ficticio.mx', password: 'Descarga.Ficticia.2026' });
  empresa = S.companyId; userId = S.userId;
  company = await db.get('SELECT * FROM companies WHERE id = ?', [empresa]);
  console.log(`  motor: ${engineLabel()}`);
});

test('respuesta de la solicitud: con IdSolicitud es aceptada; sin él, se reporta el mensaje del SAT', () => {
  const ok = parseRespuestaSolicitud('<SolicitaDescargaRecibidosResult><IdSolicitud>abc-123</IdSolicitud><CodEstatus>5000</CodEstatus><Mensaje>Solicitud Aceptada</Mensaje></SolicitaDescargaRecibidosResult>');
  assert.equal(ok.ok, true);
  assert.equal(ok.id, 'abc-123');
  assert.equal(ok.codigo, '5000');
  assert.equal(ok.mensaje, 'Solicitud Aceptada');
  const rechazo = parseRespuestaSolicitud('<SolicitaDescargaRecibidosResult><CodEstatus>5011</CodEstatus><Mensaje>Error en la firma</Mensaje></SolicitaDescargaRecibidosResult>');
  assert.equal(rechazo.ok, false);
  assert.equal(rechazo.mensaje, 'Error en la firma');
});

test('respuesta de la verificación: estado 3 con dos paquetes; estados 1, 4 y 5 se traducen', () => {
  const xml = '<VerificaSolicitudDescargaResult EstadoSolicitud="3" CodEstatus="5000" Mensaje="Solicitud terminada" NumeroCFDIs="2"><IdsPaquetes><string>paq-uno</string><string>paq-dos</string></IdsPaquetes></VerificaSolicitudDescargaResult>';
  const v = parseRespuestaVerificacion(xml);
  assert.equal(v.estado_sat, 3);
  assert.equal(v.estado, 'terminada');
  assert.equal(v.numero_cfdis, 2);
  assert.deepEqual(v.paquetes, ['paq-uno', 'paq-dos']);
  assert.equal(parseRespuestaVerificacion('<X EstadoSolicitud="1"/>').estado, 'aceptada');
  assert.equal(parseRespuestaVerificacion('<X EstadoSolicitud="4"/>').estado, 'error');
  assert.equal(parseRespuestaVerificacion('<X EstadoSolicitud="5"/>').estado, 'rechazada');
  assert.equal(parseRespuestaVerificacion('<X EstadoSolicitud="9"/>').estado, 'desconocido');
});

test('el paquete del SAT se importa una sola vez: el segundo intento no duplica UUID', async () => {
  const zip = fs.readFileSync(path.join(process.cwd(), 'fixtures', 'paquete_cfdi.zip'));
  const r1 = await importarPaquete(db, { companyId: empresa, company, userId, buffer: zip, nombre: 'paquete-uno.zip' });
  assert.ok(r1.total > 0, 'el paquete trae XML');
  assert.equal(r1.nuevos, r1.total, `todos nuevos: ${JSON.stringify(r1)}`);
  const antes = await db.get('SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ?', [empresa]);
  const r2 = await importarPaquete(db, { companyId: empresa, company, userId, buffer: zip, nombre: 'paquete-uno.zip' });
  assert.equal(r2.nuevos, 0);
  assert.equal(r2.duplicados, r1.total, 'todos contados como duplicados');
  const despues = await db.get('SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ?', [empresa]);
  assert.equal(Number(despues.n), Number(antes.n), 'no se duplicó ningún CFDI');
  const uuids = await db.all('SELECT uuid, COUNT(*) AS n FROM cfdi WHERE company_id = ? GROUP BY uuid HAVING COUNT(*) > 1', [empresa]);
  assert.equal(uuids.length, 0, 'ningún UUID repetido');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
