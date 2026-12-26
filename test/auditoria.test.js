/**
 * Autoauditoría · aislamiento por HTTP: un contador no ve ni toca los RFC de
 * otro (lectura, exportación, archivar, eliminar, transferir, invitar, salir).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestDb, engineLabel } from './db-helper.js';

let appRef; let server; let base; let T;
let a; let b; // cookie, csrf y compañía de cada uno

async function entrar(email, password) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const body = await r.json();
  return { cookie: String(r.headers.getSetCookie()[0] || '').split(';')[0], csrf: body.data.csrf };
}
const H = (u, json = false) => ({ cookie: u.cookie, 'x-csrf-token': u.csrf, ...(json ? { 'content-type': 'application/json' } : {}) });

test('preparación', async () => {
  T = await createTestDb('auditoria');
  process.env.DATABASE_URL = T.url; process.env.NODE_ENV = 'test';
  process.env.APP_SECRET = process.env.APP_SECRET || 'secreto-ficticio-de-pruebas-2026-AUDIT';
  const { createApp } = await import('../src/app.js');
  appRef = await createApp();
  const { createUser } = await import('../src/core/security.js');
  const { crearRfc } = await import('../src/domain/clientes.js');
  const u1 = await createUser(appRef.db, { email: 'contador.uno@ficticio.mx', name: 'CONTADOR UNO FICTICIO', password: 'Contador.Uno.2026' });
  const u2 = await createUser(appRef.db, { email: 'contador.dos@ficticio.mx', name: 'CONTADOR DOS FICTICIO', password: 'Contador.Dos.2026' });
  const r1 = await crearRfc(appRef.db, { userId: u1, rfc: 'XAXX010101000', legalName: 'CLIENTE UNO FICTICIO', taxRegime: '601', catalogo: 'vacio', fiscalYear: 2026 });
  const r2 = await crearRfc(appRef.db, { userId: u2, rfc: 'XAXX010101001', legalName: 'CLIENTE DOS FICTICIO', taxRegime: '605', catalogo: 'vacio', fiscalYear: 2026 });
  server = http.createServer(appRef.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  a = { ...(await entrar('contador.uno@ficticio.mx', 'Contador.Uno.2026')), cid: r1.companyId };
  b = { ...(await entrar('contador.dos@ficticio.mx', 'Contador.Dos.2026')), cid: r2.companyId };
  assert.notEqual(a.cid, b.cid);
  console.log(`  motor: ${engineLabel()} · RFC uno ${a.cid} y RFC dos ${b.cid}`);
});

test('lectura y exportación del RFC ajeno responden 403/404', async () => {
  const rutas = [
    `/api/c/${b.cid}/dashboard`, `/api/c/${b.cid}/cfdi-efos`, `/api/c/${b.cid}/expediente/2026-01`,
    `/api/c/${b.cid}/fiscal/activos`, `/api/c/${b.cid}/pld`, `/api/c/${b.cid}/cfdi-efos.xlsx`,
    `/api/c/${b.cid}/ce-xsd`, `/api/c/${b.cid}/alertas`, `/api/c/${b.cid}/balance`, `/api/c/${b.cid}/boveda`,
  ];
  for (const ruta of rutas) {
    const r = await fetch(`${base}${ruta}`, { headers: H(a) });
    assert.ok([403, 404].includes(r.status), `${ruta} respondió ${r.status}`);
  }
});

test('no puede archivar, eliminar, transferir, invitar ni salir del RFC ajeno', async () => {
  const llamadas = [
    ['POST', `/api/clientes/${b.cid}/archivar`, {}],
    ['POST', `/api/clientes/${b.cid}/eliminar`, { confirmacion: 'XAXX010101001' }],
    ['POST', `/api/clientes/${b.cid}/transferir`, { email: 'contador.uno@ficticio.mx' }],
    ['POST', `/api/clientes/${b.cid}/equipo`, { email: 'contador.uno@ficticio.mx', role: 'auxiliar' }],
    ['GET', `/api/clientes/${b.cid}/equipo`, null],
    ['POST', `/api/clientes/${b.cid}/equipo/quitar`, { userId: 1 }],
    ['POST', `/api/clientes/${b.cid}/salir`, {}],
  ];
  for (const [metodo, ruta, cuerpo] of llamadas) {
    const r = await fetch(`${base}${ruta}`, { method: metodo, headers: H(a, cuerpo !== null), body: cuerpo !== null ? JSON.stringify(cuerpo) : undefined });
    // «Salir» de un RFC donde no es miembro responde 422 con «No tiene acceso»: la acción no se ejecuta.
    const permitidos = ruta.endsWith('/salir') ? [403, 404, 422] : [403, 404];
    assert.ok(permitidos.includes(r.status), `${metodo} ${ruta} respondió ${r.status}`);
  }
  // El RFC ajeno sigue vivo y su dueño lo sigue viendo.
  const mio = await (await fetch(`${base}/api/c/${b.cid}/alertas`, { headers: H(b) })).status;
  assert.equal(mio, 200);
  const cartera = await (await fetch(`${base}/api/clientes`, { headers: H(b) })).json();
  assert.equal(cartera.data.length, 1);
  assert.equal(cartera.data[0].id, b.cid);
});

test('el dueño sí alcanza su RFC y la cartera de cada uno es la suya', async () => {
  const carteraA = await (await fetch(`${base}/api/clientes`, { headers: H(a) })).json();
  assert.equal(carteraA.data.length, 1);
  assert.equal(carteraA.data[0].id, a.cid);
  const ok = await fetch(`${base}/api/c/${a.cid}/alertas`, { headers: H(a) });
  assert.equal(ok.status, 200);
});


test('respaldo y restauración: se restaura el respaldo y se rechaza si no coincide la empresa', async () => {
  const { backupCompany, restoreCompany, readFile } = await import('../src/core/storage.js');
  const { insert } = await import('../src/db/index.js');
  const { nowISO } = await import('../src/core/util.js');
  // Una cuenta marcada para distinguirla tras restaurar.
  await insert(appRef.db, 'accounts', { company_id: b.cid, code: '9999', name: 'CUENTA TESTIGO FICTICIA', type: 'activos', nature: 'D',
    level: 1, is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  const antes = (await appRef.db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [b.cid])).n;
  const bkp = await backupCompany(appRef.db, b.cid, { byUserId: null });
  assert.ok(bkp.size > 1000);
  const { data } = await readFile(appRef.db, bkp.fileId);
  // Se destruye algo y se restaura.
  await appRef.db.run("DELETE FROM accounts WHERE company_id = ? AND code = '9999'", [b.cid]);
  assert.equal(await appRef.db.get("SELECT id FROM accounts WHERE company_id = ? AND code = '9999'", [b.cid]), null);
  await assert.rejects(() => restoreCompany(appRef.db, data, { confirmCompanyId: 999999 }), /no coincide/);
  const r = await restoreCompany(appRef.db, data, { confirmCompanyId: b.cid, byUserId: null });
  assert.ok(r.restored > 0, 'restauró filas');
  const despues = (await appRef.db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ?', [b.cid])).n;
  assert.equal(Number(despues), Number(antes), 'vuelve el mismo número de cuentas');
  assert.ok(await appRef.db.get("SELECT id FROM accounts WHERE company_id = ? AND code = '9999'", [b.cid]), 'la cuenta testigo volvió');
});

test('cierre', async () => {
  await new Promise((r) => server.close(r));
  await appRef.db.close();
  await T.cleanup();
});
