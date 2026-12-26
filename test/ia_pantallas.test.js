/**
 * D — Pantallas de IA por HTTP, como las usa el navegador: carga de leyes del
 * superadministrador (pegar texto y subir archivo) y asesoría fiscal con citas.
 * Ejecutar: node --test test/ia_pantallas.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createTestDb, engineLabel } from './db-helper.js';

let appRef;
let server;
let base;
let T;
let cookie = '';
let token = '';
let cid = 0;
let cookieOtro = '';
let tokenOtro = '';

const cookieDe = (res) => {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie()[0] : res.headers.get('set-cookie');
  return String(raw || '').split(';')[0];
};

const FRAGMENTO = [
  'Artículo 1o.- Están obligados al pago del impuesto establecido en esta Ley, las personas físicas y las morales que realicen los actos o actividades siguientes: enajenen bienes, presten servicios independientes, otorguen el uso o goce temporal de bienes e importen bienes o servicios.',
  'Artículo 1o.-A.- Las personas morales que presten servicios independientes a personas físicas o morales residentes en el extranjero, estarán obligadas al pago del impuesto en los términos del artículo 5o. de esta Ley cuando el servicio se aproveche en territorio nacional.',
  'Artículo 1o.-B.- Cuando se pague efectivamente el impuesto que corresponda a la importación de bienes tangibles, se considerará que el impuesto fue efectivamente cobrado en el momento en que se realice el pago, en los términos del artículo 18-J de esta Ley.',
].join('\n');

const TRANSITORIOS = [
  'Transitorios',
  'Artículo Primero. Esta Ley entrará en vigor el 1 de enero de 1980.',
  'Artículo Segundo. Se derogan las disposiciones que se opongan al presente ordenamiento.',
].join('\n');

test('preparación: servidor real, superadministrador y empresa ficticia', async () => {
  T = await createTestDb('ia_pantallas');
  process.env.DATABASE_URL = T.url;
  process.env.NODE_ENV = 'test';
  const { createApp } = await import('../src/app.js');
  appRef = await createApp();
  server = http.createServer(appRef.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const { seedDemo } = await import('../src/db/seed.js');
  await seedDemo(appRef.db, { email: 'demo-ia@ficticio.mx', password: 'Demo.Ia.2026' });
  const { createUser } = await import('../src/core/security.js');
  const { insert } = await import('../src/db/index.js');
  const { nowISO } = await import('../src/core/util.js');
  const empresa = await appRef.db.get('SELECT id FROM companies ORDER BY id LIMIT 1');
  cid = empresa.id;

  const superId = await createUser(appRef.db, { email: 'super-ia@ficticio.mx', name: 'SUPER IA FICTICIO', password: 'Super.Ia.2026' });
  const superUid = superId?.userId ?? superId?.id ?? superId;
  await appRef.db.run('UPDATE users SET is_superadmin = 1, must_change_password = 0 WHERE id = ?', [superUid]);
  const otroId = await createUser(appRef.db, { email: 'contador-ia@ficticio.mx', name: 'CONTADOR IA FICTICIO', password: 'Contador.Ia.2026' });
  const otroUid = otroId?.userId ?? otroId?.id ?? otroId;
  for (const [uid, role] of [[superUid, 'admin'], [otroUid, 'contador']]) {
    await insert(appRef.db, 'company_users', {
      company_id: cid, user_id: uid, role, created_at: nowISO(),
    });
  }

  const login = async (email, password) => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(res.status, 200, `login ${email}`);
    const json = await res.json();
    return { cookie: cookieDe(res), token: json.data.csrf };
  };
  ({ cookie, token } = await login('super-ia@ficticio.mx', 'Super.Ia.2026'));
  ({ cookie: cookieOtro, token: tokenOtro } = await login('contador-ia@ficticio.mx', 'Contador.Ia.2026'));
  console.log(`  motor: ${engineLabel()} · empresa ${cid}`);
});

const pedir = (path, { method = 'GET', body, form, conCookie = cookie, conToken = token } = {}) => {
  const headers = { cookie: conCookie };
  if (method !== 'GET') headers['x-csrf-token'] = conToken;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return fetch(`${base}/api/c/${cid}${path}`, { method, headers, body: payload });
};

test('D: el superadministrador carga la ley y queda partida por artículo', async () => {
  const res = await pedir('/ia/kb', {
    method: 'POST',
    body: { ley: 'LIVA', fuente: 'Cámara de Diputados', publicado: '2024-01-01', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LIVA.pdf', texto: `${FRAGMENTO}\n${TRANSITORIOS}` },
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.data.ley, 'LIVA');
  assert.equal(json.data.articulos, 5, `3 artículos + 2 transitorios (${json.data.articulos})`);

  const lista = await pedir('/ia/kb');
  const docs = (await lista.json()).data;
  const claves = docs.map((d) => d.clave).sort();
  assert.deepEqual(claves, ['LIVA-1O', 'LIVA-1O-A', 'LIVA-1O-B', 'LIVA-TRANS-PRIMERO', 'LIVA-TRANS-SEGUNDO']);
  assert.ok(docs.every((d) => d.publicado === '2024-01-01'));
});

test('D: volver a cargar la misma ley reemplaza sin duplicar claves', async () => {
  const res = await pedir('/ia/kb', {
    method: 'POST',
    body: { ley: 'LIVA', fuente: 'Cámara de Diputados', publicado: '2025-06-01', texto: `${FRAGMENTO}\n${TRANSITORIOS}` },
  });
  assert.equal(res.status, 200);
  const docs = (await (await pedir('/ia/kb')).json()).data.filter((d) => d.clave.startsWith('LIVA-'));
  assert.equal(docs.length, 5, 'siguen siendo 5 documentos, no 10');
  assert.ok(docs.every((d) => d.publicado === '2025-06-01'), 'la fecha se actualiza');
});

test('D: un usuario sin permiso no puede cargar leyes', async () => {
  const res = await pedir('/ia/kb', {
    method: 'POST',
    body: { ley: 'LISR', texto: FRAGMENTO },
    conCookie: cookieOtro,
    conToken: tokenOtro,
  });
  assert.equal(res.status, 403);
});

test('D: asesoría fiscal responde con citas y aviso', async () => {
  const res = await pedir('/ia/fiscal', { method: 'POST', body: { pregunta: '¿Cuándo se considera efectivamente cobrado el IVA en la importación?' } });
  assert.equal(res.status, 200);
  const r = (await res.json()).data;
  assert.ok(r.fundamento, 'encontró fundamento');
  assert.ok(r.respuesta.includes('Fundamento:'));
  assert.ok(r.aviso && r.aviso.length > 20, 'trae el aviso obligatorio');
  const cita = r.citas.find((c) => c.clave === 'LIVA-1O-B');
  assert.ok(cita, `cita LIVA-1O-B (${r.citas.map((c) => c.clave).join(', ')})`);
  for (const campo of ['clave', 'titulo', 'publicado', 'url']) assert.ok(campo in cita, `la cita trae ${campo}`);
});

test('D: sin fundamento cargado no inventa; lo dice', async () => {
  await pedir('/ia/kb', { method: 'POST', body: { ley: 'LIVA', publicado: '2025-06-01', texto: FRAGMENTO } });
  const res = await pedir('/ia/fiscal', { method: 'POST', body: { pregunta: '¿Cuánto es la sanción por no pagar la pension alimenticia en Marte?' } });
  const r = (await res.json()).data;
  assert.equal(r.fundamento, false);
  assert.equal(r.citas.length, 0);
  assert.match(r.respuesta, /fundamento/i);
});

test('D: la ley también se puede subir como archivo .docx', async () => {
  const { buildZip } = await import('../src/export/xlsx.js');
  const parrafos = [
    'Artículo 27.- Las deducciones autorizadas deberán reunir los requisitos siguientes y cumplir con los requisitos de este Título.',
    'Artículo 28.- Para los efectos de este Capítulo, no serán deducibles los pagos que a su vez sean ingresos en los términos del artículo 18-J de esta Ley.',
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${parrafos
    .map((t) => `<w:p><w:r><w:t>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`)
    .join('')}</w:body></w:document>`;
  // El documento se arma como DOCX mínimo: basta word/document.xml.
  const docx = buildZip([{ name: 'word/document.xml', data: Buffer.from(xml, 'utf8') }]);

  const form = new FormData();
  form.append('files', new Blob([docx], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'lisr.docx');
  form.append('ley', 'LISR');
  form.append('fuente', 'Cámara de Diputados');
  form.append('publicado', '2025-01-01');

  const res = await pedir('/ia/kb', { method: 'POST', form });
  assert.equal(res.status, 200);
  const r = (await res.json()).data;
  assert.equal(r.ley, 'LISR');
  assert.equal(r.articulos, 2, `dos artículos del .docx (${r.articulos})`);
  const docs = (await (await pedir('/ia/kb')).json()).data.filter((d) => d.clave.startsWith('LISR-'));
  assert.deepEqual(docs.map((d) => d.clave).sort(), ['LISR-27', 'LISR-28']);
});

test('cierre', async () => {
  await new Promise((r) => server.close(r));
  await appRef.db.close();
  await T.cleanup();
  console.log(engineLabel());
});
