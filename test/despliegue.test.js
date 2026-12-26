/**
 * Configuración de despliegue y reglas de indicadores que no deben volver a
 * romperse al reempaquetar el proyecto.
 * Ejecutar: node --test test/despliegue.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { openDb, migrate } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { indicadores, indicadorSeguro } from '../src/domain/reportes.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('vercel.json enruta /healthz y /api/* a la función catch-all', () => {
  const cfg = JSON.parse(readFileSync(path.join(raiz, 'vercel.json'), 'utf8'));
  const destinos = cfg.rewrites.map((r) => `${r.source} -> ${r.destination}`);
  assert.ok(destinos.includes('/healthz -> /api/[...path]'), JSON.stringify(destinos));
  assert.ok(destinos.includes('/api/:path* -> /api/[...path]'), 'sin esta regla el login da 404 en Vercel');
});

test('el flujo de alta del superadministrador usa los secretos y no pide consola', () => {
  const archivo = path.join(raiz, '.github/workflows/crear-superadmin.yml');
  assert.ok(existsSync(archivo), 'falta el flujo crear-superadmin.yml');
  const yml = readFileSync(archivo, 'utf8');
  assert.match(yml, /secrets\.DATABASE_URL/);
  assert.match(yml, /secrets\.ADMIN_PASSWORD/);
  assert.match(yml, /--superadmin/);
  assert.match(yml, /workflow_dispatch/);
  // Las entradas se pasan por entorno y se citan; nunca se interpolan en run:.
  assert.match(yml, /IN_EMAIL: \$\{\{ inputs\.email \}\}/);
  assert.match(yml, /IN_EMPRESA: \$\{\{ inputs\.empresa \}\}/);
  assert.match(yml, /--email "\$IN_EMAIL"/);
  assert.doesNotMatch(yml, /--[a-z]+ "\$\{\{ inputs\./, 'una entrada interpolada en run: permite inyección de comandos');
  for (const linea of yml.split('\n').filter((l) => l.includes('run:'))) {
    assert.doesNotMatch(linea, /\$\{\{ inputs\./, `run: no debe interpolar entradas: ${linea}`);
  }
});

test('el script de alta acepta ADMIN_PASSWORD en un entorno sin terminal', () => {
  const src = readFileSync(path.join(raiz, 'scripts/create-admin.js'), 'utf8');
  assert.match(src, /process\.env\.ADMIN_PASSWORD/);
  assert.match(src, /process\.stdin\.isTTY/);
});

const T = await createTestDb('despliegue');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'des@ficticio.mx', password: 'Des.Ficticio.2026' });

test('con capital contable cero el ROE y el apalancamiento se muestran como «—»', async () => {
  const ind = await indicadores(db, S.companyId, { to: '2026-11-30' });
  // La empresa demo no tiene pólizas: todos los denominadores son cero.
  for (const clave of ['roe', 'roa', 'liquidez', 'endeudamiento', 'apalancamiento', 'margenNeto']) {
    assert.equal(ind[clave], null, `${clave} debe ser null cuando el denominador no es positivo`);
  }
});

test('con denominador negativo tampoco se inventa un porcentaje', () => {
  assert.equal(indicadorSeguro(500, 0), null);
  assert.equal(indicadorSeguro(500, -100), null);
  assert.equal(indicadorSeguro(-500, 200), -2.5);
  assert.equal(indicadorSeguro(500, 200), 2.5);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
