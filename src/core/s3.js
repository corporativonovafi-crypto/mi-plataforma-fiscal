/**
 * Almacenamiento en la nube.
 *
 * Dos modos, elegidos por variables de entorno:
 *
 * 1. Supabase Storage (o cualquier pasarela con token):
 *      S3_ENDPOINT=https://<proyecto>.supabase.co/storage/v1/object
 *      S3_BUCKET=documentos
 *      S3_TOKEN=<service_role>
 *    Usa PUT/GET con `Authorization: Bearer`. Es el camino probado.
 *
 * 2. S3 compatible con firma AWS (AWS S3, R2, MinIO):
 *      S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY
 *    Firma SigV4 implementada aquí; no se ha probado contra un bucket real
 *    porque este entorno no tiene credenciales.
 *
 * Si no hay configuración, falla con un mensaje explícito: nunca cae de vuelta
 * a disco, porque eso cambiaría el destino declarado por el usuario.
 */

import crypto from 'node:crypto';

const sha256hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function cfg() {
  const endpoint = (process.env.S3_ENDPOINT || '').replace(/\/$/, '');
  const bucket = process.env.S3_BUCKET || '';
  const token = process.env.S3_TOKEN || '';
  const access = process.env.S3_ACCESS_KEY || '';
  const secret = process.env.S3_SECRET_KEY || '';
  const region = process.env.S3_REGION || 'us-east-1';
  if (!endpoint || !bucket) throw new Error('Almacenamiento en la nube no configurado: defina S3_ENDPOINT y S3_BUCKET (o use STORAGE_DRIVER=local).');
  return { endpoint, bucket, token, access, secret, region };
}

/** Firma SigV4 para S3. Devuelve las cabeceras necesarias. */
export function signV4({ method, url, body, access, secret, region, contentType }) {
  const u = new URL(url);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body || '');

  const headers = {
    host: u.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headers['content-type'] = contentType;

  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers)
    .sort()
    .map((k) => `${k}:${headers[k]}\n`)
    .join('');
  const canonicalUri = u.pathname.split('/').map(encodeURIComponent).join('/').replace(/%2F/g, '/');
  const canonicalQuery = [...u.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${access}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

const objectUrl = (c, key) => (c.token ? `${c.endpoint}/${c.bucket}/${key.split('/').map(encodeURIComponent).join('/')}` : `${c.endpoint}/${c.bucket}/${key}`);

export async function s3Put({ key, data, mime }) {
  const c = cfg();
  const url = objectUrl(c, key);
  let headers;
  if (c.token) {
    headers = { Authorization: `Bearer ${c.token}`, 'Content-Type': mime || 'application/octet-stream', 'x-upsert': 'true' };
  } else {
    headers = signV4({ method: 'PUT', url, body: data, access: c.access, secret: c.secret, region: c.region, contentType: mime || 'application/octet-stream' });
  }
  const res = await fetch(url, { method: 'PUT', headers, body: data });
  if (!res.ok) throw new Error(`No se pudo guardar en el almacén (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return key;
}

export async function s3Get(key) {
  const c = cfg();
  const url = objectUrl(c, key);
  let headers;
  if (c.token) headers = { Authorization: `Bearer ${c.token}` };
  else headers = signV4({ method: 'GET', url, body: '', access: c.access, secret: c.secret, region: c.region });
  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) throw new Error(`No se pudo leer del almacén (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * URL firmada para que el navegador suba el archivo directo al almacén.
 *
 * Con credenciales AWS (S3, R2, MinIO) se firma una URL de PUT con SigV4 en la
 * cadena de consulta. Con el modo Supabase por token no se puede firmar: se
 * devuelve `supported: false` y la interfaz lo explica, en vez de fingir una
 * carga directa que acabaría en el límite de 4.5 MB de Vercel.
 */
export function presignPut({ key, mime = 'application/octet-stream', expires = 900, method = 'PUT' }) {
  const c = cfg();
  if (!c.access || !c.secret) return { supported: false, reason: 'Faltan S3_ACCESS_KEY y S3_SECRET_KEY para firmar la URL.' };

  const u = new URL(objectUrl(c, key));
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${c.region}/s3/aws4_request`;
  const q = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.access}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.min(Math.max(Number(expires) || 900, 60), 604800)),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.entries(q)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .sort()
    .join('&');
  const canonicalUri = u.pathname.split('/').map(encodeURIComponent).join('/').replace(/%2F/g, '/');
  const canonicalRequest = [method, canonicalUri, canonicalQuery, `host:${u.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${c.secret}`, dateStamp);
  const kRegion = hmac(kDate, c.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    supported: true,
    method,
    url: `${u.origin}${u.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    headers: { 'Content-Type': mime },
    key,
    expires: Number(q['X-Amz-Expires']),
  };
}

/** Comprueba que el objeto exista en el almacén (tras la carga directa). */
export async function s3Head({ key }) {
  const c = cfg();
  const res = await fetch(objectUrl(c, key), {
    method: 'HEAD',
    headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
  });
  return { exists: res.ok, status: res.status, size: Number(res.headers.get('content-length') || 0) };
}

/** Borra un objeto del almacén. Devuelve true si ya no existe. */
export async function s3Delete({ key }) {
  const c = cfg();
  const firma = presignPut({ key, expires: 300, method: 'DELETE' });
  if (firma.supported) {
    const res = await fetch(firma.url, { method: 'DELETE' });
    return res.ok || res.status === 404;
  }
  const res = await fetch(objectUrl(c, key), {
    method: 'DELETE',
    headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
  });
  return res.ok || res.status === 404;
}
