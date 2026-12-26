/**
 * Descarga masiva con e.firma: guardado cifrado de la llave, firma RSA-SHA1 de
 * la solicitud y armado del sobre SOAP. La llamada real al SAT se prueba desde
 * la pantalla con la e.firma del contribuyente.
 */

process.env.APP_SECRET = process.env.APP_SECRET || 'secreto-ficticio-de-pruebas-2026-EFIRMA';

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { guardar, estado, cargar, firmarElemento } from '../src/domain/sat/efirma.js';
import { prepararFirmada, guardarSolicitudXml } from '../src/domain/sat/descarga.js';

let db; let T; let empresa; let userId; let par; let llaveDer;

test('preparación', async () => {
  T = await createTestDb('sat_efirma');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'efirma@ficticio.mx', password: 'Efirma.Ficticia.2026' });
  empresa = S.companyId; userId = S.userId;
  par = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  // Igual que un .key del SAT: PKCS#8 cifrado en DER.
  llaveDer = par.privateKey.export({ type: 'pkcs8', format: 'der', cipher: 'aes-256-cbc', passphrase: 'Clave.Ficticia.2026' });
  console.log(`  motor: ${engineLabel()}`);
});

test('la llave se guarda cifrada, no se devuelve y exige la contraseña correcta', async () => {
  console.log('  prueba');
  assert.equal((await estado(db, empresa)).configurada, false);
  const cer = fs.readFileSync('test/fixtures/ficticio.cer');
  await assert.rejects(() => guardar(db, { companyId: empresa, userId, cer, key: llaveDer, password: 'otra' }), /No se pudo abrir la llave/);
  const g = await guardar(db, { companyId: empresa, userId, cer, key: llaveDer, password: 'Clave.Ficticia.2026' });
  assert.equal(g.rfc, 'DEMO010101AB1');
  const fila = await db.get('SELECT key_cifrada, password_cifrada FROM sat_efirma WHERE company_id = ?', [empresa]);
  assert.ok(!String(fila.key_cifrada).includes('PRIVATE KEY') && fila.key_cifrada.length > 40, 'la llave queda cifrada');
  const e = await estado(db, empresa);
  assert.equal(e.configurada, true);
  assert.equal(e.rfc, 'DEMO010101AB1');
  const c = await cargar(db, empresa);
  assert.equal(c.password, 'Clave.Ficticia.2026');
  assert.ok(c.key.length > 1000);
});

test('la firma de la solicitud verifica con la llave pública (RSA-SHA1)', () => {
  const xml = '<des:solicitud RfcSolicitante="DEMO010101AB1" FechaInicial="2026-03-01T00:00:00"></des:solicitud>';
  const firma = firmarElemento(xml, { key: llaveDer, password: 'Clave.Ficticia.2026' });
  const signedInfo = /<SignedInfo[^>]*>[\s\S]*?<\/SignedInfo>/.exec(firma)[0];
  const valor = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(firma)[1];
  const ok = crypto.verify('RSA-SHA1', Buffer.from(signedInfo, 'utf8'), par.publicKey, Buffer.from(valor, 'base64'));
  assert.equal(ok, true, 'la firma verifica');
  // El digest corresponde al elemento firmado.
  const digest = /<DigestValue>([^<]+)<\/DigestValue>/.exec(firma)[1];
  assert.equal(digest, crypto.createHash('sha1').update(xml, 'utf8').digest('base64'));
});

test('prepararFirmada arma el sobre SOAP con RFC, fechas y firma, y se guarda para revisión', async () => {
  const r = await prepararFirmada(db, { companyId: empresa, company: { rfc: 'DEMO010101AB1' }, kind: 'recibidos',
    filters: { fechaInicial: '2026-03-01', fechaFinal: '2026-03-31' } });
  assert.match(r.sobre, /SolicitaDescargaRecibidos/);
  assert.match(r.sobre, /RfcSolicitante="DEMO010101AB1"/);
  assert.match(r.sobre, /FechaInicial="2026-03-01T00:00:00"/);
  assert.match(r.sobre, /FechaFinal="2026-03-31T23:59:59"/);
  assert.match(r.sobre, /<Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/);
  const g = await guardarSolicitudXml(db, { companyId: empresa, userId, kind: 'emitidos', filters: { fechaInicial: '2026-01-01', fechaFinal: '2026-01-31' }, company: { rfc: 'DEMO010101AB1' } });
  const job = await db.get('SELECT status, request_xml FROM sat_download_jobs WHERE id = ?', [g.jobId]);
  assert.equal(job.status, 'preparada');
  assert.match(job.request_xml, /SolicitaDescargaEmitidos/);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
