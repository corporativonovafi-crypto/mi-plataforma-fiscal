/**
 * Migración desde CONTPAQi con archivos FICTICIOS generados aquí mismo.
 * Ejecutar: node --test test/migracion.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat } from '../src/domain/sat_catalogo.js';
import { importarCatalogo, importarBalanza, compararBalanza } from '../src/domain/migracion.js';
import { changeStatus } from '../src/domain/polizas.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('migracion');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'mig@ficticio.mx', password: 'Mig.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const empresa = await insert(db, 'companies', {
  legal_name: 'DESPACHO MIGRADO SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
  account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
  created_at: nowISO(), updated_at: nowISO(),
});
await crearCatalogoSat(db, { companyId: empresa, userId: S.userId, mask: '3-2-4' });
await insert(db, 'periods', {
  company_id: empresa, year: 2026, month: 10, status: 'abierto',
  opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
});

const csv = (filas) => Buffer.from(filas.join('\n'), 'utf8');

test('paso 1: importa el catálogo exportado conservando códigos y agrupadores', async () => {
  const archivo = csv([
    'codigo,descripcion,cuenta_superior,naturaleza,tipo,codigo_agrupador,acepta',
    '102010001,BBVA 1234,10201,D,activo,102.01,Si',
    '102010002,SANTANDER 5678,10201,D,activo,102.01,Si',
  ]);
  const r = await importarCatalogo(db, { companyId: empresa, userId: S.userId, buffer: archivo, nombre: 'catalogo.csv' });
  assert.equal(r.created, 2, JSON.stringify(r.errors));
  const cuenta = await db.get("SELECT * FROM accounts WHERE company_id = ? AND code = '102010001'", [empresa]);
  assert.equal(cuenta.name, 'BBVA 1234');
  assert.equal(cuenta.sat_code, '102.01');
  assert.equal(cuenta.level, 3);
});

test('paso 2: la balanza que cuadra genera la póliza de apertura', async () => {
  const archivo = csv([
    'codigo,nombre,saldo',
    '102010001,BBVA 1234,150000.00',
    '102010002,SANTANDER 5678,-50000.00',
    '30101,CAPITAL SOCIAL,-100000.00',
  ]);
  const r = await importarBalanza(db, {
    companyId: empresa, userId: S.userId, buffer: archivo, nombre: 'balanza.csv', fecha: '2026-10-31',
  });
  assert.equal(r.cuentas, 3);
  assert.ok(r.polizaId);
  const poliza = await db.get('SELECT * FROM polizas WHERE id = ?', [r.polizaId]);
  assert.equal(poliza.type, 'D');
  assert.match(poliza.concept, /APERTURA/);
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ?', [r.polizaId]);
  const debe = lineas.reduce((a, l) => a + Number(l.debit), 0);
  const haber = lineas.reduce((a, l) => a + Number(l.credit), 0);
  assert.equal(debe, 15000000, 'un solo cargo por 150,000.00');
  assert.equal(haber, 15000000);
});

test('paso 2: si la balanza no cuadra se detiene y dice la diferencia', async () => {
  const archivo = csv([
    'codigo,nombre,saldo',
    '102010001,BBVA 1234,100.00',
    '30101,CAPITAL SOCIAL,-90.00',
  ]);
  await assert.rejects(
    () => importarBalanza(db, { companyId: empresa, userId: S.userId, buffer: archivo, nombre: 'descuadre.csv' }),
    (e) => e.status === 422 && /diferencia es 10\.00/.test(e.message),
  );
  const n = await db.get("SELECT COUNT(*) AS n FROM polizas WHERE company_id = ? AND concept LIKE '%APERTURA%'", [empresa]);
  assert.equal(Number(n.n), 1, 'no se creó una segunda apertura');
});

test('paso 2: si falta una cuenta no se crea la póliza', async () => {
  const archivo = csv([
    'codigo,nombre,saldo',
    '102010001,BBVA 1234,50.00',
    '99999,CUENTA QUE NO EXISTE,-50.00',
  ]);
  await assert.rejects(
    () => importarBalanza(db, { companyId: empresa, userId: S.userId, buffer: archivo, nombre: 'faltan.csv' }),
    /Faltan 1 cuenta/,
  );
});

test('paso 4: la comprobación detecta la cuenta con diferencia', async () => {
  // La apertura nace en borrador: se autoriza y contabiliza antes de comparar.
  const abierta = await db.get("SELECT id FROM polizas WHERE company_id = ? AND concept LIKE '%APERTURA%'", [empresa]);
  for (const status of ['autorizada', 'contabilizada']) {
    await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: abierta.id, status });
  }
  const archivo = csv([
    'codigo,nombre,saldo',
    '102010001,BBVA 1234,150000.00',
    '102010002,SANTANDER 5678,-50000.00',
    '30101,CAPITAL SOCIAL,-100000.00',
  ]);
  const r = await compararBalanza(db, { companyId: empresa, buffer: archivo, nombre: 'balanza.csv', to: '2026-10-31' });
  assert.equal(r.cuadra, true, JSON.stringify(r.diferencias));

  const alterada = csv([
    'codigo,nombre,saldo',
    '102010001,BBVA 1234,140000.00',
    '102010002,SANTANDER 5678,-50000.00',
    '30101,CAPITAL SOCIAL,-90000.00',
  ]);
  const r2 = await compararBalanza(db, { companyId: empresa, buffer: alterada, nombre: 'otra.csv', to: '2026-10-31' });
  assert.equal(r2.cuadra, false);
  assert.equal(r2.diferencias.length, 2);
  assert.equal(r2.diferencias[0].diferencia, 10000);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
