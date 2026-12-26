/**
 * Acciones del visor y de Cumplimiento por HTTP: PDF del CFDI, cruce EFOS,
 * atender una notificación del buzón y duplicar un acceso de la bóveda.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestDb, engineLabel } from './db-helper.js';

let appRef; let server; let base; let T; let cookie; let csrf; let cid; let cfdiId;

const cabeceras = () => ({ cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' });

test('preparación', async () => {
  T = await createTestDb('visor_acciones');
  process.env.DATABASE_URL = T.url;
  process.env.NODE_ENV = 'test';
  process.env.APP_SECRET = process.env.APP_SECRET || 'secreto-ficticio-de-pruebas-2026-VISOR';
  const { createApp } = await import('../src/app.js');
  appRef = await createApp();
  server = http.createServer(appRef.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const { seedDemo } = await import('../src/db/seed.js');
  const S = await seedDemo(appRef.db, { email: 'visor.acc@ficticio.mx', password: 'Visor.Acciones.2026' });
  cid = S.companyId;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'visor.acc@ficticio.mx', password: 'Visor.Acciones.2026' }) });
  cookie = String(login.headers.getSetCookie()[0] || '').split(';')[0];
  csrf = (await login.json()).data.csrf;
  // CFDI emitido ficticio para probar el PDF y el cruce EFOS.
  const { insert } = await import('../src/db/index.js');
  const { nowISO } = await import('../src/core/util.js');
  cfdiId = await insert(appRef.db, 'cfdi', { company_id: cid, uuid: '11111111-2222-3333-4444-555555555555', version: '4.0', type: 'I',
    fecha: '2026-03-05T10:00:00', subtotal: 100000, iva_trasladado: 16000, total: 116000, moneda: 'MXN', is_issued: 1,
    metodo_pago: 'PUE', forma_pago: '03', rfc_emisor: 'DEMO010101AB1', nombre_emisor: 'EMPRESA DEMO FICTICIA',
    rfc_receptor: 'CLIE010101CC3', nombre_receptor: 'CLIENTE FICTICIO', estado_sat: 'vigente', created_at: nowISO(), updated_at: nowISO() });
  await insert(appRef.db, 'cfdi_items', { company_id: cid, cfdi_id: cfdiId, line_no: 1, descripcion: 'Servicio ficticio de prueba',
    cantidad: 1, unidad: 'Servicio', valor_unitario: 100000, importe: 100000, created_at: nowISO() });
  const cfdi = { id: cfdiId, total: 116000 };
  console.log(`  motor: ${engineLabel()} · cfdi ${cfdiId} por ${(Number(cfdi.total) / 100).toFixed(2)}`);
});

test('el PDF del CFDI se descarga como application/pdf y trae el UUID', async () => {
  const r = await fetch(`${base}/api/c/${cid}/cfdi-pdf/${cfdiId}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/pdf/);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.length > 1000, `el PDF pesa ${buf.length} bytes`);
});

test('el cruce EFOS responde con la lista de afectados', async () => {
  const r = await fetch(`${base}/api/c/${cid}/cfdi-efos`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(Array.isArray(j.data.afectados));
  // Se carga un RFC de la lista y se vuelve a cruzar: ahora debe aparecer el cliente ficticio del seed.
  await appRef.db.run("INSERT INTO efos (rfc, nombre, situacion, lista, publicado, fuente, created_at) VALUES ('CLIE010101CC3','CLIENTE FICTICIO','definitivo','69B','2026-01-31','SAT','2026-02-01T00:00:00Z')");
  const r2 = await fetch(`${base}/api/c/${cid}/cfdi-efos`, { headers: { cookie } });
  const j2 = await r2.json();
  assert.ok(j2.data.afectados.length >= 1, 'el cliente en lista aparece en el cruce');
  assert.equal(j2.data.afectados[0].situacion, 'definitivo');
});


test('resultado de validación: un CFDI cuadrado pasa; uno descuadrado lo dice con números', async () => {
  const { validarCfdi } = await import('../src/domain/validacion.js');
  const ok = await validarCfdi(appRef.db, cid, cfdiId, { hoy: '2026-12-31' });
  assert.equal(ok.ok, true, JSON.stringify(ok.revisiones));
  const importes = ok.revisiones.find((r) => r.regla === 'Importes');
  assert.match(importes.detalle, /1000\.00 − 0\.00 \+ 160\.00 − 0\.00 = 1160\.00/);
  // Se altera el total 5.00: debe marcar la diferencia exacta.
  await appRef.db.run('UPDATE cfdi SET total = ? WHERE id = ?', [121000, cfdiId]);
  const mal = await validarCfdi(appRef.db, cid, cfdiId, { hoy: '2026-12-31' });
  assert.equal(mal.ok, false);
  assert.equal(mal.errores, 1);
  assert.match(mal.errores && mal.revisiones.find((r) => r.regla === 'Importes').detalle, /diferencia 50\.00/);
  await appRef.db.run('UPDATE cfdi SET total = ? WHERE id = ?', [116000, cfdiId]);
  const huerfano = await validarCfdi(appRef.db, cid, cfdiId, { hoy: '2026-03-01' });
  assert.equal(huerfano.revisiones.find((r) => r.regla === 'RFC').ok, true);
});

test('el resultado de validación sale por HTTP con sus revisiones', async () => {
  const r = await fetch(`${base}/api/c/${cid}/cfdi-validar/${cfdiId}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.data.ok, true);
  assert.ok(j.data.revisiones.length >= 7, `revisiones ${j.data.revisiones.length}`);
  const reglas = j.data.revisiones.map((x) => x.regla);
  for (const esperada of ['UUID', 'RFC', 'Fecha', 'Importes', 'Conceptos', 'Estado SAT']) assert.ok(reglas.includes(esperada), esperada);
});

test('buzón: registrar una notificación y atenderla con nota y acuse', async () => {
  const alta = await fetch(`${base}/api/c/${cid}/buzon`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ buzon: 'SAT', fecha: '2026-03-02', autoridad: 'SAT', tipo: 'Requerimiento', folio: 'BZ-1', plazoDias: 10 }) });
  assert.equal(alta.status, 200);
  const id = (await alta.json()).data.id;
  const at = await fetch(`${base}/api/c/${cid}/buzon/${id}/atender`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ nota: 'Se presentó la aclaración', acuse: 'ACUSE-778' }) });
  assert.equal(at.status, 200);
  const row = await appRef.db.get('SELECT estado, notas, atendida_at FROM buzon_notificaciones WHERE id = ?', [id]);
  assert.equal(row.estado, 'atendida');
  assert.match(row.notas, /ACUSE-778/);
  assert.ok(row.atendida_at);
});

test('bóveda: duplicar un acceso deja dos con el mismo usuario', async () => {
  const alta = await fetch(`${base}/api/c/${cid}/boveda`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ kind: 'imss', title: 'IMSS patronal', username: 'demo', secret: 'Clave.Ficticia.1' }) });
  assert.equal(alta.status, 200);
  const id = (await alta.json()).data.id;
  const dup = await fetch(`${base}/api/c/${cid}/boveda/${id}/duplicar`, { method: 'POST', headers: cabeceras(), body: '{}' });
  assert.equal(dup.status, 200);
  const items = await appRef.db.all('SELECT title FROM vault_items WHERE company_id = ? ORDER BY id', [cid]);
  assert.ok(items.some((i) => /IMSS patronal \(copia\)/.test(i.title)), 'existe la copia');
  const secreto = await appRef.db.get('SELECT secret FROM vault_items WHERE id = ?', [(await dup.json()).data.id]);
  assert.ok(secreto.secret && secreto.secret.length > 20, 'la contraseña se copia cifrada');
});


test('el cruce EFOS se exporta a Excel y la evidencia del buzón se descarga', async () => {
  const x = await fetch(`${base}/api/c/${cid}/cfdi-efos.xlsx`, { headers: { cookie } });
  assert.equal(x.status, 200);
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const buf = Buffer.from(await x.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  const { readZip } = await import('../src/export/xlsx.js');
  const archivos = readZip(buf); // Map nombre -> Buffer
  assert.ok(archivos.has('xl/worksheets/sheet1.xml'), 'trae la hoja con los afectados');
  assert.match(archivos.get('xl/worksheets/sheet1.xml').toString('utf8'), /CLIE010101CC3/, 'el RFC listado aparece en la hoja');

  // Evidencia del buzón: se sube un PDF y se descarga.
  const alta = await fetch(`${base}/api/c/${cid}/buzon`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ buzon: 'SAT', fecha: '2026-03-03', autoridad: 'SAT', tipo: 'Citatorio', folio: 'BZ-2', plazoDias: 5 }) });
  const id = (await alta.json()).data.id;
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
  const form = new FormData();
  form.append('files', new Blob([pdf], { type: 'application/pdf' }), 'acuse.pdf');
  form.append('nota', 'Con acuse');
  const at = await fetch(`${base}/api/c/${cid}/buzon/${id}/atender`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf }, body: form });
  assert.equal(at.status, 200, await at.text());
  const ev = await fetch(`${base}/api/c/${cid}/buzon/${id}/evidencia`, { headers: { cookie } });
  assert.equal(ev.status, 200);
  const bajado = Buffer.from(await ev.arrayBuffer());
  assert.equal(bajado.subarray(0, 5).toString(), '%PDF-');
  assert.equal(bajado.length, pdf.length);

  // Una notificación sin evidencia responde 404.
  const sin = await fetch(`${base}/api/c/${cid}/buzon`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ buzon: 'IMSS', fecha: '2026-03-04', autoridad: 'IMSS', tipo: 'Multa', folio: 'BZ-3', plazoDias: 5 }) });
  const idSin = (await sin.json()).data.id;
  const r404 = await fetch(`${base}/api/c/${cid}/buzon/${idSin}/evidencia`, { headers: { cookie } });
  assert.equal(r404.status, 404);
});


test('la evidencia del buzón se puede reemplazar por otra después de atendida', async () => {
  const alta = await fetch(`${base}/api/c/${cid}/buzon`, { method: 'POST', headers: cabeceras(),
    body: JSON.stringify({ buzon: 'SAT', fecha: '2026-03-06', autoridad: 'SAT', tipo: 'Requerimiento', folio: 'BZ-4', plazoDias: 10 }) });
  const id = (await alta.json()).data.id;
  const subir = async (texto) => {
    const form = new FormData();
    form.append('files', new Blob([Buffer.from(texto, 'latin1')], { type: 'application/pdf' }), 'evidencia.pdf');
    return fetch(`${base}/api/c/${cid}/buzon/${id}/evidencia`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf }, body: form });
  };
  const r1 = await subir('%PDF-1.4\nprimera\n%%EOF\n');
  assert.equal(r1.status, 200);
  const r2 = await subir('%PDF-1.4\nsegunda version mas larga\n%%EOF\n');
  assert.equal(r2.status, 200);
  const bajado = Buffer.from(await (await fetch(`${base}/api/c/${cid}/buzon/${id}/evidencia`, { headers: { cookie } })).arrayBuffer()).toString('latin1');
  assert.match(bajado, /segunda version mas larga/, 'queda la última evidencia');
  // Sin archivo responde 422.
  const sin = await fetch(`${base}/api/c/${cid}/buzon/${id}/evidencia`, { method: 'POST', headers: cabeceras(), body: '{}' });
  assert.equal(sin.status, 422);
});

test('cierre', async () => {
  await new Promise((r) => server.close(r));
  await appRef.db.close();
  await T.cleanup();
});
