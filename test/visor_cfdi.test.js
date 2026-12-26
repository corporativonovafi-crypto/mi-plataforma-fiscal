/**
 * Visor CFDI: sin duplicados por UUID, categorías con contador, referencia y
 * filtros. Ejecutar: node --test test/visor_cfdi.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ingestXml, listCfdi, contadoresCfdi } from '../src/domain/cfdi.js';
import { nowISO } from '../src/core/util.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');

const T = await createTestDb('visor');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'visor@ficticio.mx', password: 'Visor.Ficticio.2026' });
const RFC = 'DEMO010101AB1';

const fixture = (nombre) => readFileSync(path.join(FIXTURES, nombre));

test('el mismo UUID en tres vías distintas se registra una sola vez', async () => {
  const xml = fixture('cfdi_emitido_clie001.xml');
  const a = await ingestXml(db, { companyId: S.companyId, userId: S.userId, filename: 'individual.xml', buffer: xml });
  assert.equal(a.status, 'nuevo', a.message);

  const b = await ingestXml(db, { companyId: S.companyId, userId: S.userId, filename: 'paquete.zip', buffer: xml });
  assert.equal(b.status, 'duplicado');
  assert.match(b.message, /ya existe/);
  assert.match(b.message, /cargado el \d{4}-\d{2}-\d{2}/);

  const c = await ingestXml(db, { companyId: S.companyId, userId: S.userId, filename: 'descarga-sat.xml', buffer: xml });
  assert.equal(c.status, 'duplicado');

  const n = await db.get('SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ? AND uuid = ?', [S.companyId, a.uuid]);
  assert.equal(Number(n.n), 1, 'un solo registro por UUID y empresa');
  assert.equal(a.cfdiId, b.cfdiId);
});

test('contadores por categoría, clasificados por el RFC de la empresa', async () => {
  await ingestXml(db, { companyId: S.companyId, userId: S.userId, filename: 'recibido.xml', buffer: fixture('cfdi_recibido_prov001.xml') });
  await ingestXml(db, { companyId: S.companyId, userId: S.userId, filename: 'pago.xml', buffer: fixture('cfdi_pago_clie001.xml') });
  const c = await contadoresCfdi(db, S.companyId, RFC);
  assert.ok(c.ingresos >= 1, JSON.stringify(c));
  assert.ok(c.egresos >= 1, JSON.stringify(c));
  assert.ok(c.pagosEmitidos + c.pagosRecibidos >= 1, JSON.stringify(c));
});

test('referencia, notas y etiquetas se filtran y se conservan', async () => {
  const fila = await db.get('SELECT id FROM cfdi WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  await db.run('UPDATE cfdi SET referencia = ?, tags = ? WHERE id = ?', ['OBRA NORTE', 'por revisar,deducible', fila.id]);

  const porRef = await listCfdi(db, S.companyId, { ref: 'OBRA NORTE' });
  assert.equal(porRef.rows.length, 1);
  assert.equal(porRef.rows[0].referencia, 'OBRA NORTE');

  const porEtiqueta = await listCfdi(db, S.companyId, { ref: 'deducible' });
  assert.equal(porEtiqueta.rows.length, 1);

  const total = Number((await db.get('SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ?', [S.companyId])).n);
  const sinAsociar = await listCfdi(db, S.companyId, { asociados: 'no' });
  assert.equal(sinAsociar.rows.length, total);
  const asociados = await listCfdi(db, S.companyId, { asociados: 'si' });
  assert.equal(asociados.rows.length, 0);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
