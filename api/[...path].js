/**
 * Función serverless para Vercel (catch-all bajo /api).
 *
 * Vercel enruta `/api/...` a este archivo; `req.url` conserva la ruta original,
 * que es lo que el router necesita. La instancia se reutiliza entre
 * invocaciones: la conexión y la migración quedan en `globalThis`.
 *
 * Requisitos en Vercel (no hay disco persistente):
 *   DATABASE_URL  PostgreSQL (Neon, Supabase o Vercel Postgres)
 *   STORAGE_DRIVER=s3 + S3_ENDPOINT/S3_BUCKET/S3_TOKEN
 *   APP_SECRET    cadena de al menos 16 caracteres
 */

import { createApp } from '../src/app.js';

let appPromise;

export default async function handler(req, res) {
  try {
    if (!appPromise) appPromise = createApp();
    const app = await appPromise;
    await app.handle(req, res);
  } catch (err) {
    // Si la inicialización falla (por ejemplo, falta DATABASE_URL), el error
    // debe ser explícito y no un 500 genérico que oculte la causa.
    console.error('Fallo al inicializar la aplicación:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: err.message || 'Error de inicialización' }));
  }
}
