/**
 * E2 · Conciliación bancaria, entrega 1: importación del estado de cuenta y
 * emparejamiento con nivel de confianza.
 *
 * Estado de cuenta FICTICIO de 45 movimientos. Incluye a propósito:
 *   - un pago parcial (factura de 10,000, movimiento de 4,000)
 *   - un cobro que cubre dos facturas (11,600 + 11,600 = 23,200)
 *   - comisión bancaria e IVA de la comisión
 *   - dos movimientos del mismo monto en fechas cercanas, cada uno de su factura
 *   - un depósito sin factura
 *
 * Ejecutar: node --test test/conciliacion.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat } from '../src/domain/sat_catalogo.js';
import { importStatement } from '../src/domain/bancos.js';
import { paymentState } from '../src/domain/contabilizador.js';
import { propuestasDelEstado, restablecerDescartes, guardarPropuestas, aceptarPropuesta, descartarPropuesta, clasificarComision } from '../src/domain/conciliacion.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('conciliacion');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'concilia@ficticio.mx', password: 'Concilia.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

const empresa = await insert(db, 'companies', {
  legal_name: 'EMPRESA DE CONCILIACION SA DE CV', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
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
const cuentaBanco = await db.get('SELECT * FROM accounts WHERE company_id = ? AND sat_code = ? ORDER BY code LIMIT 1', [empresa, '102.01']);
const bancoId = await insert(db, 'bank_accounts', {
  company_id: empresa, bank_name: 'BANCO FICTICIO, S.A.', alias: 'CUENTA FICTICIA',
  account_number: '0000000001', clabe: '000000000000000001', currency: 'MXN',
  account_id: cuentaBanco.id, is_active: 1, created_at: nowISO(), updated_at: nowISO(),
});

/* ------------------------------- CFDI ------------------------------------ */

let folio = 0;
async function factura({ tipo, total, fecha, rfc, nombre, emitida = true }) {
  folio += 1;
  const iva = Math.round((total / 1.16) * 0.16);
  const subtotal = total - iva;
  return insert(db, 'cfdi', {
    company_id: empresa, uuid: `FICTICIA-${String(folio).padStart(4, '0')}`, version: '4.0',
    type: tipo,
    rfc_emisor: emitida ? 'XAXX010101000' : rfc, nombre_emisor: emitida ? 'EMPRESA DE CONCILIACION SA DE CV' : nombre,
    rfc_receptor: emitida ? rfc : 'XAXX010101000', nombre_receptor: emitida ? nombre : 'EMPRESA DE CONCILIACION SA DE CV',
    fecha, serie: 'F', folio: String(folio), subtotal, total, iva_trasladado: iva,
    moneda: 'MXN', metodo_pago: 'PUE', forma_pago: '03', is_issued: emitida ? 1 : 0,
    estado_sat: 'vigente', estado_contable: 'asociada', created_at: nowISO(), updated_at: nowISO(),
  });
}

/* --------------------------- Estado de cuenta ---------------------------- */

const CSV = ['FECHA,REFERENCIA,DESCRIPCION,CARGO,ABONO,'];

// Cabecera del ejercicio y relleno hasta 45 movimientos.
const filas = [
  ['01/03/2026', 'TRASPASO', 'DEPOSITO INICIAL DE CAPITAL', '', '500000.00'],
  ['02/03/2026', 'OP-1', 'PAGO PROVEEDOR SERVICIOS FICTICIOS SA DE CV RFC AAA010101AA1', '10000.00', ''],
  // Parcial: factura de 10,000 y sólo entran 4,000.
  ['05/03/2026', 'ABONO-PARCIAL', 'ABONO PARCIAL FACTURA F-0001 RFC AAA010101AA1', '4000.00', ''],
  // Un cobro que cubre dos facturas: 11,600 + 11,600.
  ['08/03/2026', 'COBRO-1N', 'COBRO CLIENTE FICTICIO DOS FACTURAS RFC BBB020202BB2', '', '23200.00'],
  // Dos movimientos del mismo monto en fechas cercanas, cada uno de su factura.
  ['10/03/2026', 'SAME-1', 'COBRO CLIENTE UNO RFC CCC030303CC3', '', '5800.00'],
  ['12/03/2026', 'SAME-2', 'COBRO CLIENTE DOS RFC DDD040404DD4', '', '5800.00'],
  // Comisión bancaria e IVA de la comisión.
  ['15/03/2026', 'COM-1', 'COMISION POR MANEJO DE CUENTA', '300.00', ''],
  ['15/03/2026', 'COM-2', 'IVA DE COMISION BANCARIA 16%', '48.00', ''],
  // Depósito sin factura.
  ['20/03/2026', 'DEP-SIN-FAC', 'DEPOSITO EN EFECTIVO SIN FACTURA', '', '7777.00'],
];
for (let i = 0; i < 36; i += 1) {
  const dia = String(1 + (i % 27)).padStart(2, '0');
  const monto = 500 + i * 37;
  filas.push([`${dia}/04/2026`, `MISC-${i + 1}`, `MOVIMIENTO FICTICIO DE RELLENO ${i + 1}`, '', '1000.00']);
}
const csv = `${CSV[0]}\n${filas.map((f) => f.join(',')).join('\n')}\n`;

let statementId = 0;
const ids = {};

test('E2-1: el estado de cuenta se importa (45 movimientos, CSV)', async () => {
  const r = await importStatement(db, {
    companyId: empresa, bankAccountId: bancoId, userId: S.userId,
    buffer: Buffer.from(csv, 'utf8'), filename: 'estado_cuenta_ficticio_mercado.csv',
    year: 2026, month: 3, format: 'text/csv',
  });
  statementId = r.statementId;
  assert.ok(statementId, 'se creó el estado de cuenta');
  const n = await db.get('SELECT COUNT(*) AS n FROM bank_transactions WHERE company_id = ? AND statement_id = ?', [empresa, statementId]);
  const total = Number(n.n);
  assert.ok(total >= 45, `debe haber al menos 45 movimientos, hay ${total}`);
  for (const tx of await db.all('SELECT id, reference FROM bank_transactions WHERE company_id = ? AND statement_id = ?', [empresa, statementId])) {
    ids[tx.reference] = tx.id;
  }
  assert.ok(ids['ABONO-PARCIAL'] && ids['COBRO-1N'] && ids['COM-1'] && ids['DEP-SIN-FAC']);
});

test('E2-1: se preparan las facturas del escenario', async () => {
  // Factura de 10,000 que el cliente paga en parte.
  ids.facParcial = await factura({ tipo: 'I', emitida: false, total: 1000000, fecha: '2026-03-01T10:00:00', rfc: 'AAA010101AA1', nombre: 'SERVICIOS FICTICIOS SA DE CV' });
  // Dos facturas que un solo cobro liquida.
  ids.facN1 = await factura({ tipo: 'I', total: 1160000, fecha: '2026-03-05T10:00:00', rfc: 'BBB020202BB2', nombre: 'CLIENTE FICTICIO DOS FACTURAS' });
  ids.facN2 = await factura({ tipo: 'I', total: 1160000, fecha: '2026-03-06T10:00:00', rfc: 'BBB020202BB2', nombre: 'CLIENTE FICTICIO DOS FACTURAS' });
  // Mismo monto, fechas distintas, clientes distintos.
  ids.facSame1 = await factura({ tipo: 'I', total: 580000, fecha: '2026-03-09T10:00:00', rfc: 'CCC030303CC3', nombre: 'CLIENTE UNO' });
  ids.facSame2 = await factura({ tipo: 'I', total: 580000, fecha: '2026-03-11T10:00:00', rfc: 'DDD040404DD4', nombre: 'CLIENTE DOS' });
});

let propuestas = [];

test('E2-1: propuestas con nivel de confianza', async () => {
  propuestas = await propuestasDelEstado(db, empresa, { statementId, days: 5 });
  const porTx = new Map(propuestas.map((p) => [p.transactionId, p]));

  // Parcial
  const parcial = porTx.get(ids['ABONO-PARCIAL']);
  assert.equal(parcial.estado, 'propuesta');
  assert.ok(parcial.propuestas.some((p) => p.tipo === 'parcial' && p.cfdiIds.includes(ids.facParcial)), JSON.stringify(parcial.propuestas.map((p) => p.tipo)));

  // 1:N
  const cobro = porTx.get(ids['COBRO-1N']);
  const combo = cobro.propuestas.find((p) => p.tipo === '1:N');
  assert.ok(combo, `debe haber una propuesta 1:N ${JSON.stringify(cobro.propuestas.map((p) => [p.tipo, p.score, p.cfdiIds]))}`);
  assert.deepEqual([...combo.cfdiIds].sort(), [ids.facN1, ids.facN2].sort());
  assert.ok(combo.razones.some((r) => /suma de dos facturas/i.test(r)));

  // Comisión e IVA de la comisión
  const com = porTx.get(ids['COM-1']);
  const ivaCom = porTx.get(ids['COM-2']);
  assert.equal(com.propuestas[0].tipo, 'comision');
  assert.equal(ivaCom.propuestas[0].tipo, 'iva_comision');
  assert.equal(clasificarComision({ amount: -30000, description: 'COMISION POR MANEJO DE CUENTA' }).tipo, 'comision');

  // Depósito sin factura: no se inventa propuesta
  const deposito = porTx.get(ids['DEP-SIN-FAC']);
  assert.equal(deposito.estado, 'sin_propuesta');
  assert.equal(deposito.propuestas.length, 0);

  // Dos movimientos del mismo monto: cada uno con su propia factura
  const a = porTx.get(ids['SAME-1']);
  const b = porTx.get(ids['SAME-2']);
  assert.equal(a.propuestas[0].cfdiIds[0], ids.facSame1);
  assert.equal(b.propuestas[0].cfdiIds[0], ids.facSame2);
  assert.notEqual(a.propuestas[0].cfdiIds[0], b.propuestas[0].cfdiIds[0]);
});

test('E2-1: se guardan, se acepta una y se descarta otra', async () => {
  const g = await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  assert.ok(g.propuestas > 0, 'se guardaron propuestas');

  const m = await db.get(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta' ORDER BY score DESC LIMIT 1",
    [empresa, ids['ABONO-PARCIAL']],
  );
  assert.ok(m, 'la propuesta del pago parcial quedó guardada');
  // El Contabilizador necesita el mapeo de cuentas confirmado (como en la pantalla de catálogo).
  const { setAccountMap } = await import('../src/domain/catalogo.js');
  const mapa = {};
  // El catálogo de esta empresa es el del SAT (máscara 3-2-4): se mapea por agrupador.
  for (const [clave, sat] of [['banco', '102.01'], ['clientes', '105.01'], ['proveedores', '201.01'], ['ivaAcreditable', '118.01'],
    ['ivaTrasladado', '208.01'], ['gastos', '601.84'], ['ingresos', '401.01'], ['suspense', '107.05']]) {
    const a = await db.get('SELECT id FROM accounts WHERE company_id = ? AND sat_code = ? ORDER BY code LIMIT 1', [empresa, sat]);
    if (a) mapa[clave] = a.id;
  }
  assert.ok(mapa.banco && mapa.clientes, 'el mapeo quedó armado');
  await setAccountMap(db, { companyId: empresa, userId: S.userId, map: mapa, ip: null });
  const r = await aceptarPropuesta(db, { companyId: empresa, userId: S.userId, matchId: m.id });
  assert.equal(r.matched, 400000, 'se aplicaron 4,000 al saldo de la factura');
  // Aceptar la conciliación genera la póliza en BORRADOR: no se contabiliza sola.
  if (!r.poliza) console.log('  AVISO:', r.aviso);
  assert.ok(r.poliza && r.poliza.polizaId, 'generó póliza');
  const pol = await db.get('SELECT status, total_debit FROM polizas WHERE id = ?', [r.poliza.polizaId]);
  assert.equal(pol.status, 'borrador', 'la póliza de la conciliación queda en borrador');
  assert.ok(Number(pol.total_debit) > 0);

  const confirmadas = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'confirmada'",
    [empresa, ids['ABONO-PARCIAL']],
  );
  assert.equal(confirmadas.length, 1);
  assert.equal(Number(confirmadas[0].amount), 400000);
  const tx = await db.get('SELECT * FROM bank_transactions WHERE company_id = ? AND id = ?', [empresa, ids['ABONO-PARCIAL']]);
  assert.equal(Number(tx.matched_amount), 400000);

  // Descartar: no confirma nada y la factura sigue libre.
  const g2 = await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  assert.ok(g2.propuestas >= 0);
  const p2 = await db.get(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta' LIMIT 1",
    [empresa, ids['DEP-SIN-FAC']],
  );
  if (p2) {
    await descartarPropuesta(db, { companyId: empresa, matchId: p2.id });
    const sigue = await db.get('SELECT status FROM transaction_matches WHERE id = ?', [p2.id]);
    assert.notEqual(sigue.status, 'propuesta');
  }
});


async function movimiento({ ref, descripcion, monto, fecha }) {
  const id = await insert(db, 'bank_transactions', {
    company_id: empresa, bank_account_id: bancoId, statement_id: statementId,
    date: fecha, reference: ref, description: descripcion, beneficiary: '',
    deposit: monto > 0 ? monto : 0, withdrawal: monto < 0 ? -monto : 0,
    amount: monto, currency: 'MXN', dedupe_hash: `conc-${ref}`, status: 'sin_contabilizar',
    matched_amount: 0, created_at: nowISO(), updated_at: nowISO(),
  });
  return id;
}

test('BLOQUE 0: aceptar el 1:N aplica 11,600 a cada factura y las deja en cero', async () => {
  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const fila = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta' AND match_type = '1:N'",
    [empresa, ids['COBRO-1N']],
  );
  assert.equal(fila.length, 2, 'el 1:N son dos filas');
  assert.deepEqual(fila.map((f) => Number(f.amount)).sort((a, b) => a - b), [1160000, 1160000], 'cada fila lleva su importe, no el total');
  assert.equal(fila[0].proposal_id, fila[1].proposal_id, 'las dos filas comparten propuesta');

  const r = await aceptarPropuesta(db, { companyId: empresa, userId: S.userId, matchId: fila[0].id });
  assert.equal(r.matched, 2320000, 'se aplicaron los 23,200 completos');

  const estados = await paymentState(db, empresa, [ids.facN1, ids.facN2]);
  assert.equal(estados.get(Number(ids.facN1)).pending, 0, 'la primera factura queda en cero');
  assert.equal(estados.get(Number(ids.facN2)).pending, 0, 'la segunda factura queda en cero');
});

test('BLOQUE 0: el anticipo no aplica más que el saldo; el excedente es saldo a favor', async () => {
  const fac = await factura({ tipo: 'I', emitida: false, total: 1000000, fecha: '2026-03-18T10:00:00', rfc: 'EEE050505EE5', nombre: 'PROVEEDOR ANTICIPO SA' });
  const tx = await movimiento({ ref: 'ANTICIPO-1', descripcion: 'PAGO ANTICIPADO PROVEEDOR ANTICIPO RFC EEE050505EE5', monto: -1200000, fecha: '2026-03-20' });
  const p = await propuestasDelEstado(db, empresa, { statementId, days: 5 });
  const fila = p.find((f) => f.transactionId === tx);
  const prop = fila.propuestas.find((x) => x.tipo === 'anticipo');
  assert.ok(prop, JSON.stringify(fila.propuestas.map((x) => [x.tipo, x.score])));
  assert.deepEqual(prop.montos, [1000000], 'sólo se aplican 10,000; no los 12,000');
  assert.ok(prop.razones.some((r) => /excedente de 2000\.00 queda como saldo a favor/.test(r)), JSON.stringify(prop.razones));

  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const m = await db.get("SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta' ORDER BY score DESC LIMIT 1", [empresa, tx]);
  const r = await aceptarPropuesta(db, { companyId: empresa, userId: S.userId, matchId: m.id });
  assert.equal(r.matched, 1000000, 'se aplica el saldo, no el excedente');
  const est = await paymentState(db, empresa, [fac]);
  assert.equal(est.get(Number(fac)).pending, 0);
});


test('BLOQUE 0: dos propuestas empatadas en puntaje y tipo no se aceptan juntas', async () => {
  const a = await factura({ tipo: 'I', emitida: false, total: 700000, fecha: '2026-03-10T10:00:00', rfc: 'FFF060606FF6', nombre: 'PROVEEDOR EMPATADO SA' });
  const b = await factura({ tipo: 'I', emitida: false, total: 700000, fecha: '2026-03-10T10:00:00', rfc: 'FFF060606FF6', nombre: 'PROVEEDOR EMPATADO SA' });
  const tx = await movimiento({ ref: 'EMPATE-1', descripcion: 'PAGO PROVEEDOR EMPATADO SA', monto: -700000, fecha: '2026-03-12' });

  const p = await propuestasDelEstado(db, empresa, { statementId, days: 5 });
  const fila = p.find((f) => f.transactionId === tx);
  const uno = fila.propuestas.filter((x) => x.tipo === '1:1' && x.score === fila.propuestas[0].score);
  assert.ok(uno.length >= 2, `deben empatar al menos dos propuestas: ${JSON.stringify(fila.propuestas.map((x) => [x.tipo, x.score]))}`);

  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const filas = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta' AND match_type = '1:1' ORDER BY id",
    [empresa, tx],
  );
  const empatadas = filas.filter((f) => Number(f.score) === Number(filas[0].score));
  assert.ok(empatadas.length >= 2, 'hay al menos dos filas empatadas');
  assert.notEqual(empatadas[0].proposal_id, empatadas[1].proposal_id, 'cada propuesta tiene su identificador');

  await aceptarPropuesta(db, { companyId: empresa, userId: S.userId, matchId: empatadas[0].id });
  const confirmadas = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'confirmada'",
    [empresa, tx],
  );
  assert.equal(confirmadas.length, 1, 'se confirma sólo la propuesta aceptada');
  const est = await paymentState(db, empresa, [a, b]);
  const pendientes = [est.get(Number(a)).pending, est.get(Number(b)).pending].sort((x, y) => x - y);
  assert.deepEqual(pendientes, [0, 700000], 'una factura queda pagada y la otra no');
});

test('BLOQUE 0: la misma factura propuesta a dos movimientos se recalcula al aceptar uno', async () => {
  const fac = await factura({ tipo: 'I', emitida: false, total: 900000, fecha: '2026-03-13T10:00:00', rfc: 'GGG070707GG7', nombre: 'PROVEEDOR DOBLE PAGO SA' });
  const t1 = await movimiento({ ref: 'DOBLE-1', descripcion: 'PAGO PROVEEDOR DOBLE PAGO RFC GGG070707GG7', monto: -900000, fecha: '2026-03-14' });
  const t2 = await movimiento({ ref: 'DOBLE-2', descripcion: 'PAGO PROVEEDOR DOBLE PAGO RFC GGG070707GG7', monto: -900000, fecha: '2026-03-15' });

  const p = await propuestasDelEstado(db, empresa, { statementId, days: 5 });
  const f1 = p.find((f) => f.transactionId === t1);
  const f2 = p.find((f) => f.transactionId === t2);
  assert.ok(f1.propuestas.some((x) => x.cfdiIds.includes(fac)), 'el primer movimiento propone la factura');
  assert.ok(f2.propuestas.some((x) => x.cfdiIds.includes(fac)), 'el segundo movimiento también propone la misma factura');

  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const m1 = await db.get(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND cfdi_id = ? AND status = 'propuesta'",
    [empresa, t1, fac],
  );
  await aceptarPropuesta(db, { companyId: empresa, userId: S.userId, matchId: m1.id });

  // La factura quedó saldada: el segundo movimiento ya no la propone.
  const quedan = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta'",
    [empresa, t2],
  );
  assert.ok(!quedan.some((q) => Number(q.cfdi_id) === Number(fac)), 'la factura saldada ya no se propone a otro movimiento');
  const est = await paymentState(db, empresa, [fac]);
  assert.equal(est.get(Number(fac)).pending, 0);
});


test('BLOQUE 1 · un descarte se recuerda por par movimiento-factura', async () => {
  const fac = await factura({ tipo: 'I', emitida: false, total: 450000, fecha: '2026-03-22T10:00:00', rfc: 'HHH080808HH8', nombre: 'PROVEEDOR DESCARTE SA' });
  const tx = await movimiento({ ref: 'D1', descripcion: 'PAGO PROVEEDOR DESCARTE RFC HHH080808HH8', monto: -450000, fecha: '2026-03-23' });

  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const m = await db.get("SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND cfdi_id = ? AND status = 'propuesta'", [empresa, tx, fac]);
  assert.ok(m, 'la factura se propone al movimiento antes de descartarla');

  await descartarPropuesta(db, { companyId: empresa, matchId: m.id });

  // Re-analizar el estado de cuenta: no debe reaparecer.
  await guardarPropuestas(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  const tras = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND cfdi_id = ? AND status = 'propuesta'",
    [empresa, tx, fac],
  );
  assert.equal(tras.length, 0, 'el descarte se recuerda: no se vuelve a proponer esa factura para ese movimiento');

  // Restablecer descartes: vuelve a aparecer.
  const r = await restablecerDescartes(db, { companyId: empresa, userId: S.userId, statementId, days: 5 });
  assert.ok(r.descartesOlvidados >= 1, 'se olvidó al menos un descarte');
  const vuelve = await db.all(
    "SELECT * FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND cfdi_id = ? AND status = 'propuesta'",
    [empresa, tx, fac],
  );
  assert.equal(vuelve.length, 1, 'al restablecer, la factura se propone otra vez');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(`#   motor: ${engineLabel}`);
});
