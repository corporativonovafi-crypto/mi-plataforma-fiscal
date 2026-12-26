/**
 * Bloque 3 · Cumplimiento (primera parte): listas 69/69-B y bóveda de accesos.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { createUser } from '../src/core/security.js';
import { cargarLista, cruzar, parsearLista } from '../src/domain/efos.js';
import { guardar, listar, revelar, duplicar, revocarItem, reactivarItem, listarBitacora } from '../src/domain/boveda.js';

let db; let T; let empresa; let userId;

test('preparación', async () => {
  process.env.APP_SECRET = process.env.APP_SECRET || 'secreto-de-pruebas-ficticias-2026';
  T = await createTestDb('cumplimiento');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'cumpl@ficticio.mx', password: 'Cumplimiento.2026' });
  empresa = S.companyId; userId = S.userId;
  console.log(`  motor: ${engineLabel()}`);
});

test('E1-f · la lista 69-B se carga y cruza contra los CFDI con importes', async () => {
  console.log('  prueba');
  // Tres CFDI: recibido de un proveedor listado, emitido a un cliente no listado y recibido de otro proveedor.
  const alta = async (uuid, isIssued, emisor, nombreE, receptor, nombreR, total) => insert(db, 'cfdi', {
    company_id: empresa, uuid, version: '4.0', type: 'I', fecha: '2026-03-10T10:00:00', subtotal: Math.round(total / 1.16),
    iva_trasladado: total - Math.round(total / 1.16), total, moneda: 'MXN', is_issued: isIssued,
    rfc_emisor: emisor, nombre_emisor: nombreE, rfc_receptor: receptor, nombre_receptor: nombreR,
    estado_sat: 'vigente', created_at: nowISO(), updated_at: nowISO(),
  });
  await alta('EFOS-1', 0, 'PROV010101AA1', 'PROVEEDOR LISTADO SA DE CV', 'DEMO010101AB1', 'EMPRESA DEMO FICTICIA', 116000);
  await alta('EFOS-2', 1, 'DEMO010101AB1', 'EMPRESA DEMO FICTICIA', 'CLIE010101CC3', 'CLIENTE FICTICIO SA DE CV', 58000);
  await alta('EFOS-3', 0, 'PROV020202BB2', 'PROVEEDOR LIMPIO SA DE CV', 'DEMO010101AB1', 'EMPRESA DEMO FICTICIA', 232000);

  const csv = [
    'No.,RFC,Nombre del Contribuyente,Situación del contribuyente,Publicación',
    '1,PROV010101AA1,PROVEEDOR LISTADO SA DE CV,Presunto,2026-02-15',
    '2,OTRO010101XX1,OTRO PROVEEDOR SA DE CV,Definitivo,2026-02-15',
  ].join('\n');
  assert.equal(parsearLista(csv).length, 2, 'detecta los dos RFC');
  const r = await cargarLista(db, { texto: csv, lista: '69B', publicado: '2026-02-15' });
  assert.equal(r.cargados, 2);

  const cruce = await cruzar(db, empresa);
  assert.equal(cruce.afectados.length, 1, 'sólo el proveedor listado');
  assert.equal(cruce.afectados[0].rfc, 'PROV010101AA1');
  assert.equal(cruce.afectados[0].situacion, 'presunto');
  assert.equal(cruce.afectados[0].sentido, 'recibido');
  assert.equal(cruce.afectados[0].total, 116000);
  assert.equal(cruce.total, 116000);

  // Si el cliente también está en la lista, aparece como emitido.
  await cargarLista(db, { texto: 'CLIE010101CC3,CLIENTE FICTICIO SA DE CV,Definitivo,2026-02-20', lista: '69', publicado: '2026-02-20' });
  const cruce2 = await cruzar(db, empresa);
  assert.equal(cruce2.afectados.length, 2);
  assert.equal(cruce2.total, 174000);
  // Recargar la misma lista y fecha no duplica.
  await cargarLista(db, { texto: csv, lista: '69B', publicado: '2026-02-15' });
  const n = await db.get("SELECT COUNT(*) AS n FROM efos WHERE lista = '69B'");
  assert.equal(Number(n.n), 2);
});

test('E1-b · bóveda: se cifra, no se devuelve en el listado y ver exige reautenticación', async () => {
  const r = await guardar(db, { companyId: empresa, userId, kind: 'imss', title: 'IDSE del despacho', username: 'admin.imss', secret: 'Clave.Ficticia.IMSS', url: 'https://idse.imss.gob.mx', notes: 'ficticio' });
  assert.ok(r.id > 0);
  const items = await listar(db, empresa);
  assert.equal(items.length, 1);
  assert.equal(items[0].has_secret, 1);
  assert.equal(items[0].secret, undefined, 'el listado no trae la contraseña');
  const crudo = await db.get('SELECT secret FROM vault_items WHERE id = ?', [r.id]);
  assert.match(crudo.secret, /^v1:/, 'guardada cifrada');
  assert.ok(!crudo.secret.includes('Clave.Ficticia.IMSS'));

  const user = await db.get('SELECT * FROM users WHERE id = ?', [userId]);
  await assert.rejects(() => revelar(db, { companyId: empresa, itemId: r.id, user, password: 'otra-cosa', ip: '127.0.0.1' }), /Confirme su contraseña/);
  const negado = await db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'boveda.ver_denegado'");
  assert.equal(Number(negado.n), 1, 'el intento fallido queda en bitácora');
  const ok = await revelar(db, { companyId: empresa, itemId: r.id, user, password: 'Cumplimiento.2026', ip: '127.0.0.1' });
  assert.equal(ok.secreto, 'Clave.Ficticia.IMSS');
  // La bitácora del acceso trae su alta, el intento negado y la consulta buena, en orden.
  const bit = await listarBitacora(db, { companyId: empresa, itemId: r.id });
  assert.deepEqual(bit.map((x) => x.accion), ['boveda.ver', 'boveda.ver_denegado', 'boveda.guardar']);
  assert.ok(bit[0].usuario && bit[0].ip === '127.0.0.1');
  assert.equal(ok.visible_hasta_seg, 30);
  const visto = await db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'boveda.ver'");
  assert.equal(Number(visto.n), 1, 'la consulta queda en bitácora');

  // Otra empresa no ve ni abre el acceso.
  const otra = await createUser(db, { email: 'otra@ficticio.mx', name: 'OTRA FICTICIA', password: 'Otra.Empresa.2026' });
  assert.equal((await listar(db, otra)).length, 0);

  // Duplicar deja dos accesos; revocar uno deja el otro vivo y bloquea su consulta.
  const copia = await duplicar(db, { companyId: empresa, itemId: r.id, userId });
  assert.equal((await listar(db, empresa)).length, 2);
  await revocarItem(db, { companyId: empresa, itemId: copia.id, adminId: userId, ip: '127.0.0.1' });
  await assert.rejects(() => revelar(db, { companyId: empresa, itemId: copia.id, user, password: 'Cumplimiento.2026', ip: '127.0.0.1' }), /revocado/);
  const viva = await revelar(db, { companyId: empresa, itemId: r.id, user, password: 'Cumplimiento.2026', ip: '127.0.0.1' });
  assert.equal(viva.secreto, 'Clave.Ficticia.IMSS', 'el acceso original sigue disponible');
  await assert.rejects(() => revocarItem(db, { companyId: empresa, itemId: copia.id, adminId: userId, ip: '127.0.0.1' }), /ya estaba revocado/);
  // Reactivarlo lo vuelve a dejar consultable y no se puede reactivar el que nunca se revocó.
  await reactivarItem(db, { companyId: empresa, itemId: copia.id, adminId: userId, ip: '127.0.0.1' });
  const revivido = await revelar(db, { companyId: empresa, itemId: copia.id, user, password: 'Cumplimiento.2026', ip: '127.0.0.1' });
  assert.equal(revivido.secreto, 'Clave.Ficticia.IMSS');
  await assert.rejects(() => reactivarItem(db, { companyId: empresa, itemId: copia.id, adminId: userId, ip: '127.0.0.1' }), /no está revocado/);
});

test('E1-a · el .cer da RFC, serie y fechas, y el semáforo avisa a 60/30/7 y al vencer', async () => {
  const fs = await import('node:fs');
  const { parseCer, estadoVigencia, registrar, tablero } = await import('../src/domain/sellos.js');
  const cer = fs.readFileSync('test/fixtures/ficticio.cer');
  const c = parseCer(cer);
  assert.equal(c.rfc, 'DEMO010101AB1');
  assert.equal(c.nombre, 'EMPRESA DEMO FICTICIA SA DE CV');
  assert.equal(c.serie, '1A058F68C5A560D29');
  assert.equal(c.inicio, '2026-12-22');
  assert.equal(c.fin, '2027-02-05');
  assert.deepEqual(estadoVigencia(c.fin, '2026-12-23'), { dias: 44, estado: 'aviso', alerta: '60' });
  assert.equal(estadoVigencia(c.fin, '2027-01-20').alerta, '30');
  assert.equal(estadoVigencia(c.fin, '2027-02-01').alerta, '7');
  assert.equal(estadoVigencia(c.fin, '2027-02-10').estado, 'vencido');

  const r = await registrar(db, { companyId: empresa, userId, buffer: cer, tipo: 'CSD' });
  assert.ok(r.id > 0);
  const tab = await tablero(db, empresa, '2026-12-23');
  assert.equal(tab[0].rfc, 'DEMO010101AB1');
  assert.equal(tab[0].alerta, '60');
});

test('E1-d · buzón con plazo en días hábiles', async () => {
  const { diasHabiles, registrar, listar } = await import('../src/domain/buzon.js');
  assert.equal(diasHabiles('2026-03-02', 5, []), '2026-03-09', 'lunes + 5 hábiles = lunes siguiente');
  await insert(db, 'dias_inhabiles', { company_id: empresa, fecha: '2026-03-05', descripcion: 'inhábil ficticio' });
  assert.equal(diasHabiles('2026-03-02', 5, ['2026-03-05']), '2026-03-10', 'el inhábil recorre un día');
  const r = await registrar(db, { companyId: empresa, buzon: 'SAT', fecha: '2026-03-02', autoridad: 'SAT', tipo: 'Requerimiento', plazoDias: 5 });
  assert.equal(r.vencimiento, '2026-03-10');
  const lista = await listar(db, empresa, '2026-03-15');
  assert.equal(lista[0].situacion, 'vencida');
  const lista2 = await listar(db, empresa, '2026-03-08');
  assert.equal(lista2[0].situacion, 'por_vencer');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
