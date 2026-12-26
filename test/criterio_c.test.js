/**
 * Criterio de la Fase C, verificado de extremo a extremo sin navegador:
 * empresa con máscara 4-3-3 y catálogo base → una póliza de cada tipo (1-4)
 * → balanza cuadrada → exportación a CONTPAQi con los cuatro tipos.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { crearCatalogoBase, CATALOGO_BASE } from '../src/domain/plan_cuentas.js';
import { createPoliza, changeStatus, listPolizas } from '../src/domain/polizas.js';
import { balanza, estadoResultados, balanceGeneral } from '../src/domain/reportes.js';
import { exportPolizas } from '../src/export/contpaqi.js';

let db;
let T;
let S;
let empresa;

const cuenta = async (code) => db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [empresa, code]);

const crear = async (type, number, concept, date, lineas) => {
  const p = await createPoliza(db, { companyId: empresa, userId: S.userId, type, date, concept, lines: lineas });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p.polizaId, status: 'autorizada' });
  await changeStatus(db, { companyId: empresa, userId: S.userId, polizaId: p.polizaId, status: 'contabilizada' });
  return p;
};

test('preparación: empresa nueva con máscara 4-3-3 y catálogo base', async () => {
  T = await createTestDb('criterioC');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: `crit-${Date.now()}@ficticio.mx`, password: 'Criterio.C.Ficticio.26' });

  empresa = await insert(db, 'companies', {
    legal_name: 'EMPRESA FICTICIA DEL CRITERIO SA DE CV',
    rfc: 'XAXX010101000',
    tax_regime: '601',
    currency: 'MXN',
    account_mask: '4-3-3',
    fiscal_year: 2026,
    is_active: 1,
    is_demo: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  await insert(db, 'company_users', { company_id: empresa, user_id: S.userId, role: 'admin', created_at: new Date().toISOString() });
  for (let m = 1; m <= 12; m++) {
    await insert(db, 'periods', { company_id: empresa, year: 2026, month: m, status: 'abierto', opened_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  }
  const r = await crearCatalogoBase(db, { companyId: empresa, userId: S.userId, mask: '4-3-3' });
  console.log(`  motor: ${engineLabel()} · catálogo base: ${r.creadas} cuentas`);
  assert.equal(r.creadas, CATALOGO_BASE.length);
});

test('una póliza de cada tipo, con cuentas del catálogo base', async () => {
  const bancos = await cuenta('1100001');
  const ingresos = await cuenta('4100001');
  const gastos = await cuenta('6100001');
  const proveedores = await cuenta('2100001');
  const ordenD = await cuenta('8100001');
  const ordenA = await cuenta('8100002');

  // 1 · Ingresos
  await crear('I', 1, 'VENTA DE SERVICIOS FICTICIA', '2026-03-05', [
    { account_id: bancos.id, debit: 116000, credit: 0 },
    { account_id: ingresos.id, debit: 0, credit: 100000 },
    { account_id: proveedores.id, debit: 0, credit: 16000 },
  ]);
  // 2 · Egresos
  await crear('E', 1, 'GASTO FICTICIO', '2026-03-10', [
    { account_id: gastos.id, debit: 50000, credit: 0 },
    { account_id: proveedores.id, debit: 0, credit: 50000 },
  ]);
  // 3 · Diario
  await crear('D', 1, 'PAGO A PROVEEDOR FICTICIO', '2026-03-15', [
    { account_id: proveedores.id, debit: 30000, credit: 0 },
    { account_id: bancos.id, debit: 0, credit: 30000 },
  ]);
  // 4 · Orden
  await crear('O', 1, 'JUICIO LABORAL FICTICIO', '2026-03-20', [
    { account_id: ordenD.id, debit: 200000, credit: 0 },
    { account_id: ordenA.id, debit: 0, credit: 200000 },
  ]);

  const todas = await listPolizas(db, empresa, { limit: 50 });
  assert.equal(todas.total, 4);
  assert.deepEqual(todas.rows.map((p) => p.type).sort(), ['D', 'E', 'I', 'O']);
  for (const p of todas.rows) assert.equal(p.total_debit, p.total_credit, `la póliza ${p.type}-${p.number} cuadra`);
});

test('la póliza de Orden no altera resultados ni balance, pero sí la balanza', async () => {
  const bal = await balanza(db, empresa, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(bal.balanced, true);
  // La balanza sí incluye las cuentas de orden.
  assert.ok(bal.rows.some((r) => r.type === 'orden'), 'la balanza muestra las cuentas de orden');

  const er = await estadoResultados(db, empresa, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(er.subtotals.ingresosNetos, 100000, 'ingresos sin la póliza de orden');
  assert.equal(er.gastos.total, 50000);
  assert.equal(er.result.utilidadNeta, 50000);

  const bg = await balanceGeneral(db, empresa, { to: '2026-03-31', from: '2026-03-01' });
  assert.equal(bg.ecuacion.cumple, true);
  const codigos = [...bg.activo.circulante.accounts, ...bg.activo.noCirculante.accounts, ...bg.pasivo.cortoPlazo.accounts, ...bg.pasivo.largoPlazo.accounts, ...bg.capital.accounts].map((a) => a.code);
  assert.ok(!codigos.some((c) => c.startsWith('81')), 'las cuentas de orden no entran al balance');
  // No se fija un número a mano: se comprueba que el total sea la suma de sus cuentas.
  const sumaActivo = [...bg.activo.circulante.accounts, ...bg.activo.noCirculante.accounts].reduce((a, x) => a + x.balance, 0);
  assert.equal(bg.activo.total, sumaActivo);
  assert.ok(bg.activo.total > 0, 'el activo debe tener saldo');
});

test('exportación a CONTPAQi con los cuatro tipos', async () => {
  const r = await exportPolizas(db, empresa, { from: '2026-03-01', to: '2026-03-31' });
  assert.equal(r.stats.polizas, 4);
  const tipos = r.txt.split('\r\n').filter((l) => l.startsWith('P ')).map((l) => l.slice(12, 16).trim()).sort();
  assert.deepEqual(tipos, ['1', '2', '3', '4'], 'ingresos, egresos, diario y orden');
  for (const l of r.txt.split('\r\n').filter(Boolean)) {
    if (l.startsWith('M1')) assert.equal(Buffer.byteLength(l, 'latin1'), 272);
    if (l.startsWith('P ')) assert.equal(Buffer.byteLength(l, 'latin1'), 185);
  }
  // Cada bloque cuadra en el archivo.
  for (const bloque of r.txt.split(/(?=^P )/m).filter((b) => b.trim())) {
    let d = 0; let c = 0;
    for (const row of bloque.split('\r\n').filter((l) => l.startsWith('M1'))) {
      const imp = Number(row.slice(67, 87).trim() || 0);
      if (row.slice(65, 66) === '0') d += imp; else c += imp;
    }
    assert.ok(Math.abs(d - c) < 0.005, `bloque descuadrado: ${d} vs ${c}`);
  }
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
