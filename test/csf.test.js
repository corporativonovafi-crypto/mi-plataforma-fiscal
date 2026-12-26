/**
 * Lectura de la Constancia de Situación Fiscal en PDF: RFC, razón social,
 * régimen y código postal. El PDF de prueba se genera con el propio generador
 * de la plataforma (documento ficticio, no es una constancia del SAT).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderPdf } from '../src/export/pdf.js';
import { leerCsf, leerCsfTexto } from '../src/domain/csf.js';

test('lee RFC, razón social, régimen y código postal de la constancia ficticia', () => {
  console.log('  prueba');
  const buffer = fs.readFileSync('test/fixtures/csf-ficticia.pdf');
  const r = leerCsf(buffer);
  assert.equal(r.rfc, 'DEMO010101AB1');
  assert.equal(r.nombre, 'EMPRESA DEMO FICTICIA SA DE CV');
  assert.equal(r.regimen, '601');
  assert.match(r.regimen_texto, /General de Ley Personas Morales/);
  assert.equal(r.cp, '06000');
  assert.deepEqual(r.avisos, []);
});

test('un PDF sin los datos avisa qué falta en lugar de inventar', () => {
  const buffer = renderPdf({ title: 'Otro documento', subtitle: 'Sin datos fiscales', company: 'X', rfc: 'XAXX010101000', period: '2026-01-01',
    columns: [{ header: 'A', key: 'a' }], rows: [['nada']], generatedAt: new Date() });
  const r = leerCsf(buffer);
  // El encabezado del PDF trae su propio RFC; lo que no hay es régimen, C.P. ni razón social.
  assert.equal(r.regimen, '');
  assert.equal(r.cp, '');
  assert.equal(r.nombre, '');
  assert.ok(r.avisos.length >= 3, `avisos: ${r.avisos.join(' | ')}`);
});

test('lee un texto con las etiquetas pegadas (como llega del extractor)', () => {
  const r = leerCsfTexto('ConstanciaDENOMINACIÓNO RAZÓN SOCIAL: CLIENTE FICTICIO SA DE CVRFC: CLIE010101CC3RFC: CLIE010101CC3Régimen: 605 - Sueldos y SalariosC.P.: 64000Página 1 de 1');
  assert.equal(r.rfc, 'CLIE010101CC3');
  assert.equal(r.regimen, '605');
  assert.equal(r.cp, '64000');
  assert.match(r.nombre, /CLIENTE FICTICIO SA DE CV/);
});

test('un archivo que no es PDF se rechaza con 422', () => {
  assert.throws(() => leerCsf(Buffer.from('no soy un pdf')), (e) => e.status === 422 && /PDF/.test(e.message));
});
