/**
 * URL firmada para carga directa (archivos de más de 4.5 MB en Vercel).
 * No se llama a la red: se verifica la firma en la cadena de consulta.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.S3_ENDPOINT = 'https://s3.ejemplo.mx';
process.env.S3_BUCKET = 'documentos';
process.env.S3_REGION = 'us-east-1';

const { presignPut } = await import('../src/core/s3.js');

test('con sólo token no se puede firmar: se informa en vez de fingir', () => {
  delete process.env.S3_ACCESS_KEY;
  delete process.env.S3_SECRET_KEY;
  process.env.S3_TOKEN = 'token-de-servicio';
  const r = presignPut({ key: '1/directo/a.zip' });
  assert.equal(r.supported, false);
  assert.match(r.reason, /S3_ACCESS_KEY/);
});

test('con credenciales devuelve una URL de PUT firmada y con caducidad', () => {
  delete process.env.S3_TOKEN;
  process.env.S3_ACCESS_KEY = 'AKIAFICTICIA';
  process.env.S3_SECRET_KEY = 'clave-secreta-ficticia';
  const r = presignPut({ key: '7/directo/paquete.zip', mime: 'application/zip', expires: 600 });
  assert.equal(r.supported, true);
  assert.equal(r.method, 'PUT');
  const u = new URL(r.url);
  assert.equal(u.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '600');
  assert.match(u.searchParams.get('X-Amz-Credential'), /^AKIAFICTICIA\/\d{8}\/us-east-1\/s3\/aws4_request$/);
  assert.match(u.searchParams.get('X-Amz-Signature'), /^[0-9a-f]{64}$/);
  assert.ok(u.pathname.endsWith('/documentos/7/directo/paquete.zip'), u.pathname);
  assert.deepEqual(r.headers, { 'Content-Type': 'application/zip' });
});

test('la firma cambia si cambia la ruta', () => {
  const a = new URL(presignPut({ key: '7/directo/a.zip' }).url).searchParams.get('X-Amz-Signature');
  const b = new URL(presignPut({ key: '7/directo/b.zip' }).url).searchParams.get('X-Amz-Signature');
  assert.notEqual(a, b);
});
