/**
 * Bloque 6 · IA contable por instrucciones: interpretación, propuesta en
 * borrador, preguntas ante ambigüedad, consentimiento y contador de consumo.
 * 20 instrucciones ficticias; meta 18/20 bien resueltas.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { consentimiento, otorgarConsentimiento, proponer, aceptar, descartar, listar, consumoPlataforma, interpretarTexto, responder, reglas } from '../src/domain/ia/instrucciones.js';

let db; let T; let empresa; let userId;

test('preparación', async () => {
  T = await createTestDb('ia_instruc');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'iainst@ficticio.mx', password: 'Ia.Instrucciones.2026' });
  empresa = S.companyId; userId = S.userId;
  // Subcuentas de gasto como las que agrega un despacho.
  const cuentas = [['6105', 'Papelería y útiles'], ['6106', 'Rentas'], ['6107', 'Energía eléctrica'], ['6108', 'Telefonía e internet'],
    ['6109', 'Honorarios profesionales'], ['6110', 'Software y licencias'], ['6111', 'Combustible'], ['6112', 'Publicidad'],
    ['6113', 'Fletes y mensajería'], ['6114', 'Mantenimiento'], ['6115', 'Alimentos']];
  for (const [code, name] of cuentas) {
    await insert(db, 'accounts', { company_id: empresa, code, name, type: 'gastos', nature: 'D', level: 2, is_postable: 1, is_active: 1,
      created_at: nowISO(), updated_at: nowISO() });
  }
  console.log(`  motor: ${engineLabel()}`);
});

test('sin consentimiento no hay propuesta; con consentimiento sí y queda en borrador', async () => {
  console.log('  prueba');
  await assert.rejects(() => proponer(db, { companyId: empresa, userId, texto: 'pagamos renta de marzo por 25,000' }), /consentimiento/);
  assert.equal(await consentimiento(db, empresa), null);
  await otorgarConsentimiento(db, { companyId: empresa, userId });
  const r = await proponer(db, { companyId: empresa, userId, texto: 'pagamos renta de marzo por 25,000.00 el 05/03/2026' });
  assert.equal(r.estado, 'propuesta');
  assert.equal(r.monto, 2500000);
  assert.equal(r.fecha, '2026-03-05');
  assert.match(r.cuenta, /6106/);
  const pol = await db.get('SELECT status, type FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador', 'la propuesta nunca se contabiliza sola');
  assert.equal(pol.type, 'E');
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [r.poliza_id]);
  assert.equal(Number(lineas[0].debit), 2500000);
  assert.equal(Number(lineas[1].credit), 2500000);
});

test('pregunta cuando falta el importe o la cuenta es ambigua', async () => {
  const sin = await proponer(db, { companyId: empresa, userId, texto: 'pagamos la renta de este mes' });
  assert.equal(sin.estado, 'pregunta');
  assert.match(sin.pregunta, /importe/);
  // "gastos" no identifica una cuenta: dos coinciden en el nombre.
  await insert(db, 'accounts', { company_id: empresa, code: '6116', name: 'Gastos generales', type: 'gastos', nature: 'D', level: 2, is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  await insert(db, 'accounts', { company_id: empresa, code: '6117', name: 'Gastos de oficina', type: 'gastos', nature: 'D', level: 2, is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  const amb = await proponer(db, { companyId: empresa, userId, texto: 'pagué gastos de oficina por 1,200.00' });
  assert.equal(amb.estado, 'pregunta');
  assert.match(amb.pregunta, /Cuál cuenta/);
  // Un concepto sin cuenta propia cae en la genérica y lo avisa.
  const gen = await proponer(db, { companyId: empresa, userId, texto: 'pagué consumibles varios por 800.00' });
  assert.equal(gen.estado, 'propuesta');
  assert.equal(gen.generica, true);
  assert.match(gen.explicacion, /genérica/);
});

test('20 instrucciones ficticias: al menos 18 bien resueltas', async () => {
  // [instrucción, importe esperado, cuenta esperada, tipo]
  const casos = [
    ['pagamos renta de enero por 25,000.00', 2500000, '6106', 'E'],
    ['pagué papelería por 1,250.50', 125050, '6105', 'E'],
    ['transferencia de energía eléctrica por 3,480.00', 348000, '6107', 'E'],
    ['pagué telefonía e internet por 999.00', 99900, '6108', 'E'],
    ['honorarios profesionales por 12,000.00', 1200000, '6109', 'E'],
    ['suscripción de software por 4,500.00', 450000, '6110', 'E'],
    ['gasolina de la camioneta por 2,300.00', 230000, '6111', 'E'],
    ['publicidad en redes por 6,000.00', 600000, '6112', 'E'],
    ['fletes y mensajería por 780.00', 78000, '6113', 'E'],
    ['mantenimiento del aire por 2,150.00', 215000, '6114', 'E'],
    ['alimentos del equipo por 1,890.00', 189000, '6115', 'E'],
    ['pago sueldos de la quincena por 85,000.00', 8500000, '6103', 'E'],
    ['comisiones bancarias por 450.00', 45000, '6104', 'E'],
    ['renta del local por 25,000.00 el 01/02/2026', 2500000, '6106', 'E'],
    ['papelería por 320.00 el 14/02/2026', 32000, '6105', 'E'],
    ['pagué luz por 2,000.00 el 20/01/2026', 200000, '6107', 'E'],
    ['pagué software por 1,000.00', 100000, '6110', 'E'],
    ['pagué publicidad por 3,300.00', 330000, '6112', 'E'],
    ['pagué combustible por 1,500.00', 150000, '6111', 'E'],
    ['pagué honorarios por 5,000.00', 500000, '6109', 'E'],
  ];
  let bien = 0; const fallos = [];
  for (const [texto, monto, cuenta, tipo] of casos) {
    const r = await proponer(db, { companyId: empresa, userId, texto });
    const pol = r.poliza_id ? await db.get('SELECT type, status FROM polizas WHERE id = ?', [r.poliza_id]) : null;
    const ok = r.estado === 'propuesta' && r.monto === monto && String(r.cuenta || '').startsWith(cuenta) && pol?.type === tipo && pol?.status === 'borrador';
    if (ok) bien += 1; else fallos.push(`${texto} → ${r.estado} ${r.monto} ${r.cuenta || r.pregunta}`);
  }
  assert.ok(bien >= 18, `bien resueltas ${bien}/20 · fallos: ${fallos.join(' | ')}`);
  console.log(`  ${bien}/20 instrucciones bien resueltas`);
});


test('la IA aprende de la corrección: el contador contesta la pregunta y el concepto queda ligado a su cuenta', async () => {
  // Segunda cuenta de papelería: el concepto queda ambiguo a propósito.
  await insert(db, 'accounts', { company_id: empresa, code: '6118', name: 'Papelería premium', type: 'gastos', nature: 'D', level: 2,
    is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  const preg = await proponer(db, { companyId: empresa, userId, texto: 'pagué papelería por 300.00' });
  assert.equal(preg.estado, 'pregunta');
  assert.match(preg.pregunta, /Cuál cuenta/);
  // Contesta con 6105 (Papelería y útiles).
  await assert.rejects(() => responder(db, { companyId: empresa, userId, id: preg.id, cuenta: '9999' }), /no existe en el catálogo/);
  const r = await responder(db, { companyId: empresa, userId, id: preg.id, cuenta: '6105' });
  assert.equal(r.estado, 'propuesta');
  assert.match(r.cuenta, /6105/);
  assert.deepEqual(r.regla, { concepto: 'papeleria', cuenta: '6105', nombre: 'Papelería y útiles' });
  assert.equal((await reglas(db, empresa)).length, 1);
  // La siguiente vez ya no pregunta: usa la regla aprendida.
  const otra = await proponer(db, { companyId: empresa, userId, texto: 'compré papelería por 250.00' });
  assert.equal(otra.estado, 'propuesta');
  assert.match(otra.cuenta, /6105/, 'usa la cuenta que enseñó el contador');
  assert.equal(otra.generica, undefined);
});

test('aceptar deja la póliza en borrador; descartar borra la póliza en borrador', async () => {
  const r = await proponer(db, { companyId: empresa, userId, texto: 'pagué fletes por 500.00' });
  const a = await aceptar(db, { companyId: empresa, id: r.id });
  assert.equal(a.estado, 'aceptada');
  const pol = await db.get('SELECT status FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador', 'aceptar la propuesta no contabiliza: sigue en borrador');
  const r2 = await proponer(db, { companyId: empresa, userId, texto: 'pagué alimentos por 700.00' });
  await descartar(db, { companyId: empresa, id: r2.id });
  const ya = await db.get('SELECT id FROM polizas WHERE id = ?', [r2.poliza_id]);
  assert.equal(ya, null, 'la póliza en borrador descartada se elimina');
  const lista = await listar(db, empresa);
  assert.ok(lista.length >= 3);
});

test('contador de consumo por empresa para el superadministrador', async () => {
  const c = await consumoPlataforma(db);
  const fila = c.find((x) => x.rfc === 'DEMO010101AB1' || x.company_id === empresa);
  assert.ok(fila, 'aparece la empresa en el consumo');
  assert.ok(fila.llamadas >= 20, `llamadas ${fila.llamadas}`);
});

test('interpretarTexto: importe con centavos, fecha mexicana y RFC', () => {
  const d = interpretarTexto('pagamos a PROV010101AA1 la renta por 1,234.56 el 09/03/2026');
  assert.equal(d.monto, 123456);
  assert.equal(d.fecha, '2026-03-09');
  assert.equal(d.rfc, 'PROV010101AA1');
  assert.equal(d.clave, 'renta');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
