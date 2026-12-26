/**
 * Servidor HTTP local. La aplicación vive en `src/app.js`, compartida con la
 * función serverless de Vercel (`api/[...path].js`).
 *
 *   node server.js                       -> SQLite en ./data/erp.db (desarrollo)
 *   DATABASE_URL=postgres://... node server.js
 *
 * Variables:
 *   PORT            puerto (default 3000)
 *   DATABASE_URL    cadena de PostgreSQL; si falta, SQLite local
 *   DATA_DIR        carpeta de archivos permanentes
 *   STORAGE_DRIVER  local | s3
 *   APP_SECRET      clave para cifrar claves de API (mínimo 16 caracteres)
 *   SEED_DEMO       1 para crear la empresa ficticia si la base está vacía
 */

import http from 'node:http';
import { createApp } from './src/app.js';

const PORT = Number(process.env.PORT || 3000);
const { db, handle } = await createApp();

const server = http.createServer(handle);

server.listen(PORT, () => {
  console.log(`Plataforma contable escuchando en http://localhost:${PORT} (${db.dialect}${db.file ? ` · ${db.file}` : ''})`);
});

const shutdown = async (signal) => {
  console.log(`\n${signal}: cerrando…`);
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
