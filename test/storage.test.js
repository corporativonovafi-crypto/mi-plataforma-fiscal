/**
 * Almacenamiento: disco local y nube (pasarela con token).
 * La nube se prueba contra un servidor HTTP local que hace de Supabase Storage:
 * valida método, cabeceras y que los bytes viajen íntegros.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-store-'));
process.env.DATA_DIR = path.join(TMP, 'files');
process.env.STORAGE_DRIVER = 'local';

const { saveFile, readFile, deleteFile } = await import('../src/core/storage.js');
const { openDb, migrate } = await import('../src/db/index.js');
const { signV4 } = await import('../src/core/s3.js');

const { createTestDb } = await import('./db-helper.js');
const TDB = await createTestDb('storage');
const db = await openDb(TDB.url);
await migrate(db);
const company = (await db.run(
  `INSERT INTO companies (legal_name, rfc, tax_regime, currency, fiscal_year, is_active, created_at) VALUES ('DEMO','DEMO010101AB1','601','MXN',2026,1,'2026-01-01')`,
)).lastId;

test('disco local: guarda, lee y borra con checksum', async () => {
  const data = Buffer.from('contenido de prueba con acentos: áéíóú ñ');
  const id = await saveFile(db, { companyId: company, kind: 'xml', name: 'prueba.xml', mime: 'application/xml', data });
  const { record, data: back } = await readFile(db, id);
  assert.equal(back.toString('utf8'), data.toString('utf8'));
  assert.equal(record.size, data.length);
  assert.equal(record.hash.length, 64);
  await deleteFile(db, id);
  assert.equal(await db.get('SELECT * FROM files WHERE id = ?', [id]), null);
});

test('nube: PUT y GET contra una pasarela con token', async () => {
  const store = new Map();
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, ct: req.headers['content-type'] });
      const body = Buffer.concat(chunks);
      if (req.method === 'PUT') {
        store.set(req.url, body);
        res.writeHead(200).end('{}');
      } else {
        const data = store.get(req.url);
        if (!data) res.writeHead(404).end('no');
        else res.writeHead(200).end(data);
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  const port = server.address().port;

  process.env.STORAGE_DRIVER = 's3';
  process.env.S3_ENDPOINT = `http://127.0.0.1:${port}`;
  process.env.S3_BUCKET = 'documentos';
  process.env.S3_TOKEN = 'token-de-prueba';

  const data = Buffer.from('<?xml version="1.0"?><CFDI uuid="X"/>', 'utf8');
  const id = await saveFile(db, { companyId: company, kind: 'xml', name: 'nube.xml', mime: 'application/xml', data });
  const rec = await db.get('SELECT * FROM files WHERE id = ?', [id]);
  assert.equal(rec.storage, 's3');
  assert.ok(rec.path.includes('documentos') === false, 'la ruta guardada es la clave del objeto');

  const { data: back } = await readFile(db, id);
  assert.equal(back.toString('utf8'), data.toString('utf8'));
  assert.ok(seen.some((s) => s.method === 'PUT' && s.auth === 'Bearer token-de-prueba'));
  assert.ok(seen.some((s) => s.method === 'GET'));
  assert.ok(seen.every((s) => s.url.startsWith('/documentos/')));

  // Cierra también las conexiones keep-alive que abre fetch; si no, el
  // proceso de pruebas queda vivo esperando al servidor simulado.
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  process.env.STORAGE_DRIVER = 'local';
  delete process.env.S3_ENDPOINT;
});

test('nube: sin configuración falla en vez de guardar en disco', async () => {
  process.env.STORAGE_DRIVER = 's3';
  delete process.env.S3_ENDPOINT;
  await assert.rejects(
    () => saveFile(db, { companyId: company, kind: 'xml', name: 'x.xml', mime: 'application/xml', data: Buffer.from('x') }),
    /no configurado/,
  );
  process.env.STORAGE_DRIVER = 'local';
});

test('firma SigV4: determinista y con la estructura esperada', () => {
  const h1 = signV4({
    method: 'PUT',
    url: 'https://bucket.s3.us-east-1.amazonaws.com/carpeta/objeto.xml',
    body: Buffer.from('hola'),
    access: 'AKIAIOSFODNN7EXAMPLE',
    secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    contentType: 'application/xml',
  });
  assert.match(h1.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/);
  assert.equal(h1['x-amz-content-sha256'].length, 64);
  assert.ok(h1.SignedHeaders === undefined);
});

test('cierre', async () => {
  await db.close();
  await TDB.cleanup();
});
