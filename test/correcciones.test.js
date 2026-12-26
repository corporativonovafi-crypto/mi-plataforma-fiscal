/**
 * A: reversión que compensa sin cancelar. C: división de leyes por artículo.
 * Ejecutar: node --test test/correcciones.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat } from '../src/domain/sat_catalogo.js';
import { createPoliza, changeStatus, reversePoliza } from '../src/domain/polizas.js';
import { balanza, auxiliar, estadoResultados, balanceGeneral } from '../src/domain/reportes.js';
import { dividirLey } from '../src/domain/ia/leyes.js';
import { responderFiscal } from '../src/domain/ia/fiscal.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('correcciones');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'corr@ficticio.mx', password: 'Corr.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const empresa = await insert(db, 'companies', {
  legal_name: 'EMPRESA DE CORRECCIONES SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
  account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
  created_at: nowISO(), updated_at: nowISO(),
});
await crearCatalogoSat(db, { companyId: empresa, userId: S.userId, mask: '3-2-4' });
for (let m = 1; m <= 12; m += 1) {
  await insert(db, 'periods', {
    company_id: empresa, year: 2026, month: m, status: 'abierto',
    opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
  });
}
const cuenta = (code) => db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [empresa, code]);

async function postear(data) {
  const p = await createPoliza(db, { companyId: empresa, userId: S.userId, type: 'D', ...data });
  const id = p.polizaId ?? p.id;
  for (const status of ['autorizada', 'contabilizada']) {
    await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: id, status });
  }
  return id;
}

test('A: revertir deja saldos en cero y la original sigue contabilizada', async () => {
  const banco = await cuenta('10201');
  const ingreso = await cuenta('40101');
  const venta = await postear({
    date: '2026-11-10', concept: 'VENTA FICTICIA',
    lines: [
      { account_id: banco.id, debit: 116000, credit: 0 },
      { account_id: ingreso.id, debit: 0, credit: 116000 },
    ],
  });

  const contra = await reversePoliza(db, { companyId: empresa, userId: S.userId, polizaId: venta, reason: 'ERROR DE CAPTURA' });
  assert.ok(contra.polizaId);

  const original = await db.get('SELECT * FROM polizas WHERE id = ?', [venta]);
  assert.equal(original.status, 'contabilizada', 'la original NO se cancela');
  assert.equal(Number(original.reversed_by), Number(contra.polizaId));
  assert.ok(original.reversed_at);
  assert.equal(original.reversal_reason, 'ERROR DE CAPTURA');

  const contraFila = await db.get('SELECT * FROM polizas WHERE id = ?', [contra.polizaId]);
  assert.equal(contraFila.date, '2026-11-10', 'misma fecha de la original');
  assert.equal(Number(contraFila.period_id), Number(original.period_id), 'mismo periodo');

  const b = await balanza(db, empresa, { from: '2026-01-01', to: '2026-12-31' });
  const saldo = (code) => Number(b.rows.find((r) => r.code === code)?.final || 0);
  assert.equal(saldo('10201'), 0, 'bancos queda en cero');
  assert.equal(saldo('40101'), 0, 'ventas queda en cero');

  const auxBanco = await auxiliar(db, empresa, { accountId: banco.id, from: '2026-01-01', to: '2026-12-31' });
  const ultimo = auxBanco.rows[auxBanco.rows.length - 1];
  assert.equal(Number(ultimo?.saldo ?? 0), 0, 'el auxiliar de bancos termina en cero');
  const auxVentas = await auxiliar(db, empresa, { accountId: ingreso.id, from: '2026-01-01', to: '2026-12-31' });
  const ultimoV = auxVentas.rows[auxVentas.rows.length - 1];
  assert.equal(Number(ultimoV?.saldo ?? 0), 0, 'el auxiliar de ventas termina en cero');

  const er = await estadoResultados(db, empresa, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(er.result.utilidadNeta, 0, 'el estado de resultados no muestra ingreso');
  const bg = await balanceGeneral(db, empresa, { to: '2026-12-31' });
  assert.equal(bg.activo.total, 0);
  assert.equal(bg.pasivo.total, 0);
});

test('A: en periodo cerrado exige fecha y no usa «hoy»', async () => {
  const banco = await cuenta('10201');
  const gasto = await cuenta('60101');
  const poliza = await postear({
    date: '2026-05-05', concept: 'GASTO EN PERIODO QUE SE CERRARA',
    lines: [
      { account_id: gasto.id, debit: 5000, credit: 0 },
      { account_id: banco.id, debit: 0, credit: 5000 },
    ],
  });
  await db.run("UPDATE periods SET status = 'bloqueado' WHERE company_id = ? AND year = 2026 AND month = 5", [empresa]);

  await assert.rejects(
    () => reversePoliza(db, { companyId: empresa, userId: S.userId, polizaId: poliza, reason: 'AJUSTE' }),
    (e) => e.status === 422 && /Indique la fecha/.test(e.message),
  );

  const r = await reversePoliza(db, { companyId: empresa, userId: S.userId, polizaId: poliza, reason: 'AJUSTE', date: '2026-06-15' });
  const contra = await db.get('SELECT * FROM polizas WHERE id = ?', [r.polizaId]);
  assert.equal(contra.date, '2026-06-15', 'usa la fecha que eligió el usuario');
  assert.equal(Number(contra.period_id), Number((await db.get("SELECT id FROM periods WHERE company_id = ? AND year = 2026 AND month = 6", [empresa])).id));
});

test('A: la migración devuelve a contabilizada las canceladas con contra-póliza', async () => {
  const banco = await cuenta('10201');
  const capital = await cuenta('30101');
  const original = await postear({
    date: '2026-07-01', concept: 'CASO FABRICADO CON EL ERROR ANTERIOR',
    lines: [
      { account_id: banco.id, debit: 1000, credit: 0 },
      { account_id: capital.id, debit: 0, credit: 1000 },
    ],
  });
  const contraId = await postear({
    date: '2026-07-01', concept: 'Reversión de D-1: PRUEBA',
    lines: [
      { account_id: banco.id, debit: 0, credit: 1000 },
      { account_id: capital.id, debit: 1000, credit: 0 },
    ],
  });
  await db.run("UPDATE polizas SET origin_ref = ? WHERE id = ?", [`reversal:${original}`, contraId]);
  await db.run("UPDATE polizas SET status = 'cancelada', reversed_by = ? WHERE id = ?", [contraId, original]);

  await migrate(db); // corre la corrección de datos

  const fila = await db.get('SELECT status, reversed_at FROM polizas WHERE id = ?', [original]);
  assert.equal(fila.status, 'contabilizada');
  assert.ok(fila.reversed_at, 'queda la marca de reversión');
});

test('C: la ley se corta por encabezado de artículo y conserva la letra', () => {
  const texto = [
    'Artículo 1o.- Están obligados al pago del impuesto las personas que enajenen bienes.',
    'Artículo 1o.-A.- Las personas morales que presten servicios independientes.',
    'Para los efectos de este artículo se estará en los términos del artículo 5o. de esta Ley.',
    'Artículo 1o.-B.- Cuando se pague efectivamente el impuesto en importación de bienes.',
    'Lo dispuesto en el artículo 18-J de esta Ley se aplicará en su caso.',
    'Transitorios',
    'Artículo Primero. Esta Ley entrará en vigor el 1 de enero.',
  ].join('\n');
  const partes = dividirLey(texto, 'LIVA');
  assert.equal(partes.length, 4, JSON.stringify(partes.map((p) => p.clave)));
  assert.deepEqual(partes.map((p) => p.clave), ['LIVA-1O', 'LIVA-1O-A', 'LIVA-1O-B', 'LIVA-TRANS-PRIMERO']);
  assert.ok(partes[0].texto.includes('enajenen bienes'));
  assert.ok(!partes[0].texto.includes('Artículo 1o.-A'), 'no se mezcla el siguiente artículo');
});

test('C: una pregunta sobre «efectivamente cobradas» cita LIVA-1O-B', async () => {
  const partes = dividirLey([
    'Artículo 1o.- Están obligados al pago del impuesto las personas que enajenen bienes.',
    'Artículo 1o.-A.- Las personas morales que presten servicios independientes.',
    'Artículo 1o.-B.- Cuando se pague efectivamente el impuesto en importación de bienes, se considerará efectivamente cobrado cuando se cobre en efectivo.',
  ].join('\n'), 'LIVA');
  await db.run("DELETE FROM ai_kb_docs WHERE company_id IS NULL AND clave LIKE 'LIVA-%'");
  for (const p of partes) {
    await insert(db, 'ai_kb_docs', {
      company_id: null, clave: p.clave, titulo: p.titulo, fuente: 'DOF', publicado: '2024-01-01',
      url: '', texto: p.texto, created_at: nowISO(), updated_at: nowISO(),
    });
  }
  const r = await responderFiscal(db, { pregunta: '¿Cuándo se considera efectivamente cobrado el IVA?', companyId: empresa });
  assert.ok(r.citas.some((c) => c.clave === 'LIVA-1O-B'), JSON.stringify(r.citas));
});

test('C: una cita al inicio de renglón no crea un artículo falso', () => {
  // Texto típico de copiar y pegar desde un PDF: el renglón se corta donde sea
  // y la referencia «artículo 5o. de esta Ley» queda al principio de la línea.
  const texto = [
    'Artículo 1o.- Están obligadas al pago del impuesto las personas físicas y morales que enajenen bienes.',
    'El impuesto se calculará conforme al',
    'artículo 5o. de esta Ley, aplicando la tasa del 16%.',
    'Artículo 1o.-A.- Las personas morales que presten servicios independientes.',
  ].join('\n');
  const partes = dividirLey(texto, 'LIVA');

  assert.deepEqual(partes.map((p) => p.clave), ['LIVA-1O', 'LIVA-1O-A'], JSON.stringify(partes.map((p) => p.clave)));
  assert.ok(!partes.some((p) => p.clave === 'LIVA-5O'), 'no inventa un LIVA-5O');
  assert.ok(partes[0].texto.includes('artículo 5o. de esta Ley, aplicando la tasa del 16%'), 'la cita queda en el artículo 1o');
  assert.ok(!partes[0].texto.includes('Artículo 1o.-A'), 'no se come el artículo siguiente');
});

test('C: tampoco si la cita empieza con mayúscula o menciona el Código', () => {
  const texto = [
    'Artículo 2o.- Para los efectos de este artículo, se aplicará lo dispuesto en el',
    'Artículo 5o. de esta Ley.',
    'Artículo 8o. del Código.',
  ].join('\n');
  const partes = dividirLey(texto, 'CFF');
  assert.deepEqual(partes.map((p) => p.clave), ['CFF-2O'], JSON.stringify(partes.map((p) => p.clave)));
});

test('C: una cita suelta no pisa al artículo real de la misma ley', async () => {
  // El artículo 5o verdadero existe y, más abajo, el texto copiado de un PDF
  // deja «artículo 5o. de esta Ley» al inicio de un renglón. Con el error
  // anterior, ese pedazo salía como LIVA-5O (y al recargar pisaba al real).
  const texto = [
    'Artículo 1o.- Están obligadas al pago del impuesto las personas que enajenen bienes.',
    'El impuesto se calculará conforme al',
    'artículo 5o. de esta Ley, aplicando la tasa del 16%.',
    'Artículo 5o.- El impuesto se calculará aplicando la tasa del 16% al valor de los actos.',
  ].join('\n');

  await db.run("DELETE FROM ai_kb_docs WHERE company_id IS NULL AND clave LIKE 'LIVA-%'");
  const partes = dividirLey(texto, 'LIVA');
  for (const p of partes) {
    await insert(db, 'ai_kb_docs', {
      company_id: null, clave: p.clave, titulo: p.titulo, fuente: 'DOF', publicado: '2024-01-01',
      url: '', texto: p.texto, created_at: nowISO(), updated_at: nowISO(),
    });
  }
  assert.deepEqual(partes.map((p) => p.clave), ['LIVA-1O', 'LIVA-5O'], JSON.stringify(partes.map((p) => p.clave)));

  const real = await db.get("SELECT COUNT(*) AS n FROM ai_kb_docs WHERE company_id IS NULL AND clave LIKE 'LIVA-%'");
  assert.equal(Number(real.n), 2, 'quedan 1o y 5o, sin claves inventadas');
  const cinco = await db.get("SELECT texto FROM ai_kb_docs WHERE company_id IS NULL AND clave = 'LIVA-5O'");
  assert.ok(cinco.texto.includes('al valor de los actos'), 'el 5o es el verdadero');
  assert.ok(!cinco.texto.includes('conforme al'), 'el pedazo falso no llegó al 5o');
  const uno = await db.get("SELECT texto FROM ai_kb_docs WHERE company_id IS NULL AND clave = 'LIVA-1O'");
  assert.ok(uno.texto.includes('artículo 5o. de esta Ley, aplicando la tasa del 16%'), 'la cita se queda en el 1o');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
