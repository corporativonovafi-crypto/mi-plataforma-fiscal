/**
 * Bloque 4 · Fiscal: depreciación, moneda extranjera, pagos provisionales,
 * pérdidas, saldos a favor, CUFIN/CUCA, ISN y EMA.
 *
 * Cada caso lleva su número escrito a mano en el comentario.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, engineLabel } from './db-helper.js';
import { openDb, migrate, insert } from '../src/db/index.js';
import { nowISO } from '../src/core/util.js';
import { seedDemo } from '../src/db/seed.js';
import { altaActivo, depreciacionMensual, depreciar, listarActivos, bajaActivo, recuperarSeguro } from '../src/domain/depreciacion.js';
import { registrarTc, altaCuenta, revaluar, listarCuentas, diferenciaRevaluacion } from '../src/domain/moneda.js';
import { calcular, registrar as registrarPago, listar as listarPagos, registrarAnual } from '../src/domain/pagos.js';
import { registrar as registrarPerdida, aplicar as aplicarPerdida } from '../src/domain/perdidas.js';
import { registrar as registrarSaldo, aplicar as aplicarSaldo, actualizar as actualizarSaldo, listar as listarSaldos } from '../src/domain/saldos_favor.js';
import { calcularCufin, calcularCuca, guardarCufin } from '../src/domain/cufin.js';
import { guardarTarifa, calcular as calcularIsn } from '../src/domain/isn.js';
import { importar as importarEma, cruzar as cruzarEma } from '../src/domain/ema.js';
import { guardarAjustes } from '../src/domain/ajustes.js';

let db; let T; let empresa; let userId;

test('preparación', async () => {
  T = await createTestDb('fiscal');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'fiscal@ficticio.mx', password: 'Fiscal.2026' });
  empresa = S.companyId; userId = S.userId;
  // Cuentas de resultado cambiario del Anexo 24 para probar la revaluación.
  await insert(db, 'accounts', { company_id: empresa, code: '702.01', name: 'Utilidad cambiaria', type: 'rif', nature: 'A', level: 2,
    sat_code: '702.01', is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  await insert(db, 'accounts', { company_id: empresa, code: '701.01', name: 'Pérdida cambiaria', type: 'rif', nature: 'D', level: 2,
    sat_code: '701.01', is_postable: 1, is_active: 1, created_at: nowISO(), updated_at: nowISO() });
  console.log(`  motor: ${engineLabel()}`);
});

test('depreciación: 30,000.00 al 30 % anual son 750.00 al mes y se detiene al agotarse', async () => {
  console.log('  prueba');
  // 30,000.00 × 30 % = 9,000.00 al año / 12 = 750.00 al mes.
  assert.equal(depreciacionMensual(3000000, 0, 30), 75000);
  const { id, mensual } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo de cómputo ficticio', categoria: 'computo',
    fechaAdquisicion: '2026-01-15', monto: 3000000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  assert.equal(mensual, 75000);
  const r1 = await depreciar(db, { companyId: empresa, periodo: '2026-01', userId });
  assert.equal(r1.total, 75000);
  assert.ok(r1.poliza_id > 0, 'genera póliza en borrador');
  const pol = await db.get('SELECT status, total_debit FROM polizas WHERE id = ?', [r1.poliza_id]);
  assert.equal(pol.status, 'borrador');
  assert.equal(Number(pol.total_debit), 75000);
  // Repetir el mismo mes no duplica.
  const r1b = await depreciar(db, { companyId: empresa, periodo: '2026-01', userId });
  assert.equal(r1b.total, 0);
  await depreciar(db, { companyId: empresa, periodo: '2026-02', userId });
  const r3 = await depreciar(db, { companyId: empresa, periodo: '2026-03', userId });
  assert.equal(r3.registros[0].acumulado, 225000, 'tres meses = 2,250.00');
  const [act] = await listarActivos(db, empresa);
  assert.equal(act.pendiente, 2775000);
  // Cuarenta meses después ya no deprecia: 40 × 750.00 = 30,000.00.
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 3000000 WHERE id = ?', [id]);
  const r40 = await depreciar(db, { companyId: empresa, periodo: '2026-04', userId });
  assert.equal(r40.total, 0);
});


test('baja de activo: 30,000.00 con 18,000.00 depreciados que se venden en 15,000.00 dan utilidad de 3,000.00', async () => {
  // 24 meses × 750.00 = 18,000.00 de depreciación acumulada; valor contable 12,000.00.
  // Venta en 15,000.00 → utilidad 15,000.00 − 12,000.00 = 3,000.00.
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo de cómputo para venta', categoria: 'computo',
    fechaAdquisicion: '2024-01-10', monto: 3000000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  let anio = 2024; let mes = 1;
  for (let i = 0; i < 24; i += 1) {
    await depreciar(db, { companyId: empresa, periodo: `${anio}-${String(mes).padStart(2, '0')}`, userId, generarPoliza: false });
    mes += 1; if (mes > 12) { mes = 1; anio += 1; }
  }
  const antes = await db.get('SELECT depreciacion_acumulada FROM activos_fijos WHERE id = ?', [id]);
  assert.equal(Number(antes.depreciacion_acumulada), 1800000, '18,000.00 acumulados en 24 meses');
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-12-20', precioVenta: 1500000,
    cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId });
  assert.equal(r.valor_contable, 1200000);
  assert.equal(r.resultado, 300000, 'utilidad 3,000.00');
  assert.ok(r.poliza_id > 0);
  const pol = await db.get('SELECT status, total_debit, total_credit FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador');
  assert.equal(Number(pol.total_debit), 3300000, 'cargo 18,000.00 + 15,000.00');
  assert.equal(Number(pol.total_credit), 3300000, 'abono 30,000.00 + 3,000.00');
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [r.poliza_id]);
  assert.deepEqual(lineas.map((l) => [Number(l.debit), Number(l.credit)]), [[1800000, 0], [0, 3000000], [1500000, 0], [0, 300000]]);
  // Ya de baja: no se vuelve a depreciar ni a dar de baja.
  await assert.rejects(() => bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-12-21', precioVenta: 100, cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId }), /ya está dado de baja/);
  const despues = await depreciar(db, { companyId: empresa, periodo: '2026-12', userId, generarPoliza: false });
  assert.equal(despues.registros.some((x) => x.activo_id === id), false);
  const [enLista] = (await listarActivos(db, empresa)).filter((x) => x.id === id);
  assert.equal(enLista.estatus, 'baja');
  assert.equal(Number(enLista.resultado_baja), 300000);
});

test('baja con pérdida: valor contable 12,000.00 vendido en 9,000.00 da pérdida de 3,000.00', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Mobiliario para pérdida', categoria: 'mobiliario',
    fechaAdquisicion: '2025-01-10', monto: 1200000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 0 WHERE id = ?', [id]);
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-12-20', precioVenta: 900000,
    cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId });
  assert.equal(r.resultado, -300000, 'pérdida 3,000.00');
  const pol = await db.get('SELECT total_debit FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(Number(pol.total_debit), 1200000, 'cargo 9,000.00 + pérdida 3,000.00 = 12,000.00');
});

test('moneda extranjera: activo en USD que sube de 17.00 a 17.50 da ganancia de 500.00', async () => {
  // 1,000.00 USD × (17.50 − 17.00) = 500.00 de utilidad para un ACTIVO.
  assert.equal(diferenciaRevaluacion(100000, 17, 17.5), 50000);
  assert.equal(diferenciaRevaluacion(100000, 17, 17.5, 'activo'), 50000);
  await registrarTc(db, { companyId: empresa, fecha: '2026-01-31', moneda: 'USD', tipoCambio: 17, fuente: 'DOF ficticio' });
  const c = await altaCuenta(db, { companyId: empresa, cuenta: '1101', moneda: 'USD', saldoMe: 100000, tcOriginal: 17 });
  assert.equal(c.naturaleza, 'activo');
  assert.equal(c.valor_mxn, 1700000, '17,000.00 al tipo original');
  const r = await revaluar(db, { companyId: empresa, fecha: '2026-01-31', tipoCambio: 17.5, userId, cuentaGanancia: '702.01', cuentaPerdida: '701.01' });
  assert.equal(r.ganancia, 50000);
  assert.equal(r.perdida, 0);
  assert.equal(r.poliza_id > 0, true);
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [r.poliza_id]);
  assert.equal(Number(lineas[0].debit), 50000, 'cargo a la cuenta extranjera');
  assert.equal(Number(lineas[1].credit), 50000, 'abono a utilidad cambiaria 702.01');
  const [cuenta] = await listarCuentas(db, empresa);
  assert.equal(Number(cuenta.tc_actual), 17.5);
});

test('moneda extranjera: proveedor (PASIVO) en USD que sube de 17.00 a 17.50 da PÉRDIDA de 500.00', async () => {
  // La deuda de 1,000.00 USD pasa de 17,000.00 a 17,500.00: la empresa debe 500.00 más → pérdida.
  assert.equal(diferenciaRevaluacion(100000, 17, 17.5, 'pasivo'), -50000);
  const p = await altaCuenta(db, { companyId: empresa, cuenta: '2101', moneda: 'USD', saldoMe: 100000, tcOriginal: 17 });
  assert.equal(p.naturaleza, 'pasivo', 'la cuenta 2101 PROVEEDORES es de pasivo');
  // Se revierte la anterior para revaluar sólo el pasivo (se deja el tipo del activo ya en 17.50).
  const r = await revaluar(db, { companyId: empresa, fecha: '2026-01-31', tipoCambio: 17.5, userId, moneda: 'USD' });
  assert.equal(r.ganancia, 0);
  assert.equal(r.perdida, 50000);
  const movs = r.movimientos.filter((m) => m.cuenta === '2101');
  assert.equal(movs.length, 1);
  assert.equal(movs[0].diferencia, -50000);
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [r.poliza_id]);
  assert.equal(Number(lineas[0].debit), 50000, 'cargo a pérdida cambiaria 701.01');
  assert.equal(Number(lineas[1].credit), 50000, 'abono al proveedor (pasivo)');
});

test('las cuentas de resultado cambiario se validan contra el Anexo 24', async () => {
  // 7101 es gastos financieros (701.11), no utilidad cambiaria.
  await assert.rejects(() => revaluar(db, { companyId: empresa, fecha: '2026-02-01', tipoCambio: 18, userId, moneda: 'USD', cuentaGanancia: '7101', cuentaPerdida: '701.01' }),
    /no es de utilidad cambiaria del Anexo 24/);
  await assert.rejects(() => revaluar(db, { companyId: empresa, fecha: '2026-02-01', tipoCambio: 18, userId, moneda: 'USD', cuentaGanancia: '702.01', cuentaPerdida: '1101' }),
    /no es de pérdida cambiaria del Anexo 24/);
  // Con las cuentas correctas sí revalúa: 1,000.00 USD × (18.00 − 17.50) = 500.00 de ganancia en el activo
  // y 500.00 de pérdida en el pasivo; se compensan.
  const r = await revaluar(db, { companyId: empresa, fecha: '2026-02-01', tipoCambio: 18, userId, moneda: 'USD' });
  assert.equal(r.ganancia, 50000);
  assert.equal(r.perdida, 50000);
});

test('pago provisional ISR: ingresos 1,000,000.00 × 0.08 = 80,000.00; 30 % = 24,000.00', async () => {
  // Marzo: 1,000,000.00 × 0.08 = 80,000.00 de utilidad; menos PTU 0 y pérdidas 0
  // = base 80,000.00; × 30 % = 24,000.00; menos pagos previos 16,000.00 = 8,000.00.
  const c = calcular({ ingresosNominales: 100000000, coeficiente: 0.08, pagosAnteriores: 1600000 });
  assert.equal(c.utilidad_estimada, 8000000);
  assert.equal(c.base, 8000000);
  assert.equal(c.impuesto, 2400000);
  assert.equal(c.a_cargo, 800000);
  // Enero y febrero acumulan pagos anteriores de verdad en la base.
  await registrarPago(db, { companyId: empresa, userId, ejercicio: 2026, mes: 1, ingresosNominales: 30000000, coeficiente: 0.08 });
  const p2 = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2026, mes: 2, ingresosNominales: 60000000, coeficiente: 0.08 });
  assert.equal(p2.pagos_anteriores, 720000, 'enero: 300,000.00 × 0.08 × 30 % = 7,200.00');
  assert.equal(p2.a_cargo, 720000, 'febrero: 14,400.00 − 7,200.00 = 7,200.00');
  const p3 = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2026, mes: 3, ingresosNominales: 100000000, coeficiente: 0.08 });
  assert.equal(p3.a_cargo, 960000, 'marzo: 24,000.00 − 14,400.00 = 9,600.00');
  const pagos = await listarPagos(db, empresa, 2026);
  assert.equal(pagos.length, 3);
  await assert.rejects(() => registrarPago(db, { companyId: empresa, userId, ejercicio: 2026, mes: 4, ingresosNominales: 0, coeficiente: 0.08 }), /mayores a cero/);
});


test('coeficiente de utilidad desde la declaración anual y PTU pagada disminuida', async () => {
  // Declaración 2027: ingresos 4,000,000.00, utilidad 800,000.00 → coeficiente 0.2000.
  const an = await registrarAnual(db, { companyId: empresa, ejercicio: 2027, ingresosNominales: 400000000, utilidadFiscal: 80000000 });
  assert.equal(an.coeficiente, 0.2);
  // Pago de marzo 2028 sin capturar coeficiente: lo toma de la anual anterior.
  // 1,500,000.00 × 0.2000 = 300,000.00; menos PTU pagada 45,000.00 = 255,000.00; 30 % = 76,500.00.
  const p = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2028, mes: 3, ingresosNominales: 150000000, ptuPagada: 4500000 });
  assert.equal(p.coeficiente, 0.2);
  assert.equal(p.utilidad_estimada, 30000000);
  assert.equal(p.ptu_pagada, 4500000);
  assert.equal(p.base, 25500000);
  assert.equal(p.impuesto, 7650000);
  assert.equal(p.a_cargo, 7650000);
  // Si no hay anual del año anterior ni coeficiente capturado, se pide en lugar de inventar.
  await assert.rejects(() => registrarPago(db, { companyId: empresa, userId, ejercicio: 2031, mes: 1, ingresosNominales: 1000000 }),
    /declaración anual de 2030/);
  // La PTU se puede dejar vacía y se toma de la anual del mismo ejercicio.
  await registrarAnual(db, { companyId: empresa, ejercicio: 2029, ingresosNominales: 100000000, utilidadFiscal: 10000000, ptuPagada: 2000000 });
  const p2 = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2029, mes: 1, ingresosNominales: 10000000, coeficiente: 0.1 });
  assert.equal(p2.ptu_pagada, 2000000, 'PTU tomada de la anual 2029');
  assert.equal(p2.base, 0, 'utilidad 100,000.00 × 0.1 = 10,000.00 − PTU 20,000.00 → 0');
});

test('pérdidas fiscales: 100,000.00 de 2024 aplicadas 30,000.00 en 2026 dejan 70,000.00', async () => {
  await registrarPerdida(db, { companyId: empresa, ejercicio: 2024, monto: 10000000 });
  const r = await aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, monto: 3000000 });
  assert.equal(r.aplicado, 3000000);
  assert.equal(r.detalle[0].remanente, 7000000);
  assert.equal(r.aviso, 'Sin INPC cargado para el periodo: se aplica factor 1');
  // Con INPC 2024 = 130 y 2026 = 143 el factor es 1.1: 70,000.00 × 1.1 = 77,000.00.
  await db.run("INSERT INTO indices_economicos (clave, fecha, valor, fuente) VALUES ('INPC','2024',130,'INEGI ficticio'),('INPC','2026',143,'INEGI ficticio')");
  const r2 = await aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, monto: 7700000 });
  assert.equal(r2.detalle[0].factor, 1.1);
  assert.equal(r2.aplicado, 7700000);
  // Ya agotada, una pérdida de 2015 (más de diez años) no se aplica.
  await registrarPerdida(db, { companyId: empresa, ejercicio: 2015, monto: 500000 });
  const r3 = await aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, monto: 100000 });
  assert.equal(r3.aplicado, 0, 'la de 2015 quedó fuera de los diez ejercicios');
  assert.equal(r3.no_aplicado, 100000);
});


test('pérdidas fiscales con INPC mensual: 50,000.00 de dic-2023 aplicadas en mar-2026 con 143/128 = 1.1172', async () => {
  await db.run("INSERT INTO indices_economicos (clave, fecha, valor, fuente) VALUES ('INPC','2023-12',128,'INEGI ficticio'),('INPC','2026-03',143,'INEGI ficticio')");
  await registrarPerdida(db, { companyId: empresa, ejercicio: 2023, monto: 5000000 });
  const r = await aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, mes: 3, monto: 5586000 });
  // 143 / 128 = 1.1171875 → 1.1172; 5,000,000 × 1.1172 = 5,586,000 centavos = 55,860.00.
  assert.equal(r.factor, 1.1172);
  assert.equal(r.detalle[0].aplicado, 5586000);
  assert.equal(r.detalle[0].remanente, 0);
  assert.equal(r.aviso, null);
  // El mes pesa: en abril con el mismo INPC no hay cambio, pero sin INPC del mes se cae al del año.
  await registrarPerdida(db, { companyId: empresa, ejercicio: 2023, monto: 1000000 });
  const abril = await aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, mes: 4, monto: 1000000 });
  assert.equal(abril.factor, 1.1172, 'abril usa el INPC del año porque no hay 2026-04');
  await assert.rejects(() => aplicarPerdida(db, { companyId: empresa, ejercicio: 2026, mes: 13, monto: 100 }), /Mes de aplicación/);
});

test('saldos a favor: 10,000.00 menos 6,000.00 compensados, actualizados 5 % = 4,200.00', async () => {
  const s = await registrarSaldo(db, { companyId: empresa, impuesto: 'ISR', ejercicio: 2025, monto: 1000000 });
  const a = await aplicarSaldo(db, { companyId: empresa, saldoId: s.id, monto: 600000, fecha: '2026-02-10', contra: 'ISR 2026' });
  assert.equal(a.remanente, 400000);
  const u = await actualizarSaldo(db, { companyId: empresa, saldoId: s.id, factor: 1.05, fecha: '2026-03-01' });
  assert.equal(u.remanente, 420000);
  const l = await listarSaldos(db, empresa);
  assert.equal(l.total, 420000);
  assert.equal(l.movimientos.length, 2);
  await assert.rejects(() => aplicarSaldo(db, { companyId: empresa, saldoId: s.id, monto: 500000 }), /supera el remanente/);
  // Pago de lo indebido: mismo tratamiento, distinto origen.
  const pi = await registrarSaldo(db, { companyId: empresa, impuesto: 'IVA', ejercicio: 2025, monto: 250000, origen: 'pago_indebido' });
  assert.equal(pi.remanente, 250000);
});

test('CUFIN: 100,000.00 + (200,000.00 − 60,000.00) − 50,000.00 = 190,000.00; excedente al 42.86 %', async () => {
  const c = calcularCufin({ saldoInicial: 10000000, utilidadFiscal: 20000000, isrEjercicio: 6000000, dividendos: 5000000 });
  assert.equal(c.ufin, 14000000);
  assert.equal(c.saldo_final, 19000000);
  assert.equal(c.isr_dividendos, 0);
  // Dividendos por 260,000.00: excedente 20,000.00 × 42.86 % = 8,572.00.
  const c2 = calcularCufin({ saldoInicial: 10000000, utilidadFiscal: 20000000, isrEjercicio: 6000000, dividendos: 26000000 });
  assert.equal(c2.excedente, 2000000);
  assert.equal(c2.isr_dividendos, 857200);
  assert.equal(c2.saldo_final, 0);
  const g = await guardarCufin(db, { companyId: empresa, ejercicio: 2026, saldoInicial: 10000000, utilidadFiscal: 20000000, isrEjercicio: 6000000, dividendos: 5000000 });
  assert.equal(g.saldo_final, 19000000);
  // CUCA: 50,000.00 × (143/130 = 1.1) = 55,000.00 + 10,000.00 = 65,000.00.
  const k = calcularCuca({ saldoInicial: 5000000, inpcInicio: 130, inpcFinal: 143, aportaciones: 1000000 });
  assert.equal(k.saldo_final, 6500000);
});


test('CUFIN y CUCA arrastran el saldo del ejercicio anterior (CUCA actualizada por INPC)', async () => {
  const { guardarCuca } = await import('../src/domain/cufin.js');
  // CUFIN 2026 quedó en 190,000.00 en la prueba anterior; 2027 arranca con ese saldo.
  const c27 = await guardarCufin(db, { companyId: empresa, ejercicio: 2027, utilidadFiscal: 10000000, isrEjercicio: 3000000, dividendos: 0 });
  assert.equal(c27.saldo_inicial, 19000000, 'arrastra 190,000.00 del ejercicio anterior');
  assert.equal(c27.arrastre, true);
  assert.equal(c27.ufin, 7000000);
  assert.equal(c27.saldo_final, 26000000);
  // CUCA 2025 = 100,000.00; con INPC dic-2025 140 y dic-2026 147 (factor 1.05) → 2026 arranca en 105,000.00.
  await db.run("INSERT INTO indices_economicos (clave, fecha, valor, fuente) VALUES ('INPC','2025-12',140,'INEGI ficticio'),('INPC','2026-12',147,'INEGI ficticio')");
  const k25 = await guardarCuca(db, { companyId: empresa, ejercicio: 2025, saldoInicial: 10000000, inpcInicio: 1, inpcFinal: 1 });
  assert.equal(k25.saldo_final, 10000000);
  const k26 = await guardarCuca(db, { companyId: empresa, ejercicio: 2026, aportaciones: 0 });
  assert.equal(k26.arrastre, true);
  assert.equal(k26.factor_arrastre, 1.05);
  assert.equal(k26.saldo_inicial, 10500000);
  assert.equal(k26.saldo_final, 10500000);
  // Si se captura el saldo a mano, se respeta y no hay arrastre.
  const c28 = await guardarCufin(db, { companyId: empresa, ejercicio: 2028, saldoInicial: 50000000, utilidadFiscal: 0, isrEjercicio: 0 });
  assert.equal(c28.saldo_inicial, 50000000);
  assert.equal(c28.arrastre, false);
});

test('ISN: 3 % de 100,000.00 = 3,000.00 y se compara contra lo provisionado', async () => {
  await guardarTarifa(db, { estado: 'Jalisco', tasa: 3, fuente: 'Ley de Hacienda estatal ficticia', vigenciaDesde: '2026-01-01' });
  const r = await calcularIsn(db, { estado: 'Jalisco', fecha: '2026-03-15', base: 10000000, provisionado: 280000 });
  assert.equal(r.impuesto, 300000);
  assert.equal(r.diferencia, 20000, 'faltan 200.00 por provisionar');
  await assert.rejects(() => calcularIsn(db, { estado: 'Colima', fecha: '2026-03-15', base: 1000000 }), /No hay tarifa/);
});

test('EMA: cuotas IMSS por 12,345.00 contra 12,000.00 provisionados dan 345.00 de diferencia', async () => {
  const csv = ['RP-1234567890,riesgos,8000.00', 'RP-1234567890,enfermedades,4345.00'].join('\n');
  const imp = await importarEma(db, { companyId: empresa, periodo: '2026-03', texto: csv });
  assert.equal(imp.renglones, 2);
  assert.equal(imp.total, 1234500);
  const cr = await cruzarEma(db, { companyId: empresa, periodo: '2026-03', provisionado: 1200000 });
  assert.equal(cr.total, 1234500);
  assert.equal(cr.diferencia, 34500);
});


test('baja por destrucción: activo de 12,000.00 sin depreciación da pérdida de 12,000.00 y no pide precio', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo destruido', categoria: 'mobiliario',
    fechaAdquisicion: '2026-01-05', monto: 1200000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await assert.rejects(() => bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-06-30', tipo: 'destruccion', precioVenta: 5000, cuentaPerdida: '6104', userId }), /no se captura precio/);
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-06-30', tipo: 'destruccion', cuentaPerdida: '6104', userId });
  assert.equal(r.precio_venta, 0);
  assert.equal(r.resultado, -1200000);
  const pol = await db.get('SELECT total_debit, total_credit FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(Number(pol.total_debit), 1200000);
  assert.equal(Number(pol.total_credit), 1200000);
  const fila = await db.get('SELECT tipo_baja, precio_venta FROM activos_fijos WHERE id = ?', [id]);
  assert.equal(fila.tipo_baja, 'destruccion');
});

test('baja por donación: 10,000.00 con 4,000.00 depreciados dan pérdida de 6,000.00', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo donado', categoria: 'mobiliario',
    fechaAdquisicion: '2025-06-01', monto: 1000000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 400000 WHERE id = ?', [id]);
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-06-30', tipo: 'donacion', cuentaPerdida: '6104', userId });
  assert.equal(r.valor_contable, 600000);
  assert.equal(r.resultado, -600000, 'pérdida por el valor contable: 6,000.00');
  const lineas = await db.all('SELECT debit, credit FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [r.poliza_id]);
  assert.deepEqual(lineas.map((l) => [Number(l.debit), Number(l.credit)]), [[400000, 0], [0, 1000000], [600000, 0]]);
});

test('venta a crédito: la contrapartida tiene que ser clientes (105.xx) y la póliza cuadra', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo vendido a crédito', categoria: 'mobiliario',
    fechaAdquisicion: '2025-06-01', monto: 1000000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 200000 WHERE id = ?', [id]);
  // 1101 BANCOS (102.01) no es clientes.
  await assert.rejects(() => bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-07-15', precioVenta: 900000, aCredito: true,
    cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId }), /debe ir contra clientes/);
  // 1102 CLIENTES (105.01) sí.
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-07-15', precioVenta: 900000, aCredito: true,
    cuentaCobro: '1102', cuentaGanancia: '7101', cuentaPerdida: '6104', userId });
  assert.equal(r.resultado, 100000, 'valor contable 8,000.00 vendido en 9,000.00 = utilidad 1,000.00');
  assert.equal(r.a_credito, true);
  const pol = await db.get('SELECT total_debit, total_credit, status FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador');
  assert.equal(Number(pol.total_debit), 1100000, 'depreciación 2,000.00 + clientes 9,000.00');
  assert.equal(Number(pol.total_credit), 1100000, 'activo 10,000.00 + utilidad 1,000.00');
});

test('inicio de la depreciación configurable: al mes siguiente no deprecia el mes de compra', async () => {
  await guardarAjustes(db, empresa, { depreciacion: { inicio: 'mes_siguiente' } });
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo al mes siguiente', categoria: 'computo',
    fechaAdquisicion: '2027-05-10', monto: 1200000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  const mismo = await depreciar(db, { companyId: empresa, periodo: '2027-05', userId, generarPoliza: false });
  assert.equal(mismo.registros.some((x) => x.activo_id === id), false, 'mayo no deprecia');
  const siguiente = await depreciar(db, { companyId: empresa, periodo: '2027-06', userId, generarPoliza: false });
  assert.equal(siguiente.registros.some((x) => x.activo_id === id), true, 'junio sí deprecia');
  await guardarAjustes(db, empresa, { depreciacion: { inicio: 'mismo_mes' } });
});


test('baja por siniestro: valor contable 7,000.00 con seguro de 6,000.00 da pérdida de 1,000.00', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo siniestrado', categoria: 'mobiliario',
    fechaAdquisicion: '2024-02-01', monto: 1200000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 500000 WHERE id = ?', [id]);
  // 12,000.00 − 5,000.00 = 7,000.00 de valor contable; el seguro paga 6,000.00 → pérdida 1,000.00.
  const r = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-08-15', tipo: 'siniestro', precioVenta: 600000,
    cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId });
  assert.equal(r.tipo, 'siniestro');
  assert.equal(r.valor_contable, 700000);
  assert.equal(r.resultado, -100000, 'pérdida 1,000.00');
  const pol = await db.get('SELECT total_debit, total_credit, status FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador');
  assert.equal(Number(pol.total_debit), 1200000, 'acumulada 5,000.00 + seguro 6,000.00 + pérdida 1,000.00');
  assert.equal(Number(pol.total_credit), 1200000, 'activo 12,000.00');
});


test('recuperación de seguro posterior: pérdida de 7,000.00 y luego 6,000.00 del seguro dejan pérdida neta de 1,000.00', async () => {
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo siniestrado sin seguro al inicio', categoria: 'mobiliario',
    fechaAdquisicion: '2024-03-01', monto: 1200000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await db.run('UPDATE activos_fijos SET depreciacion_acumulada = 500000 WHERE id = ?', [id]);
  const baja = await bajaActivo(db, { companyId: empresa, activoId: id, fecha: '2026-09-01', tipo: 'siniestro', cuentaPerdida: '6104', userId });
  assert.equal(baja.resultado, -700000, 'pérdida por todo el valor contable: 7,000.00');
  await assert.rejects(() => recuperarSeguro(db, { companyId: empresa, activoId: id, fecha: '2026-10-05', monto: 800000, cuentaCobro: '1101', cuentaPerdida: '6104', userId }), /no puede superar el valor contable/);
  const r = await recuperarSeguro(db, { companyId: empresa, activoId: id, fecha: '2026-10-05', monto: 600000, cuentaCobro: '1101', cuentaPerdida: '6104', userId });
  assert.equal(r.valor_contable, 700000);
  assert.equal(r.recuperacion, 600000);
  assert.equal(r.perdida_neta, 100000, 'pérdida neta 1,000.00');
  const pol = await db.get('SELECT total_debit, total_credit, status FROM polizas WHERE id = ?', [r.poliza_id]);
  assert.equal(pol.status, 'borrador');
  assert.equal(Number(pol.total_debit), 600000);
  assert.equal(Number(pol.total_credit), 600000);
  // No es siniestro: se rechaza.
  const otro = await altaActivo(db, { companyId: empresa, nombre: 'Equipo vendido', categoria: 'mobiliario',
    fechaAdquisicion: '2025-03-01', monto: 500000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  await bajaActivo(db, { companyId: empresa, activoId: otro.id, fecha: '2026-09-01', tipo: 'venta', precioVenta: 100000, cuentaCobro: '1101', cuentaGanancia: '7101', cuentaPerdida: '6104', userId });
  await assert.rejects(() => recuperarSeguro(db, { companyId: empresa, activoId: otro.id, fecha: '2026-10-05', monto: 1000, cuentaCobro: '1101', cuentaPerdida: '6104', userId }), /no se dio de baja por siniestro/);
});

test('prorrateo del mes de adquisición: 750.00 de julio tomado el día 16 = 750 × 16/31 = 387.10', async () => {
  await guardarAjustes(db, empresa, { depreciacion: { inicio: 'prorrateo' } });
  const { id } = await altaActivo(db, { companyId: empresa, nombre: 'Equipo prorrateado', categoria: 'computo',
    fechaAdquisicion: '2030-07-16', monto: 3000000, cuentaGasto: '6104', cuentaDepreciacion: '1107', cuentaActivo: '1101' });
  const r = await depreciar(db, { companyId: empresa, periodo: '2030-07', userId, generarPoliza: false });
  const mio = r.registros.find((x) => x.activo_id === id);
  assert.ok(mio, 'se depreció el mes de adquisición');
  assert.equal(mio.importe, 38710, '750.00 × 16/31 = 387.096… → 387.10');
  // El mes siguiente ya es completo: 750.00.
  const r2 = await depreciar(db, { companyId: empresa, periodo: '2030-08', userId, generarPoliza: false });
  assert.equal(r2.registros.find((x) => x.activo_id === id).importe, 75000);
  await guardarAjustes(db, empresa, { depreciacion: { inicio: 'mismo_mes' } });
});


test('pago provisional con exceso: si lo ya pagado supera el impuesto del mes no hay a cargo y se reporta el exceso', async () => {
  // Enero 2032: 1,000,000.00 × 0.2 = 200,000.00 → 30 % = 60,000.00 a cargo.
  const ene = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2032, mes: 1, ingresosNominales: 100000000, coeficiente: 0.2, ptuPagada: 0 });
  assert.equal(ene.a_cargo, 6000000);
  assert.equal(ene.pago_en_exceso, 0);
  // Febrero: 700,000.00 × 0.2 = 140,000.00 → 42,000.00; ya pagó 60,000.00 → a cargo 0 y exceso 18,000.00.
  const feb = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2032, mes: 2, ingresosNominales: 70000000, coeficiente: 0.2, ptuPagada: 0 });
  assert.equal(feb.impuesto, 4200000);
  assert.equal(feb.a_cargo, 0);
  assert.equal(feb.pago_en_exceso, 1800000);
  // Marzo: 900,000.00 × 0.2 = 180,000.00 → 54,000.00; pagó 60,000.00 → exceso acumulado 6,000.00 (no se suma el de febrero).
  const mar = await registrarPago(db, { companyId: empresa, userId, ejercicio: 2032, mes: 3, ingresosNominales: 90000000, coeficiente: 0.2, ptuPagada: 0 });
  assert.equal(mar.impuesto, 5400000);
  assert.equal(mar.a_cargo, 0);
  assert.equal(mar.pago_en_exceso, 600000);
  const f = await db.get('SELECT pago_en_exceso FROM pagos_provisionales WHERE company_id = ? AND ejercicio = 2032 AND mes = 2', [empresa]);
  assert.equal(Number(f.pago_en_exceso), 1800000, 'el exceso queda guardado en la tabla');
});


test('CUFIN por acción: 190,000.00 de saldo final entre 1,000 acciones son 190.00 por acción', async () => {
  const c = await guardarCufin(db, { companyId: empresa, ejercicio: 2033, saldoInicial: 10000000, utilidadFiscal: 20000000, isrEjercicio: 6000000,
    dividendos: 5000000, acciones: 1000 });
  assert.equal(c.saldo_final, 19000000);
  assert.equal(c.cufin_por_accion, 19000, '190.00 por acción');
  const sin = await guardarCufin(db, { companyId: empresa, ejercicio: 2034, utilidadFiscal: 0, isrEjercicio: 0, saldoInicial: 1000 });
  assert.equal(sin.cufin_por_accion, null, 'sin acciones capturadas no se calcula');
});


test('constancia del saldo a favor: PDF con el remanente después de compensar y actualizar', async () => {
  const { constanciaSaldo } = await import('../src/domain/saldos_favor.js');
  const l = await listarSaldos(db, empresa);
  const original = l.saldos.find((x) => x.impuesto === 'ISR' && Number(x.remanente) === 420000);
  const pdf = await constanciaSaldo(db, empresa, original.id);
  assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 1000);
  await assert.rejects(() => constanciaSaldo(db, empresa, 999999), /no encontrado/);
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
