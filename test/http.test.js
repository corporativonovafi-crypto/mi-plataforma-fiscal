/**
 * Recorrido HTTP como lo hace el navegador, para comprobar que el CSRF no
 * bloquea la interfaz: login -> token -> POST con cabecera (200),
 * POST sin cabecera (403) y POST con token ajeno (403).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createTestDb, engineLabel } from './db-helper.js';

let appRef;
let server;
let base;
let T;
let credenciales;

const cookieDe = (res) => {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie()[0] : res.headers.get('set-cookie');
  return String(raw || '').split(';')[0];
};

test('preparación: servidor real sobre base temporal', async () => {
  T = await createTestDb('http');
  process.env.DATABASE_URL = T.url;
  process.env.NODE_ENV = 'test';
  const { createApp } = await import('../src/app.js');
  appRef = await createApp();
  server = http.createServer(appRef.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  credenciales = { email: `http-${Date.now()}@ficticio.mx`, password: 'Http.Ficticio.2026' };

  const { createUser } = await import('../src/core/security.js');
  const { seedDemo } = await import('../src/db/seed.js');
  await seedDemo(appRef.db, { email: 'demo-http@ficticio.mx', password: 'Demo.Http.2026' });
  await createUser(appRef.db, { email: credenciales.email, name: 'USUARIO HTTP FICTICIO', password: credenciales.password });
  console.log(`  motor: ${engineLabel()} · ${base}`);
});

test('login devuelve csrf y la cookie de sesión', async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...credenciales, remember: true }),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.ok(json.data.csrf, 'la respuesta trae el token CSRF');
  assert.ok(cookieDe(res).startsWith('sid='), 'la respuesta trae la cookie de sesión');
  const dias = (new Date(json.data.expiresAt) - Date.now()) / 86400000;
  assert.ok(dias > 29, `con remember la sesión dura 30 días (${dias.toFixed(1)})`);
});

test('POST con cabecera CSRF = 200; sin cabecera = 403; token ajeno = 403', async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credenciales),
  });
  const { data } = await login.json();
  const cookie = cookieDe(login);

  const conToken = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie, 'x-csrf-token': data.csrf },
  });
  assert.equal(conToken.status, 200, 'con el token correcto la escritura pasa');

  const login2 = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credenciales),
  });
  const cookie2 = cookieDe(login2);
  const { data: data2 } = await login2.json();

  const sinToken = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie: cookie2 } });
  assert.equal(sinToken.status, 403, 'sin cabecera se rechaza');
  const cuerpo = await sinToken.json();
  assert.match(cuerpo.error, /CSRF/i);

  const tokenAjeno = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie: cookie2, 'x-csrf-token': 'token-de-otra-sesion' },
  });
  assert.equal(tokenAjeno.status, 403, 'un token ajeno no sirve');

  const conElBueno = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie: cookie2, 'x-csrf-token': data2.csrf },
  });
  assert.equal(conElBueno.status, 200, 'tras el 403, reintentar con el token válido funciona');
});

test('una escritura de negocio también exige CSRF', async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'demo-http@ficticio.mx', password: 'Demo.Http.2026' }),
  });
  const { data } = await login.json();
  const cookie = cookieDe(login);

  const sin = await fetch(`${base}/api/me/prefs`, {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ last_month: 5 }),
  });
  assert.equal(sin.status, 403);

  // Escritura real de negocio que no depende de permisos por empresa.
  const con = await fetch(`${base}/api/me/prefs`, {
    method: 'PUT',
    headers: { cookie, 'x-csrf-token': data.csrf, 'content-type': 'application/json' },
    body: JSON.stringify({ last_year: 2026, last_month: 11 }),
  });
  const texto = await con.text();
  assert.ok([200, 201].includes(con.status), `la escritura con token debe pasar. status=${con.status} cuerpo=${texto}`);
});

test('logout borra la cookie con una cabecera Set-Cookie real', async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credenciales),
  });
  const { data } = await login.json();
  const cookie = cookieDe(login);

  const res = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie, 'x-csrf-token': data.csrf },
  });
  assert.equal(res.status, 200);

  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie().join(' | ') : res.headers.get('set-cookie');
  assert.ok(setCookie, 'la respuesta trae Set-Cookie');
  assert.match(setCookie, /sid=/, 'nombre de la cookie');
  assert.match(setCookie, /Max-Age=0/i, 'la cookie se borra en el navegador');

  const cuerpo = await res.json();
  assert.equal(cuerpo.headers, undefined, 'el cuerpo no debe incluir la clave headers');

  // La sesión revocada ya no sirve.
  const otra = await fetch(`${base}/api/me`, { headers: { cookie } });
  assert.equal(otra.status, 401);
});


test('crear empresa sin indicar catálogo trae el catálogo del SAT con máscara 3-2-4', async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(credenciales),
  });
  const { data } = await login.json();
  const cookie = cookieDe(login);
  const res = await fetch(`${base}/api/companies`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': data.csrf },
    body: JSON.stringify({ legal_name: 'EMPRESA NUEVA FICTICIA SA DE CV', rfc: 'ENF010101AB1', tax_regime: '601', fiscal_year: 2026 }),
  });
  assert.equal(res.status, 200);
  const cuerpo = await res.json();
  assert.equal(cuerpo.data.mask, '3-2-4', 'la máscara por omisión del servidor es 3-2-4');
  assert.ok(cuerpo.data.catalogo.creadas > 900, `se creó el catálogo del SAT completo (${cuerpo.data.catalogo.creadas})`);
});

test('invitar sin contraseña manda invitación con token y no crea usuario con clave fija', async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(credenciales),
  });
  const { data } = await login.json();
  const cookie = cookieDe(login);
  const mias = await (await fetch(`${base}/api/companies`, { headers: { cookie } })).json();
  const cid = mias.data[0].id;
  const correo = `invitado-${Date.now()}@ficticio.mx`;
  const res = await fetch(`${base}/api/c/${cid}/users`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': data.csrf },
    body: JSON.stringify({ email: correo, role: 'auxiliar', name: 'INVITADO FICTICIO' }),
  });
  assert.equal(res.status, 200);
  const cuerpo = await res.json();
  assert.ok(cuerpo.data.invitation?.token, 'devuelve la invitación con token');
  assert.equal(cuerpo.data.userId, null, 'no se creó el usuario todavía');
  const existe = await appRef.db.get('SELECT id FROM users WHERE email = ?', [correo]);
  assert.ok(!existe, 'no hay usuario con contraseña fija');
  // Con contraseña temporal corta: 422. Con una válida: must_change_password = 1.
  const corta = await fetch(`${base}/api/c/${cid}/users`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': data.csrf },
    body: JSON.stringify({ email: `corta-${Date.now()}@ficticio.mx`, role: 'auxiliar', password: 'corta' }),
  });
  assert.equal(corta.status, 422, 'la contraseña temporal debe cumplir la regla de longitud');
  const temporal = `tempo-${Date.now()}@ficticio.mx`;
  const conClave = await fetch(`${base}/api/c/${cid}/users`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': data.csrf },
    body: JSON.stringify({ email: temporal, role: 'auxiliar', password: 'Temporal.Ficticia.2026' }),
  });
  assert.equal(conClave.status, 200);
  const u = await appRef.db.get('SELECT must_change_password FROM users WHERE email = ?', [temporal]);
  assert.equal(Number(u.must_change_password), 1, 'obliga a cambiar la contraseña temporal');
});

test('cierre', async () => {
  await new Promise((r) => server.close(r));
  await appRef.db.close();
  await T.cleanup();
});
