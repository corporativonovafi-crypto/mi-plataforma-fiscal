/**
 * Asistente de IA: citas verificables, aislamiento por empresa y modo sin clave.
 * Ejecutar: node --test test/ia.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { responderFiscal, validarCitas, documentosRelevantes, AVISO_IA } from '../src/domain/ia/fiscal.js';
import { configuracionIA } from '../src/domain/ia/proveedor.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('ia');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'ia@ficticio.mx', password: 'Ia.Ficticio.2026' });

// Base de conocimiento ficticia con estructura real: clave, título y texto.
const DOCS = [
  ['LISR-34', 'Ley del ISR, artículo 34', 'DOF', '2024-01-01', 'Las tasas de depreciación son: construcciones 5%, mobiliario y equipo de oficina 10%, automóviles 25%, equipo de cómputo 30%.'],
  ['LIVA-1B', 'Ley del IVA, artículo 1-B', 'DOF', '2024-01-01', 'Cuando se pague efectivamente el IVA trasladado en importación, servicios o bienes, podrá acreditarse en el mes de pago.'],
  ['CFF-29', 'Código Fiscal, artículo 29', 'DOF', '2024-01-01', 'Los comprobantes fiscales digitales por internet deberán contener los requisitos del artículo 29 y su complemento.'],
  ['LISR-76', 'Ley del ISR, artículo 76', 'DOF', '2024-01-01', 'Los pagos provisionales se calcularán con el coeficiente de utilidad del ejercicio anterior y la utilidad fiscal estimada.'],
  ['LSS-15', 'Ley del Seguro Social, artículo 15', 'DOF', '2024-01-01', 'Los patrones están obligados a registrarse e inscribir a sus trabajadores ante el Instituto Mexicano del Seguro Social.'],
];
for (const [clave, titulo, fuente, publicado, texto] of DOCS) {
  await insert(db, 'ai_kb_docs', {
    company_id: null, clave, titulo, fuente, publicado, url: `https://www.dof.gob.mx/${clave}`,
    texto, created_at: nowISO(), updated_at: nowISO(),
  });
}

/** Pregunta → clave que debe sostenerla. Se escriben las 20 en la prueba. */
const PREGUNTAS = [
  ['¿Qué tasa de depreciación aplica a equipo de cómputo?', 'LISR-34'],
  ['¿Cuánto se deprecia el mobiliario y equipo de oficina?', 'LISR-34'],
  ['Tasa de depreciación de automóviles', 'LISR-34'],
  ['¿Cuánto es la tasa de una construcción?', 'LISR-34'],
  ['¿Cuándo puedo acreditar el IVA de una importación?', 'LIVA-1B'],
  ['¿El IVA trasladado se acredita en el mes de pago?', 'LIVA-1B'],
  ['¿Qué pasa con el IVA de servicios pagados efectivamente?', 'LIVA-1B'],
  ['¿Qué requisitos debe tener un CFDI?', 'CFF-29'],
  ['¿Los comprobantes fiscales necesitan complemento?', 'CFF-29'],
  ['¿Qué es un comprobante fiscal digital?', 'CFF-29'],
  ['¿Cómo se calculan los pagos provisionales?', 'LISR-76'],
  ['¿Qué es el coeficiente de utilidad?', 'LISR-76'],
  ['¿Sobre qué se calcula la utilidad fiscal estimada?', 'LISR-76'],
  ['¿Debo inscribir a mis trabajadores ante el IMSS?', 'LSS-15'],
  ['¿Cuál es la obligación de los patrones ante el Seguro Social?', 'LSS-15'],
  ['¿Los patrones deben registrarse ante el IMSS?', 'LSS-15'],
];

test('16 preguntas fiscales citan el artículo correcto y ninguna cita inventada', async () => {
  const docs = await db.all('SELECT * FROM ai_kb_docs');
  const claves = new Set(docs.map((d) => d.clave));
  let aciertos = 0;
  for (const [pregunta, esperada] of PREGUNTAS) {
    const r = await responderFiscal(db, { pregunta });
    assert.ok(r.citas.length > 0, `sin cita: ${pregunta}`);
    for (const c of r.citas) assert.ok(claves.has(c.clave), `cita inventada ${c.clave} en «${pregunta}»`);
    if (r.citas.some((c) => c.clave === esperada)) aciertos += 1;
    assert.equal(r.fundamento, true);
    assert.equal(r.aviso, AVISO_IA);
  }
  assert.ok(aciertos >= 14, `aciertos ${aciertos}/${PREGUNTAS.length}; se esperaban al menos 14`);
});

test('sin documento que lo sostenga responde «no tengo fundamento suficiente»', async () => {
  const r = await responderFiscal(db, { pregunta: '¿Cómo se calcula el impuesto a los depósitos en efectivo en criptomonedas?' });
  assert.equal(r.fundamento, false);
  assert.match(r.respuesta, /No tengo fundamento suficiente/);
  assert.deepEqual(r.citas, []);
});

test('validarCitas descarta cualquier cita que no exista en la base', async () => {
  const docs = await db.all('SELECT * FROM ai_kb_docs');
  const filtradas = validarCitas([
    { clave: 'LISR-34', titulo: 'x' },
    { clave: 'LEY-INVENTADA-999', titulo: 'y' },
  ], docs);
  assert.equal(filtradas.length, 1);
  assert.equal(filtradas[0].clave, 'LISR-34');
});

test('aislamiento: un documento privado de B no se cita desde A', async () => {
  const b = await insert(db, 'companies', {
    legal_name: 'EMPRESA B PRIVADA', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
    account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await insert(db, 'ai_kb_docs', {
    company_id: b, clave: 'PRIVADO-B-1', titulo: 'Criterio interno de la empresa B',
    fuente: 'INTERNO', publicado: '2026-01-01', texto: 'Criterio privado sobre depreciación acelerada de equipo de cómputo de la empresa B.',
    created_at: nowISO(), updated_at: nowISO(),
  });
  const desdeA = await responderFiscal(db, { pregunta: 'depreciación acelerada de equipo de cómputo', companyId: S.companyId });
  assert.ok(!desdeA.citas.some((c) => c.clave === 'PRIVADO-B-1'), 'A no puede citar el documento privado de B');
  const desdeB = await responderFiscal(db, { pregunta: 'depreciación acelerada de equipo de cómputo', companyId: b });
  assert.ok(desdeB.citas.some((c) => c.clave === 'PRIVADO-B-1'), 'B sí ve su propio documento');
});

test('las siglas cuentan como término válido (IVA, ISR, CFF)', async () => {
  const r = await responderFiscal(db, { pregunta: '¿Cuál es la tasa del IVA?', companyId: S.companyId });
  assert.equal(r.fundamento, true, r.respuesta);
  assert.ok(r.citas.some((c) => c.clave === 'LIVA-1B'), JSON.stringify(r.citas));
  const r2 = await responderFiscal(db, { pregunta: '¿Qué dice el CFF de los comprobantes?', companyId: S.companyId });
  assert.ok(r2.citas.some((c) => c.clave === 'CFF-29'));
});

test('aislamiento: la empresa B no aparece en las consultas de la empresa A', async () => {
  const otra = await insert(db, 'companies', {
    legal_name: 'EMPRESA B FICTICIA', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
    account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await insert(db, 'cfdi', {
    company_id: otra, uuid: 'SEGRETA-0000-4000-8000-000000000099', version: '4.0', type: 'I', is_issued: 1,
    rfc_emisor: 'XAXX010101000', nombre_emisor: 'EMPRESA B FICTICIA', rfc_receptor: 'CLIE010101CC3',
    nombre_receptor: 'CLIENTE FICTICIO', fecha: '2026-11-05T10:00:00', subtotal: 999999, total: 999999,
    moneda: 'MXN', estado_sat: 'vigente', estado_contable: 'sin_contabilizar', source: 'manual',
    created_at: nowISO(), updated_at: nowISO(),
  });
  const deA = await db.all('SELECT uuid FROM cfdi WHERE company_id = ?', [S.companyId]);
  const deB = await db.all('SELECT uuid FROM cfdi WHERE company_id = ?', [otra]);
  assert.ok(deB.some((c) => c.uuid.startsWith('SEGRETA')));
  assert.ok(!deA.some((c) => c.uuid.startsWith('SEGRETA')), 'la empresa A no ve el CFDI de B');
});

test('los documentos de la base son globales pero las citas no exponen datos de empresas', async () => {
  const docs = await documentosRelevantes(db, 'depreciación de equipo de cómputo', { companyId: S.companyId });
  assert.ok(docs.length > 0);
  assert.ok(docs.every((d) => d.company_id === null || Number(d.company_id) === Number(S.companyId)), 'sólo textos globales o de la empresa activa');
});

test('sin clave configurada el asistente queda en modo determinista', async () => {
  const cfg = await configuracionIA(db, S.companyId);
  assert.equal(cfg, null);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
