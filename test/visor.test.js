/**
 * A · Carga sólo del RFC de la empresa: de un ZIP con tres XML (uno emitido,
 * uno recibido y uno ajeno) se cargan dos y se rechaza el ajeno con su motivo.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { ingestZip } from '../src/domain/cfdi.js';
import { buildZip } from '../src/export/xlsx.js';

const FIX = path.join(process.cwd(), 'fixtures');
let db; let T; let empresa;

test('preparación', async () => {
  T = await createTestDb('visor');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'visor@ficticio.mx', password: 'Visor.Ficticio.2026' });
  empresa = S.companyId;
  console.log(`  motor: ${engineLabel()}`);
});

test('A · ZIP con 3 XML: 2 cargados y 1 rechazado por no ser de la empresa', async () => {
  const emitido = fs.readFileSync(path.join(FIX, 'cfdi_emitido_clie001.xml'));
  const recibido = fs.readFileSync(path.join(FIX, 'cfdi_recibido_prov001.xml'));
  const ajeno = Buffer.from(recibido.toString('utf8').replaceAll('DEMO010101AB1', 'AJEN010101ZZ9').replaceAll('PROV010101AA1', 'OTRO010101XX1'), 'utf8');
  const zip = buildZip([
    { name: 'emitido.xml', data: emitido },
    { name: 'recibido.xml', data: recibido },
    { name: 'ajeno.xml', data: ajeno },
  ]);
  const company = await db.get('SELECT * FROM companies WHERE id = ?', [empresa]);
  const r = await ingestZip(db, { companyId: empresa, company, userId: 1, buffer: zip, filename: 'tres.zip' });
  assert.equal(r.nuevos, 2, 'se cargan el emitido y el recibido');
  assert.equal(r.errores, 1, 'se rechaza el ajeno');
  assert.match(r.detalles[0], /no es de DEMO010101AB1/);
  assert.match(r.detalles[0], /emisor OTRO010101XX1, receptor AJEN010101ZZ9/);
  const n = await db.get('SELECT COUNT(*) AS n FROM cfdi WHERE company_id = ?', [empresa]);
  assert.ok(Number(n.n) >= 2);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
