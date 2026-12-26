/**
 * Importación de pólizas históricas.
 *
 * Todo el material de prueba es ficticio y se genera en memoria
 * (test/fixtures-contpaqi.js). No se lee ningún archivo externo ni dato de
 * cliente, así que la suite corre igual en CI.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { analizarTipos, parseContpaqiTxt, importContpaqi, parsePolizasRows } from '../src/domain/importar.js';
import { fixtureContpaqi, fixtureConErrores, CUENTAS_FIXTURE } from './fixtures-contpaqi.js';
import { buildRecord } from '../src/export/contpaqi.js';

let db;
let T;
let S;

const crearCuentas = async () => {
  for (const [code, name, type, nature] of CUENTAS_FIXTURE) {
    const existe = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [S.companyId, code]);
    if (existe) continue;
    await insert(db, 'accounts', {
      company_id: S.companyId,
      code,
      name,
      level: 1,
      nature,
      type,
      is_postable: 1,
      is_active: 1,
      currency: 'MXN',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }
};

test('preparación', async () => {
  T = await createTestDb('importar');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: `imp-${Date.now()}@plataforma.mx`, password: 'Importar.Clave.2026' });
  await crearCuentas();
  console.log(`  motor: ${engineLabel()}`);
});

test('analizarTipos: detecta 1-4 y avisa de los no catalogados', () => {
  const normal = analizarTipos(fixtureContpaqi());
  assert.deepEqual(normal.desconocidos, []);
  assert.equal(normal.requiereMapeo, false);
  assert.deepEqual(normal.tipos.map((t) => t.tipo).sort(), ['1', '2', '3', '4']);

  const raro = analizarTipos(fixtureContpaqi({ tipoExtra: '6' }));
  assert.deepEqual(raro.desconocidos, ['6']);
  assert.equal(raro.requiereMapeo, true);
});

test('lector: cuatro pólizas, acentos en Windows-1252 y partidas en cero', () => {
  const r = parseContpaqiTxt(fixtureContpaqi());
  console.log(`  P=${r.stats.P} M1=${r.stats.M1} AM=${r.stats.AM} AD=${r.stats.AD} ceros=${r.stats.partidasCero} errores=${r.errores.length}`);

  assert.equal(r.errores.length, 0, JSON.stringify(r.errores.slice(0, 2)));
  assert.equal(r.polizas.length, 4);
  assert.deepEqual(r.polizas.map((p) => p.type), ['I', 'E', 'D', 'O']);
  assert.equal(r.stats.partidasCero, 2, 'dos partidas con importe cero');
  assert.ok(r.avisos.some((a) => a.campo === 'importe'), 'las partidas en cero se avisan');

  // Acentos y ñ sobreviven a la decodificación latin1.
  // El guion largo se sustituye por ASCII al codificar en Windows-1252.
  assert.equal(r.polizas[0].concept, 'INGRESOS POR SERVICIOS - AÑO 2025');
  assert.equal(r.polizas[1].concept, 'PROVISIÓN DE NÓMINA ENERO');

  // Un decimal y dos decimales conviven en el mismo archivo.
  assert.equal(r.polizas[2].lines[0].debit, 350000);
  assert.equal(r.polizas[0].lines[0].debit, 2320000);

  // Asociaciones intercaladas: dos UUID distintos.
  assert.equal(r.polizas[0].uuids.length, 1);
  assert.equal(r.polizas[1].uuids.length, 1);
  for (const p of r.polizas) assert.equal(p.total_debit, p.total_credit, 'todas cuadran');
});

test('lector: reporta errores por renglón sin detener el resto', () => {
  const r = parseContpaqiTxt(fixtureConErrores());
  const campos = r.errores.map((e) => e.campo);
  console.log(`  errores: ${r.errores.map((e) => `${e.linea}:${e.campo}`).join(', ')}`);

  assert.equal(r.polizas.length, 2);
  assert.ok(campos.includes('fecha'), 'fecha imposible');
  assert.ok(campos.includes('cuenta'), 'cuenta no numérica');
  assert.ok(campos.includes('cuadre'), 'póliza descuadrada');
  assert.ok(campos.includes('tipoRegistro'), 'registro desconocido');
  const f = r.errores.find((e) => e.campo === 'fecha');
  assert.equal(f.linea, 4, 'señala el renglón exacto');
  assert.equal(f.valor, '20251301');
  assert.equal(r.polizas[0].lines.length, 2, 'la póliza buena se conserva completa');
});

test('importación: guarda las cuatro pólizas y liga el CFDI por UUID', async () => {
  // Un CFDI ficticio con el UUID que trae la primera póliza.
  await insert(db, 'cfdi', {
    company_id: S.companyId, uuid: 'AAAAAAAA-0000-4000-8000-000000000001', version: '4.0', type: 'I',
    rfc_emisor: 'PROV010101AA1', rfc_receptor: 'DEMO010101AB1', fecha: '2025-01-15',
    subtotal: 2000000, total: 2320000, estado_sat: 'vigente', estado_contable: 'sin_contabilizar',
    is_issued: 1, source: 'manual', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });

  const r = await importContpaqi(db, { companyId: S.companyId, userId: S.userId, buffer: fixtureContpaqi(), post: true });
  console.log(`  importadas=${r.importadas} partidas=${r.partidas} cfdiLigados=${r.cfdiLigados} omitidas=${r.omitidas} errores=${r.totalErrores}`);
  assert.equal(r.detenido, false);
  assert.equal(r.importadas, 4);
  assert.equal(r.omitidas, 0);
  assert.equal(r.totalErrores, 0);
  assert.equal(r.cfdiLigados, 1, 'ligó el CFDI por UUID');

  const orden = await db.get(`SELECT * FROM polizas WHERE company_id = ? AND type = 'O'`, [S.companyId]);
  assert.ok(orden, 'la póliza de orden se importa');
  assert.equal(orden.status, 'contabilizada');

  const segunda = await importContpaqi(db, { companyId: S.companyId, userId: S.userId, buffer: fixtureContpaqi(), post: true });
  assert.equal(segunda.importadas, 0, 'idempotente: no duplica');
  assert.equal(segunda.omitidas, 4);
});

test('importación: tipo fuera de catálogo detiene sin escribir y luego mapea', async () => {
  const antes = await db.get('SELECT COUNT(*) n FROM polizas WHERE company_id = ?', [S.companyId]);
  const r = await importContpaqi(db, { companyId: S.companyId, userId: S.userId, buffer: fixtureContpaqi({ tipoExtra: '6' }), post: false });
  const despues = await db.get('SELECT COUNT(*) n FROM polizas WHERE company_id = ?', [S.companyId]);

  console.log(`  detenido=${r.detenido} motivo=${r.motivo || '-'} desconocidos=${JSON.stringify(r.desconocidos)}`);
  assert.equal(r.detenido, true);
  assert.equal(r.motivo, 'tipos_sin_mapear');
  assert.deepEqual(r.desconocidos, ['6']);
  assert.equal(Number(despues.n), Number(antes.n), 'no escribió ninguna póliza');

  const r2 = await importContpaqi(db, {
    companyId: S.companyId, userId: S.userId, buffer: fixtureContpaqi({ tipoExtra: '6' }), post: false, mapaTipos: { 6: 'D' },
  });
  console.log(`  con mapeo 6->D: importadas=${r2.importadas} omitidas=${r2.omitidas}`);
  assert.equal(r2.detenido, false);
  assert.equal(r2.importadas, 1, 'importa la póliza mapeada');
});

test('importación: no importa pólizas con cuentas inexistentes ni mezcladas', async () => {
  const P = (v) => buildRecord('P', { clase: '1', idDiario: '0', sistOrig: '11', impresa: '0', ajuste: '0', ...v });
  const M1 = (v) => buildRecord('M1', { idDiario: '0', importeME: '0.0', fechaAplicacion: '20250401', ...v });

  const inexistente = Buffer.from([
    P({ fecha: '20250401', tipo: '3', folio: 90, concepto: 'CUENTA QUE NO EXISTE' }),
    M1({ cuenta: '7701', tipoMovto: '0', importe: '100.00' }),
    M1({ cuenta: '7702', tipoMovto: '1', importe: '100.00' }),
  ].join('\r\n'), 'latin1');
  const r = await importContpaqi(db, { companyId: S.companyId, userId: S.userId, buffer: inexistente });
  assert.equal(r.importadas, 0);
  assert.ok(r.errores.some((e) => /no existe en el catálogo/.test(e.mensaje)));
  assert.equal(await db.get(`SELECT id FROM accounts WHERE company_id = ? AND code = '7701'`, [S.companyId]), null, 'no creó la cuenta');

  // Póliza de diario con una cuenta de orden: debe rechazarse.
  const mezclada = Buffer.from([
    P({ fecha: '20250402', tipo: '3', folio: 91, concepto: 'MEZCLA ORDEN Y BALANCE' }),
    M1({ cuenta: '9101', tipoMovto: '0', importe: '100.00' }),
    M1({ cuenta: '9801', tipoMovto: '1', importe: '100.00' }),
  ].join('\r\n'), 'latin1');
  const r2 = await importContpaqi(db, { companyId: S.companyId, userId: S.userId, buffer: mezclada });
  assert.equal(r2.importadas, 0);
  assert.ok(r2.errores.some((e) => /mezcla cuentas de orden/.test(e.mensaje)));
});

test('Excel de pólizas: mapeo de columnas y validación', () => {
  const rows = [
    ['Tipo', 'Número', 'Fecha', 'Concepto', 'Cuenta', 'Cargo', 'Abono', 'UUID'],
    ['D', '1', '15/01/2025', 'Apertura', '9101', '1000.00', '', ''],
    ['D', '1', '15/01/2025', 'Apertura', '9401', '', '1000.00', 'AAAAAAAA-0000-4000-8000-000000000009'],
    ['D', '2', '16/01/2025', 'Descuadrada', '9101', '500.00', '', ''],
    ['D', '2', '16/01/2025', 'Descuadrada', '9401', '', '400.00', ''],
    ['O', '1', '17/01/2025', 'Orden', '9801', '50.00', '', ''],
    ['O', '1', '17/01/2025', 'Orden', '9802', '', '50.00', ''],
  ];
  const mapping = { tipo: 0, numero: 1, fecha: 2, concepto: 3, cuenta: 4, cargo: 5, abono: 6, uuid: 7 };
  const r = parsePolizasRows(rows, mapping);
  assert.equal(r.polizas.length, 3);
  assert.equal(r.polizas[0].total_debit, 100000);
  assert.equal(r.polizas[0].uuids.length, 1);
  assert.ok(r.polizas.some((p) => p.type === 'O'), 'reconoce la póliza de orden');
  assert.ok(r.errores.some((e) => /no cuadra/.test(e.mensaje)));
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
