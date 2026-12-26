/**
 * E — El mapa de la herramienta y los esqueletos.
 *
 * Comprueba que el documento, el menú y las rutas 501 salgan del mismo origen,
 * y que un esqueleto no aparente funcionar.
 * Ejecutar: node --test test/mapa.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { MODULOS, ESQUELETOS } from '../src/domain/mapa.js';
import { createTestDb, engineLabel } from './db-helper.js';

const app = fs.readFileSync(path.join(process.cwd(), 'public', 'app.js'), 'utf8');
const doc = fs.readFileSync(path.join(process.cwd(), 'docs', 'MAPA_PRODUCTO.md'), 'utf8');

let appRef;
let server;
let base;
let T;
let cookie = '';
let token = '';
let cid = 0;

const cookieDe = (res) => {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie()[0] : res.headers.get('set-cookie');
  return String(raw || '').split(';')[0];
};

test('preparación: servidor real con empresa ficticia', async () => {
  T = await createTestDb('mapa');
  process.env.DATABASE_URL = T.url;
  process.env.NODE_ENV = 'test';
  const { createApp } = await import('../src/app.js');
  appRef = await createApp();
  const appServer = appRef;
  server = http.createServer(appServer.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const { seedDemo } = await import('../src/db/seed.js');
  await seedDemo(appServer.db, { email: 'demo-mapa@ficticio.mx', password: 'Demo.Mapa.2026' });
  const empresa = await appServer.db.get('SELECT id FROM companies ORDER BY id LIMIT 1');
  cid = empresa.id;

  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'demo-mapa@ficticio.mx', password: 'Demo.Mapa.2026' }),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  cookie = cookieDe(res);
  token = json.data.csrf;
  console.log(`  motor: ${engineLabel()} · empresa ${cid}`);
});

test('E: el mapa trae todos los módulos con su estado', async () => {
  const res = await fetch(`${base}/api/mapa`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const mods = (await res.json()).data;
  assert.equal(mods.length, MODULOS.length);
  assert.ok(mods.every((m) => ['hecho', 'en_proceso', 'esqueleto'].includes(m.estado)));
  assert.ok(mods.every((m) => m.objetivo && m.datos && m.fase), 'cada módulo trae objetivo, datos y fase');
});

test('E: cada esqueleto está en el menú con la etiqueta «Próximamente»', () => {
  const bloqueMenu = app.slice(app.indexOf('const MENU = ['), app.indexOf('/**\n * Menú en secciones'));
  const ids = new Set(ESQUELETOS.map((m) => m.id));
  // Los esqueletos que quedan (Nómina y Facturación) siguen anunciados en el menú.
  assert.ok(ids.size >= 10, `hay ${ids.size} esqueletos`);
  for (const id of ids) {
    assert.ok(bloqueMenu.includes(`['${id}',`), `«${id}» aparece en el menú`);
  }
  assert.match(app, /IDS_ESQUELETO/, 'el menú marca los esqueletos');
  assert.match(app, /class="soon">Próximamente/, 'la marca dice «Próximamente»');
});

test('E: las rutas de un esqueleto responden 501 y no devuelven datos', async () => {
  for (const m of ESQUELETOS) {
    for (const verbo of ['GET', 'POST']) {
      const res = await fetch(`${base}/api/c/${cid}${m.prefijo}`, {
        method: verbo,
        headers: { cookie, 'x-csrf-token': token, 'content-type': 'application/json' },
        body: verbo === 'POST' ? '{}' : undefined,
      });
      assert.equal(res.status, 501, `${verbo} ${m.prefijo} debe responder 501`);
      const json = await res.json();
      assert.match(json.error || '', /no está implementado|no implementad/, 'el mensaje dice que no está implementado');
    }
  }
});

test('E: el documento cubre todos los módulos y sus reglas', () => {
  assert.match(doc, /Mapa de la herramienta/);
  assert.match(doc, /\[ESQ\] esqueleto/);
  assert.match(doc, /responden \*\*501\*\*/);
  for (const m of MODULOS) {
    assert.ok(doc.includes(m.nombre), `el documento incluye «${m.nombre}»`);
  }
  // Las reglas generales del bloque E están escritas.
  for (const regla of ['UMA', 'INPC', 'APP_SECRET', 'Sólo datos ficticios', 'Ningún portal se automatiza']) {
    assert.ok(doc.includes(regla), `el documento habla de ${regla}`);
  }
});

test('E: los esqueletos no crean tablas propias', async () => {
  // Se revisa el esquema declarado: ningún esqueleto tiene tabla con su nombre.
  const { TABLES } = await import('../src/db/schema.js');
  const nombres = new Set(TABLES.map((t) => t.name));
  for (const prohibida of ['trabajadores', 'recibos_nomina', 'nomina_polizas']) {
    assert.ok(!nombres.has(prohibida), `no existe la tabla ${prohibida} de un módulo esqueleto`);
  }
});

test('cierre', async () => {
  await new Promise((r) => server.close(r));
  await appRef.db.close();
  await T.cleanup();
  console.log(engineLabel());
});
