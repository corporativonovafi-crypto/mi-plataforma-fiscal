/**
 * XSD de Contabilidad Electrónica: carga del esquema y revisión del XML del
 * catálogo contra él (raíz, namespace, atributos obligatorios, elementos
 * permitidos). El XSD de la prueba es ficticio y reproduce el subconjunto que
 * genera la plataforma; el oficial lo carga el usuario.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate } from '../src/db/index.js';
import { seedDemo } from '../src/db/seed.js';
import { analizarXsd, revisarXml, guardarXsd, listarXsd, validarContra } from '../src/domain/ce_xsd.js';
import { buildCatalogoXml } from '../src/domain/sat/ce.js';

let db; let T; let empresa; let userId; let xml;

test('preparación', async () => {
  T = await createTestDb('ce_xsd');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'ce.xsd@ficticio.mx', password: 'Ce.Xsd.2026' });
  empresa = S.companyId; userId = S.userId;
  const company = await db.get('SELECT * FROM companies WHERE id = ?', [empresa]);
  xml = (await buildCatalogoXml(db, company, { year: 2026, month: 3 })).xml;
  console.log(`  motor: ${engineLabel()}`);
});

test('el XSD se analiza y el XML del catálogo pasa la revisión', async () => {
  console.log('  prueba');
  const xsdTexto = fs.readFileSync('test/fixtures/catalogo-mini.xsd', 'utf8');
  const x = analizarXsd(xsdTexto);
  assert.equal(x.root, 'Catalogo');
  assert.deepEqual(x.requeridosRoot.sort(), ['Anio', 'Mes', 'RFC', 'TotalCtas', 'Version']);
  assert.deepEqual(x.elementos.Cta.requeridos.sort(), ['Desc', 'NumCta']);
  const g = await guardarXsd(db, { tipo: 'catalogo', contenido: xsdTexto, version: '1.3', userId });
  assert.match(g.sha256, /^[0-9a-f]{64}$/);
  assert.equal((await listarXsd(db)).length, 1);
  const r = await validarContra(db, { tipo: 'catalogo', xml });
  assert.equal(r.ok, true, r.problemas.join(' | '));
  assert.ok(r.revisados > 100, `revisiones: ${r.revisados}`);
  assert.equal(r.xsdRoot, 'Catalogo');
});

test('detecta atributo obligatorio ausente, atributo no declarado, elemento desconocido y raíz equivocada', async () => {
  const x = analizarXsd(fs.readFileSync('test/fixtures/catalogo-mini.xsd', 'utf8'));
  // Quitar NumCta de la primera cuenta.
  const sinNumCta = xml.replace(/NumCta="[^"]*"/, '');
  const r1 = revisarXml(sinNumCta, x);
  assert.equal(r1.ok, false);
  assert.ok(r1.problemas.some((p) => /Falta el atributo obligatorio NumCta en <Cta>/.test(p)), r1.problemas.join(' | '));
  // Atributo que el XSD no declara.
  const conExtra = xml.replace('<catalogocuentas:Cta ', '<catalogocuentas:Cta Inventado="1" ');
  const r2 = revisarXml(conExtra, x);
  assert.ok(r2.problemas.some((p) => /El atributo Inventado no está declarado para <Cta>/.test(p)), r2.problemas.join(' | '));
  // Elemento que no existe en el esquema.
  const conElemento = xml.replace('</catalogocuentas:Catalogo>', '<catalogocuentas:Sobra/></catalogocuentas:Catalogo>');
  const r3 = revisarXml(conElemento, x);
  assert.ok(r3.problemas.some((p) => /El elemento <Sobra> no existe en el XSD/.test(p)), r3.problemas.join(' | '));
  // Raíz equivocada.
  const otraRaiz = xml.replace(/catalogocuentas:Catalogo/g, 'catalogocuentas:CatalogoMal');
  const r4 = revisarXml(otraRaiz, x);
  assert.ok(r4.problemas.some((p) => /El elemento raíz es <CatalogoMal>/.test(p)), r4.problemas.join(' | '));
});


test('cuando hay XSD valida tipo, patrón, longitud y cardinalidad', () => {
  const x = fs.readFileSync('test/fixtures/catalogo-mini.xsd', 'utf8');
  // Mes 13 no cumple el patrón 0[1-9]|1[0-2]
  const mes = revisarXml(xml.replace('Mes="03"', 'Mes="13"'), x);
  assert.ok(mes.problemas.includes('El atributo Mes="13" de <Catalogo> no cumple el patrón del XSD'), mes.problemas.join(' | '));
  // Año no numérico donde el XSD pide entero
  const anio = revisarXml(xml.replace('Anio="2026"', 'Anio="veinte"'), x);
  assert.ok(anio.problemas.some((p) => /El atributo Anio="veinte" de <Catalogo> no es de tipo int/.test(p)), anio.problemas.join(' | '));
  // Nivel con texto donde el XSD pide entero
  const nivel = revisarXml(xml.replace('Nivel="1"', 'Nivel="uno"'), x);
  assert.ok(nivel.problemas.some((p) => /Nivel="uno" de <Cta> no es de tipo int/.test(p)), nivel.problemas.join(' | '));
  // Descripción de más de 200 caracteres
  const desc = revisarXml(xml.replace('Desc="ACTIVO CIRCULANTE"', `Desc="${'X'.repeat(201)}"`), x);
  assert.ok(desc.problemas.some((p) => /El atributo Desc de <Cta> excede la longitud máxima 200 \(tiene 201\)/.test(p)), desc.problemas.join(' | '));
  // NumCta con letras: no cumple [0-9]{4,18}
  const num = revisarXml(xml.replace('NumCta="1100"', 'NumCta="11AA"'), x);
  assert.ok(num.problemas.some((p) => /NumCta="11AA" de <Cta> no cumple el patrón del XSD/.test(p)), num.problemas.join(' | '));
  // Cardinalidad: si falta el bloque <Ctas> (mínimo 1) se reporta.
  const sinCtas = xml.replace(/<catalogocuentas:Ctas>[\s\S]*<\/catalogocuentas:Ctas>/, '');
  const card = revisarXml(sinCtas, x);
  assert.ok(card.problemas.some((p) => /<Catalogo> debe tener al menos 1 <Ctas> y tiene 0/.test(p)), card.problemas.join(' | '));
});

test('no se acepta como XSD cualquier archivo, y sin XSD cargado lo dice', async () => {
  await assert.rejects(() => guardarXsd(db, { tipo: 'catalogo', contenido: '<hola/>', userId }), /no es un esquema XSD/);
  await assert.rejects(() => guardarXsd(db, { tipo: 'inventado', contenido: '<xs:schema/>', userId }), /Tipo no válido/);
  const r = await validarContra(db, { tipo: 'balanza', xml: '<x/>' });
  assert.equal(r.ok, false);
  assert.equal(r.cargado, false);
  assert.match(r.problemas[0], /No hay XSD cargado/);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
