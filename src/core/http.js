/**
 * Servidor HTTP mínimo: router, cuerpo JSON / formulario / multipart,
 * archivos estáticos y cookies. Sin dependencias.
 *
 * El multipart se parsea sobre Buffer (no sobre texto) para no corromper
 * XML, XLSX ni PDF en la carga.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
};

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/* ------------------------------- Router -------------------------------- */

export function createRouter() {
  const routes = [];
  const add = (method, pattern, handler) => {
    const keys = [];
    const regex = new RegExp(
      '^' +
        pattern
          .replace(/\/:([A-Za-z0-9_]+)/g, (_, k) => {
            keys.push(k);
            return '/([^/]+)';
          })
          .replace(/\//g, '\\/') +
        '/?$',
    );
    routes.push({ method, regex, keys, handler, pattern });
  };
  return {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    patch: (p, h) => add('PATCH', p, h),
    del: (p, h) => add('DELETE', p, h),
    routes,
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.regex.exec(pathname);
        if (m) {
          const params = {};
          r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
          return { route: r, params };
        }
      }
      return null;
    },
  };
}

/* -------------------------------- Cuerpo -------------------------------- */

function readBody(req, limitBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new HttpError(413, 'El archivo excede el límite permitido'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Parsea multipart/form-data sobre bytes. */
export function parseMultipart(buffer, boundary) {
  const fields = {};
  const files = [];
  const delim = Buffer.from(`--${boundary}`);
  let pos = buffer.indexOf(delim);
  while (pos !== -1) {
    const start = pos + delim.length;
    // "--" final del multipart
    if (buffer.slice(start, start + 2).toString() === '--') break;
    const next = buffer.indexOf(delim, start);
    if (next === -1) break;
    const part = buffer.slice(start, next);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const rawHeaders = part.slice(0, headerEnd).toString('utf8');
      // recorta el CRLF inicial y el final del bloque
      let data = part.slice(headerEnd + 4);
      if (data.slice(-2).toString() === '\r\n') data = data.slice(0, -2);
      const nameMatch = /name="([^"]*)"/i.exec(rawHeaders);
      const fileMatch = /filename="([^"]*)"/i.exec(rawHeaders);
      const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(rawHeaders);
      const name = nameMatch ? nameMatch[1] : '';
      if (fileMatch) {
        files.push({
          field: name,
          filename: fileMatch[1],
          contentType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
          data,
          size: data.length,
        });
      } else {
        fields[name] = data.toString('utf8');
      }
    }
    pos = next;
  }
  return { fields, files };
}

/**
 * Interpreta el cuerpo según content-type.
 * @returns {Promise<{body:object, files:Array, raw:Buffer}>}
 */
export async function readRequest(req) {
  const type = String(req.headers['content-type'] || '');
  if (req.method === 'GET' || req.method === 'HEAD') return { body: {}, files: [], raw: Buffer.alloc(0) };
  const raw = await readBody(req);
  if (type.includes('multipart/form-data')) {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type);
    if (!m) throw new HttpError(400, 'multipart sin boundary');
    const parsed = parseMultipart(raw, (m[1] || m[2]).trim());
    return { body: parsed.fields, files: parsed.files, raw };
  }
  if (type.includes('application/json')) {
    if (!raw.length) return { body: {}, files: [], raw };
    try {
      return { body: JSON.parse(raw.toString('utf8')), files: [], raw };
    } catch {
      throw new HttpError(400, 'JSON inválido');
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    const body = {};
    for (const [k, v] of new URLSearchParams(raw.toString('utf8'))) body[k] = v;
    return { body, files: [], raw };
  }
  if (type.includes('text/csv') || type.includes('text/plain') || type.includes('application/xml') || type.includes('text/xml')) {
    return { body: {}, files: [{ field: 'file', filename: 'subida', contentType: type, data: raw, size: raw.length }], raw };
  }
  return { body: {}, files: [], raw };
}

/* ------------------------------- Respuesta ------------------------------ */

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

export function sendFile(res, buffer, { filename, contentType } = {}) {
  const headers = {
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (filename) {
    headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  res.writeHead(200, headers);
  res.end(buffer);
}

export function sendHtml(res, html, status = 200) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html) });
  res.end(html);
}

/** Sirve un archivo estático dentro de `root`, evitando salir del directorio. */
export async function serveStatic(req, res, root, pathname) {
  const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  const target = path.resolve(root, rel || 'index.html');
  if (!target.startsWith(path.resolve(root))) {
    res.writeHead(403).end('Prohibido');
    return;
  }
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }
  if (stat.isDirectory()) {
    res.writeHead(302, { Location: `${pathname.replace(/\/$/, '')}/index.html` }).end();
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304).end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(fs.createReadStream(target), res);
}

/* ------------------------------ Seguridad ------------------------------- */

/**
 * Cabeceras de seguridad. La política de contenido permite sólo recursos
 * propios (sin CDNs): la aplicación no carga código de terceros.
 */
export function securityHeaders(extra = {}) {
  return {
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...extra,
  };
}

export function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
}
