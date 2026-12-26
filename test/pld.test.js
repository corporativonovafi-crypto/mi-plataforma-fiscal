/**
 * Bloque 5 · PLD: umbral en UMA, detección desde CFDI, acumulado por tercero,
 * calendario de avisos y expediente.
 *
 * Caso: UMA ficticia 100.00, umbral 1,605 UMA = 160,500.00.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { guardarUmbral, configurar, umbralEnPesos, detectarDesdeCfdi, acumulado, calendario,
  presentarAviso, guardarExpediente, listarExpedientes, operacionManual, fechaLimiteAviso } from '../src/domain/pld.js';

let db; let T; let empresa;

test('preparación', async () => {
  T = await createTestDb('pld');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'pld@ficticio.mx', password: 'Pld.Ficticio.2026' });
  empresa = S.companyId;
  await db.run("INSERT INTO indices_economicos (clave, fecha, valor, fuente) VALUES ('UMA','2026-02-01',100,'UMA ficticia de prueba')");
  console.log(`  motor: ${engineLabel()}`);
});

test('umbral: 1,605 UMA × 100.00 = 160,500.00', async () => {
  console.log('  prueba');
  await guardarUmbral(db, { actividad: 'comercio_exterior', descripcion: 'Comercio exterior', umbralUma: 1605, fuente: 'LFPIORPI art. 17 (ejemplo ficticio)', vigenciaDesde: '2026-01-01' });
  await configurar(db, { companyId: empresa, actividad: 'comercio_exterior' });
  const u = await umbralEnPesos(db, empresa, '2026-02-10');
  assert.equal(u.uma, 100);
  assert.equal(u.umbral_uma, 1605);
  assert.equal(u.umbral_pesos, 16050000, '160,500.00');
});

test('detección desde CFDI: dos CFDI en efectivo, uno alcanza el umbral y se acumulan por tercero', async () => {
  const alta = async (uuid, rfc, nombre, total, forma) => insert(db, 'cfdi', {
    company_id: empresa, uuid, version: '4.0', type: 'I', fecha: '2026-02-14T10:00:00', subtotal: Math.round(total / 1.16),
    iva_trasladado: total - Math.round(total / 1.16), total, moneda: 'MXN', is_issued: 1, forma_pago: forma,
    rfc_emisor: 'DEMO010101AB1', nombre_emisor: 'EMPRESA DEMO FICTICIA', rfc_receptor: rfc, nombre_receptor: nombre,
    estado_sat: 'vigente', created_at: nowISO(), updated_at: nowISO(),
  });
  await alta('PLD-1', 'CLIE010101CC3', 'CLIENTE UNO FICTICIO', 10000000, '01'); // 100,000.00 en efectivo
  await alta('PLD-2', 'CLIE010101CC3', 'CLIENTE UNO FICTICIO', 8000000, '01'); // 80,000.00 en efectivo
  await alta('PLD-3', 'CLIE020202DD4', 'CLIENTE DOS FICTICIO', 5000000, '03'); // transferencia: no cuenta

  const r = await detectarDesdeCfdi(db, { companyId: empresa, periodo: '2026-02' });
  assert.equal(r.cfdis_en_efectivo, 2);
  assert.equal(r.nuevas, 2);
  // Repetir no duplica.
  const r2 = await detectarDesdeCfdi(db, { companyId: empresa, periodo: '2026-02' });
  assert.equal(r2.nuevas, 0);

  const acu = await acumulado(db, empresa, '2026-02');
  assert.equal(acu.terceros.length, 1, 'sólo el cliente con efectivo');
  assert.equal(acu.terceros[0].monto, 18000000, '180,000.00 acumulados');
  assert.equal(acu.terceros[0].relevante, 1, 'supera los 160,500.00');
  // Operación manual pequeña: no es relevante.
  const m = await operacionManual(db, { companyId: empresa, fecha: '2026-02-20', tercero: 'CLIENTE TRES FICTICIO', rfc: 'CLIE030303EE5', monto: 500000 });
  assert.equal(m.relevante, false);
});

test('calendario: el aviso vence el 17 del mes siguiente y se registra con folio', async () => {
  assert.equal(fechaLimiteAviso('2026-02'), '2026-03-17');
  assert.equal(fechaLimiteAviso('2026-12'), '2027-01-17');
  const c = await calendario(db, empresa, '2026-02');
  assert.equal(c.requiere_aviso, true);
  assert.equal(c.acumulado, 18500000, '180,000.00 + 5,000.00');
  assert.equal(c.fecha_limite, '2026-03-17');
  assert.equal(c.presentado, 0);
  await assert.rejects(() => presentarAviso(db, { companyId: empresa, periodo: '2026-02', folio: '' }), /folio/);
  await presentarAviso(db, { companyId: empresa, periodo: '2026-02', folio: 'AV-2026-001', acuse: 'acuse-ficticio.pdf' });
  const c2 = await calendario(db, empresa, '2026-02');
  assert.equal(c2.presentado, 1);
  assert.equal(c2.folio, 'AV-2026-001');
});

test('expediente del cliente: completo sólo con identificación y comprobante', async () => {
  await guardarExpediente(db, { companyId: empresa, rfc: 'CLIE010101CC3', nombre: 'CLIENTE UNO FICTICIO', identificacion: true, comprobanteDomicilio: false, pep: true, riesgo: 'alto' });
  const l = await listarExpedientes(db, empresa);
  assert.equal(l.length, 1);
  assert.equal(l[0].completo, false);
  await guardarExpediente(db, { companyId: empresa, rfc: 'CLIE010101CC3', nombre: 'CLIENTE UNO FICTICIO', identificacion: true, comprobanteDomicilio: true });
  const l2 = await listarExpedientes(db, empresa);
  assert.equal(l2.length, 1, 'se reemplaza, no se duplica');
  assert.equal(l2[0].completo, true);
  await assert.rejects(() => guardarExpediente(db, { companyId: empresa, rfc: 'X' }), /RFC inválido/);
});


test('archivo del aviso: CSV y XML con el acumulado, y el periodo sin operaciones da informe en ceros en PDF', async () => {
  const { archivoAviso, informeCeros } = await import('../src/domain/pld.js');
  const a = await archivoAviso(db, empresa, '2026-02');
  assert.equal(a.en_ceros, false);
  assert.equal(a.acumulado, 18500000, '180,000.00 + 5,000.00');
  assert.equal(a.relevantes, 1, 'un tercero alcanza el umbral');
  assert.match(a.csv, /CLIE010101CC3/);
  assert.match(a.csv, /185000\.00/);
  assert.match(a.xml, /<acumulado>185000\.00<\/acumulado>/);
  assert.match(a.xml, /<en_ceros>NO<\/en_ceros>/);
  // Periodo sin operaciones: informe en ceros en PDF.
  const pdf = await informeCeros(db, empresa, '2026-05');
  assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-');
  const b = await archivoAviso(db, empresa, '2026-05');
  assert.equal(b.en_ceros, true);
  assert.match(b.xml, /<en_ceros>SI<\/en_ceros>/);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
