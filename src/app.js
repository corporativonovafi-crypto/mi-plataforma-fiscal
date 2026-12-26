/**
 * Construcción de la aplicación, independiente del transporte.
 *
 * `createApp()` devuelve un manejador (req, res) que sirve tanto al servidor
 * HTTP local (`server.js`) como a la función serverless de Vercel
 * (`api/[...path].js`). La lógica de negocio, la sesión y el enrutamiento son
 * exactamente los mismos en ambos entornos.
 *
 * En serverless la instancia se reutiliza entre invocaciones: la conexión y la
 * migración se guardan en `globalThis` para no repetirlas en cada petición.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from './db/index.js';
import { createRouter, readRequest, sendJson, sendFile, serveStatic, securityHeaders, parseCookies, clientIp, HttpError } from './core/http.js';
import { resolveSession, verifyCsrf } from './core/security.js';
import { registerRoutes } from './api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

const isServerless = () => Boolean(process.env.VERCEL);

/** Abre la base una sola vez por instancia. */
async function getDb() {
  if (globalThis.__erpDb) return globalThis.__erpDb;
  const url = process.env.DATABASE_URL || '';
  if (isServerless() && !/^postgres/i.test(url)) {
    throw new Error(
      'En Vercel no hay sistema de archivos persistente: configure DATABASE_URL con PostgreSQL (Neon, Supabase o Vercel Postgres) y STORAGE_DRIVER=s3.',
    );
  }
  const db = await openDb(url || `sqlite:${path.join(ROOT, 'data', 'erp.db')}`);

  // La migración se ejecuta una vez por instancia; en serverless se cachea.
  if (!globalThis.__erpMigrated) {
    await migrate(db);
    globalThis.__erpMigrated = true;
  }

  const count = await db.get('SELECT COUNT(*) AS n FROM companies');
  if (process.env.SEED_DEMO === '1' && Number(count?.n || 0) === 0 && !isServerless()) {
    const { seedDemo } = await import('./db/seed.js');
    const s = await seedDemo(db);
    console.log(`Empresa de demostración creada (id ${s.companyId}). Usuario: demo@plataforma.mx / Demo.Contable.2026`);
  } else if (Number(count?.n || 0) === 0 && !isServerless()) {
    console.log('Base sin empresas. Cree el primer administrador con:');
    console.log('  node scripts/create-admin.js --email usted@empresa.mx --name "Su Nombre" --company "RAZÓN SOCIAL" --rfc XXXX010101XXX');
  }
  globalThis.__erpDb = db;
  return db;
}

export async function createApp() {
  const db = await getDb();
  const router = createRouter();
  registerRoutes(router, db);
  router.get('/healthz', async () => ({ ok: true, data: { status: 'up', dialect: db.dialect, at: new Date().toISOString() } }));

  async function handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/') || pathname === '/healthz' || pathname === '/api') {
        const match = router.match(req.method, pathname);
        if (!match) throw new HttpError(404, 'Ruta no encontrada');
        const { route, params } = match;
        const { body, files } = await readRequest(req);
        const cookies = parseCookies(req.headers.cookie || '');
        const token = cookies.sid || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        const session = await resolveSession(db, token);
        const query = Object.fromEntries(url.searchParams.entries());

        // CSRF en toda petición que modifica datos. El token vive en la sesión
        // y el cliente lo envía en la cabecera; nunca en una cookie legible.
        const mutante = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
        const publica = pathname === '/api/auth/login' || pathname.startsWith('/api/auth/invitation/') || pathname === '/api/auth/reset' || pathname === '/api/auth/forgot';
        if (mutante && !publica) {
          if (!session) throw new HttpError(401, 'Sesión no válida');
          const enviado = req.headers['x-csrf-token'] || body?._csrf;
          if (!verifyCsrf(session.session, enviado)) throw new HttpError(403, 'Token CSRF inválido o ausente');
        }

        const result = await route.handler({
          req,
          res,
          params,
          query,
          body,
          files,
          ip: clientIp(req),
          userAgent: req.headers['user-agent'] || '',
          token,
          session: session?.session || null,
          user: session?.user || null,
        });
        const headers = { ...securityHeaders(), ...(result?.headers || {}) };
        if (result?.__file) {
          return sendFile(res, result.__file.buffer, { filename: result.__file.filename, contentType: result.__file.contentType });
        }
        // `headers` es transporte, no contenido: se aplica como cabecera HTTP y
        // se quita del cuerpo para no exponerlo en el JSON.
        let cuerpo = result;
        if (result && Object.prototype.hasOwnProperty.call(result, 'headers')) {
          const { headers: _omitir, ...resto } = result;
          cuerpo = resto;
        }
        return sendJson(res, result?.status || 200, cuerpo, headers);
      }

      // Estáticos: en local los sirve esta función; en Vercel los sirve la CDN
      // desde /public antes de llegar aquí.
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      if (pathname === '/') return serveStatic(req, res, PUBLIC, '/index.html');
      return await serveStatic(req, res, PUBLIC, pathname);
    } catch (err) {
      const status = err.status || 500;
      // 501 es informativo («todavía no existe»), no una falla interna: su
      // mensaje sí se devuelve. Del resto de los 5xx no se filtra nada.
      if (status >= 500 && status !== 501) console.error(`[${new Date().toISOString()}]`, err);
      if (res.headersSent) return res.end();
      return sendJson(res, status, {
        ok: false,
        error: status >= 500 && status !== 501 ? 'Error interno del servidor' : err.message,
        details: err.details || undefined,
        code: err.code || undefined,
      });
    }
  }

  return { db, handle };
}
