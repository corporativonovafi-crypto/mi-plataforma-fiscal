/**
 * Punto 2 · IVA en flujo de efectivo. Caso escrito a mano:
 *
 *   Factura recibida PPD 100,000 + IVA 16,000 (total 116,000)
 *     provisión:  gasto 100,000 · 119.01 16,000 / proveedores 116,000
 *   Pago parcial 58,000
 *     201 58,000 / banco 58,000  y traspaso  118.01 8,000 / 119.01 8,000
 *   Venta PPD 100,000 + IVA 16,000 y cobro parcial 58,000 → 209.01 → 208.01
 *   PUE: el IVA va directo a 118.01 / 208.01
 *   Retenciones 216.01 / 216.02 proporcionales al pago
 *   Reporte del mes que cuadra con la balanza
 *
 * Ejecutar: node --test test/iva_flujo.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { nowISO } from '../src/core/util.js';
import { createAccount } from '../src/domain/catalogo.js';
import { provisionarFactura, pagarFactura, cobrarFactura, reporteIvaMes, CUENTAS_IVA, NOMBRES_IVA, lineasFactura } from '../src/domain/iva_flujo.js';
import { balanza } from '../src/domain/reportes.js';
import { changeStatus } from '../src/domain/polizas.js';

let db;
let T;
let empresa;
let userId;

test('preparación: empresa ficticia con cuentas del flujo de efectivo', async () => {
  T = await createTestDb('iva');
  db = await openDb(T.url);
  await migrate(db);
  const S = await seedDemo(db, { email: 'iva@ficticio.mx', password: 'Iva.Ficticio.2026' });
  userId = S.userId;
  // Empresa propia, limpia, para que el mes tenga sólo los movimientos del caso.
  empresa = await insert(db, 'companies', {
    legal_name: 'EMPRESA DE IVA FICTICIA SA DE CV', rfc: 'XAXX010101000', tax_regime: '601',
    currency: 'MXN', account_mask: '4-3-3', fiscal_year: 2026, is_active: 1, is_demo: 1,
    settings: '{}', created_at: nowISO(), updated_at: nowISO(),
  });
  for (let m = 1; m <= 12; m += 1) {
    await insert(db, 'periods', { company_id: empresa, year: 2026, month: m, status: 'abierto', created_at: nowISO(), updated_at: nowISO() });
  }

  const cuentas = [
    ['1101', 'BANCOS', 'activo', 'D', '102.01'],
    ['1102', 'CLIENTES', 'activo', 'D', '105.01'],
    ['1103', 'IVA ACREDITABLE', 'activo', 'D', '118.01'],
    ['1104', 'RETENCIONES POR COBRAR', 'activo', 'D', '113.01'],
    ['1108', 'IVA ACREDITABLE PENDIENTE DE PAGO', 'activo', 'D', '119.01'],
    ['2101', 'PROVEEDORES', 'pasivo', 'A', '201.01'],
    ['4101', 'VENTAS GRAVADAS TASA GENERAL', 'ingresos', 'A', '401.01'],
    ['4104', 'VENTAS GRAVADAS AL 0%', 'ingresos', 'A', '401.04'],
    ['4107', 'VENTAS EXENTAS', 'ingresos', 'A', '401.07'],
    ['6101', 'GASTOS ADMINISTRATIVOS', 'gastos', 'D', '603.82'],
    ['6184', 'OTROS GASTOS GENERALES', 'gastos', 'D', '601.84'],
    ['2106', 'IVA TRASLADADO COBRADO', 'pasivo', 'A', '208.01'],
    ['2107', 'IVA TRASLADADO POR COBRAR', 'pasivo', 'A', '209.01'],
    ['2110', 'IMPUESTOS RETENIDOS DE IVA', 'pasivo', 'A', '216.10'],
    ['2111', 'ISR RETENIDO SERVICIOS PROFESIONALES', 'pasivo', 'A', '216.04'],
    ['2112', 'ISR RETENIDO ARRENDAMIENTO', 'pasivo', 'A', '216.03'],
    ['2113', 'OTRAS IMPUESTOS RETENIDOS', 'pasivo', 'A', '216.12'],
    ['1201', 'OTROS IMPUESTOS A FAVOR', 'activo', 'D', '113.08'],
    ['1202', 'ISR A FAVOR', 'activo', 'D', '113.02'],
  ];
  for (const [code, name, type, nature, agrup] of cuentas) {
    const ya = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [empresa, code]);
    if (ya) continue;
    await createAccount(db, { companyId: empresa, userId, code, name, type, nature, satCode: agrup });
  }
  console.log(`# motor: ${engineLabel()} · empresa ${empresa}`);
});

const factura = (extra) => ({
  id: 0, uuid: 'F-PPD-1', is_issued: 0, type: 'I', subtotal: 10000000, iva_trasladado: 1600000,
  total: 11600000, iva_retenido: 0, isr_retenido: 0, descuento: 0, metodo_pago: 'PPD',
  fecha: '2026-03-10T10:00:00',
  rfc_emisor: 'PROV010101AA1', nombre_emisor: 'PROVEEDOR FICTICIO SA',
  rfc_receptor: 'CLIE010101CC3', nombre_receptor: 'CLIENTE FICTICIO SA',
  ...extra,
});

const suma = (lines, campo) => lines.reduce((a, l) => a + Number(l[campo] || 0), 0);

test('factura recibida PPD: el IVA queda en 119.01 y no en 118.01', async () => {
  const c = factura({ id: 101 });
  const { lines } = await import('../src/domain/iva_flujo.js').then((m) => m.lineasFactura(db, empresa, c));
  const porCuenta = Object.fromEntries(lines.map((l) => [l.account_id, l]));
  const acred = await db.get("SELECT id FROM accounts WHERE company_id = ? AND sat_code = '118.01' LIMIT 1", [empresa]);
  const pend = await db.get("SELECT id FROM accounts WHERE company_id = ? AND sat_code = '119.01' LIMIT 1", [empresa]);
  const prov = await db.get("SELECT id FROM accounts WHERE company_id = ? AND sat_code = '201.01' LIMIT 1", [empresa]);
  assert.equal(porCuenta[pend.id].debit, 1600000, '119.01 debe 16,000');
  assert.equal(porCuenta[acred.id], undefined, '118.01 no se mueve al provisionar una PPD');
  // El proveedor va a su auxiliar por RFC, no a la cuenta general 201.01.
  const provLinea = lines.find((l) => l.credit === 11600000);
  const provCta = await db.get('SELECT * FROM accounts WHERE id = ?', [provLinea.account_id]);
  assert.match(provCta.name, /PROV010101AA1/, 'la provisión usa el auxiliar por RFC del proveedor');
  const general = await db.get("SELECT id FROM accounts WHERE company_id = ? AND sat_code = '201.01' LIMIT 1", [empresa]);
  assert.notEqual(provLinea.account_id, general.id, 'no se usa la cuenta general de proveedores');
  // Sin regla para este proveedor: 601.84 y aviso, nunca 601.01.
  const gastoLinea = lines.find((l) => l.debit === 10000000);
  const gastoCta = await db.get('SELECT * FROM accounts WHERE id = ?', [gastoLinea.account_id]);
  assert.equal(gastoCta.sat_code, '601.84', 'sin regla se sugiere 601.84 (Otros gastos generales)');
  assert.ok((await lineasFactura(db, empresa, c)).avisos.some((a) => /Sin regla/.test(a) && /601\.84/.test(a)), 'avisa que no hay regla para el proveedor');
  assert.equal(suma(lines, 'debit'), suma(lines, 'credit'));
});

test('pago parcial de 58,000 traspasa 8,000 de 119.01 a 118.01', async () => {
  const c = factura({ id: 101 });
  const r = await pagarFactura(db, { companyId: empresa, userId, cfdi: c, monto: 58000, fecha: '2026-03-15' });
  assert.equal(r.ivaAplicado, 800000, '16,000 × 58,000 / 116,000 = 8,000');
  assert.equal(r.banco, 5800000, 'sale del banco 58,000');
  const porSat = {};
  for (const l of r.lines) {
    const a = await db.get('SELECT sat_code FROM accounts WHERE id = ?', [l.account_id]);
    porSat[a.sat_code] = l;
  }
  assert.equal(porSat['201.01'].debit, 5800000, 'proveedores 58,000 al debe');
  assert.equal(porSat['102.01'].credit, 5800000, 'banco 58,000 al haber');
  assert.equal(porSat['118.01'].debit, 800000, '118.01 8,000');
  assert.equal(porSat['119.01'].credit, 800000, '119.01 8,000');
  assert.equal(suma(r.lines, 'debit'), suma(r.lines, 'credit'));
});

test('venta PPD y cobro parcial: 209.01 → 208.01', async () => {
  const v = factura({ id: 102, uuid: 'V-PPD-1', is_issued: 1 });
  const { lines } = await import('../src/domain/iva_flujo.js').then((m) => m.lineasFactura(db, empresa, v));
  const porSat = {};
  for (const l of lines) {
    const a = await db.get('SELECT sat_code FROM accounts WHERE id = ?', [l.account_id]);
    porSat[a.sat_code] = l;
  }
  assert.equal(porSat['105.01'].debit, 11600000, 'clientes 116,000');
  assert.equal(porSat['209.01'].credit, 1600000, 'IVA trasladado por cobrar 16,000');
  assert.equal(porSat['208.01'], undefined, '208.01 no se mueve todavía');

  const r = await cobrarFactura(db, { companyId: empresa, userId, cfdi: v, monto: 58000, fecha: '2026-03-16' });
  assert.equal(r.ivaAplicado, 800000);
  const sat2 = {};
  for (const l of r.lines) {
    const a = await db.get('SELECT sat_code FROM accounts WHERE id = ?', [l.account_id]);
    sat2[a.sat_code] = l;
  }
  assert.equal(sat2['209.01'].debit, 800000, '209.01 al debe 8,000');
  assert.equal(sat2['208.01'].credit, 800000, '208.01 al haber 8,000');
  assert.equal(sat2['102.01'].debit, 5800000, 'banco recibe 58,000');
  assert.equal(suma(r.lines, 'debit'), suma(r.lines, 'credit'));
});

test('PUE va directo a 118.01 y retenciones proporcionales al pago', async () => {
  const pue = factura({ id: 103, uuid: 'F-PUE-1', metodo_pago: 'PUE', subtotal: 1000000, iva_trasladado: 160000, total: 1160000 });
  const r = await provisionarFactura(db, { companyId: empresa, userId, cfdi: pue, fecha: '2026-03-20' });
  const det = await db.all('SELECT l.debit, l.credit, a.sat_code FROM poliza_lines l JOIN accounts a ON a.id = l.account_id WHERE l.poliza_id = ?', [r.polizaId]);
  const porSat = Object.fromEntries(det.map((l) => [l.sat_code, l]));
  assert.equal(porSat['118.01'].debit, 160000, 'PUE: IVA directo a acreditable');
  assert.equal(porSat['119.01'], undefined, 'PUE no usa el pendiente de pago');

  // Pago total con retención de IVA (1,600) e ISR (1,000) sobre 11,600.
  const rp = await pagarFactura(db, {
    companyId: empresa, userId, cfdi: pue, monto: 11600, fecha: '2026-03-21',
    retencionIva: 1600, retencionIsr: 1000, tipoRetencionIsr: 'servicios profesionales',
  });
  assert.equal(rp.banco, 900000, 'salen del banco 9,000: 11,600 − 1,600 − 1,000');
  const sat = {};
  for (const l of rp.lines) {
    const a = await db.get('SELECT sat_code FROM accounts WHERE id = ?', [l.account_id]);
    sat[a.sat_code] = l;
  }
  assert.equal(sat['216.10'].credit, 160000, 'IVA retenido por pagar va a 216.10, no a 216.02');
  assert.equal(sat['216.04'].credit, 100000, 'ISR retenido de servicios profesionales va a 216.04');
  assert.equal(sat['102.01'].credit, 900000, 'banco 9,000');
  assert.equal(suma(rp.lines, 'debit'), suma(rp.lines, 'credit'));
});

test('reporte de IVA del mes cuadra con la balanza', async () => {
  // Marzo: se provisionó PPD (no causó IVA), se pagó 58,000 (8,000 acreditables),
  // se cobró 58,000 (8,000 trasladados), y la PUE de 1,600 con retención de 1,600.
  // Las pólizas automáticas nacen en borrador: el contador las contabiliza.
  const borradores = await db.all("SELECT id FROM polizas WHERE company_id = ? AND status = 'borrador'", [empresa]);
  for (const b of borradores) await changeStatus(db, { companyId: empresa, userId, polizaId: b.id, status: 'contabilizada' });

  const rep = await reporteIvaMes(db, empresa, { year: 2026, month: 3 });
  assert.equal(rep.ivaTrasladado, 800000, 'trasladado cobrado: 8,000 de la venta PPD');
  assert.equal(rep.ivaAcreditable, 960000, 'acreditable: 8,000 del pago PPD + 1,600 de la PUE');
  assert.equal(rep.ivaRetenidoATerceros, 160000, 'IVA retenido a terceros: se entera aparte');
  assert.equal(rep.ivaRetenidoPorClientes, 0, 'no me retuvieron IVA');
  assert.equal(rep.aCargo, 0);
  assert.equal(rep.aFavor, 160000, '8,000 − 0 − 9,600 = 1,600 a favor; el retenido a terceros no reduce el periodo');

  // Cuadre contra la balanza del mismo mes: los movimientos del reporte son
  // exactamente los de las cuentas 118.01 y 208.01.
  const bal = await balanza(db, empresa, { from: '2026-03-01', to: '2026-03-31' });
  const fila = (sat) => bal.rows.find((r) => r.sat_code === sat);
  assert.equal(fila('118.01').debit, rep.cuadre.acreditablePagado.d, '118.01 debe de la balanza = reporte');
  assert.equal(fila('208.01').credit, rep.cuadre.trasladadoCobrado.c, '208.01 haber de la balanza = reporte');
  assert.equal(fila('216.10').credit, rep.cuadre.retenidoATerceros.c, '216.10 haber de la balanza = retenido a terceros');
  assert.ok(bal.balanced, 'la balanza cuadra');
});

test('retenciones que me hacen mis clientes: cuentas propias y restan del IVA del periodo', async () => {
  // Venta de servicios 15,000 + IVA 2,400; el cliente retiene 2/3 del IVA: 1,600.
  const v = factura({ id: 201, uuid: 'V-RET-1', is_issued: 1, metodo_pago: 'PUE', subtotal: 1500000, iva_trasladado: 240000, iva_retenido: 160000, total: 1580000, fecha: '2026-04-08T10:00:00' });
  await provisionarFactura(db, { companyId: empresa, userId, cfdi: v, fecha: '2026-04-08' });

  const mov = await db.all(
    `SELECT l.debit, l.credit, a.sat_code FROM poliza_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = ? AND l.created_at >= ? ORDER BY l.id`, [empresa, '2000-01-01'],
  );
  // La retención de mis clientes no va a 216.10 ni a 113.01: va a 113.08.
  const porSat = {};
  for (const m of mov) porSat[m.sat_code] = m;
  assert.equal(porSat['113.08'].debit, 160000, 'IVA retenido por clientes en 113.08 (otros impuestos a favor)');
  assert.equal(porSat['113.01'], undefined, 'no se usa el saldo a favor de declaraciones');

  const borradores = await db.all("SELECT id FROM polizas WHERE company_id = ? AND status = 'borrador'", [empresa]);
  for (const b of borradores) await changeStatus(db, { companyId: empresa, userId, polizaId: b.id, status: 'contabilizada' });

  const rep = await reporteIvaMes(db, empresa, { year: 2026, month: 4 });
  assert.equal(rep.ivaTrasladado, 240000, 'IVA trasladado cobrado 2,400');
  assert.equal(rep.ivaRetenidoPorClientes, 160000, 'me retuvieron 1,600');
  assert.equal(rep.aCargo, 80000, '2,400 − 1,600 − 0 = 800 a cargo');
  assert.equal(rep.aFavor, 0);
  assert.equal(rep.ivaRetenidoATerceros, 0, 'no retuve IVA a nadie en abril');
});

test('ISR retenido de tipo desconocido: 216.12 con aviso en el borrador', async () => {
  const c = factura({ id: 202, uuid: 'F-ISR-X', metodo_pago: 'PUE', subtotal: 1000000, iva_trasladado: 160000, isr_retenido: 100000, total: 1060000, fecha: '2026-05-06T10:00:00' });
  const r = await provisionarFactura(db, { companyId: empresa, userId, cfdi: c, fecha: '2026-05-06' });
  assert.ok(r.warnings.some((w) => /No se determinó/.test(w)), 'la provisión avisa que no se determinó el tipo');
  assert.ok(r.warnings.some((w) => /No se determinó/.test(w) && /216\.12/.test(w)), 'el aviso dice qué cuenta se usó');
  const det = await db.all(
    'SELECT l.credit, a.sat_code FROM poliza_lines l JOIN accounts a ON a.id = l.account_id WHERE l.poliza_id = ?', [r.polizaId],
  );
  const isr = det.find((l) => l.credit === 100000);
  assert.equal(isr.sat_code, '216.12', 'sin tipo determinado se usa 216.12 (otras) y queda a la vista');

  // Con el tipo declarado sí va a la cuenta que toca.
  const c2 = { ...c, id: 203, uuid: 'F-ISR-ARR', tipo_retencion_isr: 'arrendamiento' };
  const r2 = await provisionarFactura(db, { companyId: empresa, userId, cfdi: c2, fecha: '2026-05-07' });
  assert.ok(!r2.warnings.some((w) => /No se determinó/.test(w)), 'con tipo declarado ya no avisa del ISR');
  const det2 = await db.all(
    'SELECT l.credit, a.sat_code FROM poliza_lines l JOIN accounts a ON a.id = l.account_id WHERE l.poliza_id = ?', [r2.polizaId],
  );
  assert.equal(det2.find((l) => l.credit === 100000).sat_code, '216.03', 'arrendamiento va a 216.03');
});

test('cada cuenta del esquema existe en el Anexo 24 oficial con el nombre esperado', async () => {
  const fs = await import('node:fs');
  const csv = fs.readFileSync(new URL('../src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv', import.meta.url), 'utf8');
  const oficial = new Map();
  for (const fila of csv.split(/\r?\n/).slice(1)) {
    const [codigo, descripcion] = fila.split(',');
    if (codigo) oficial.set(codigo.trim(), String(descripcion || '').trim());
  }
  for (const codigo of Object.values(CUENTAS_IVA)) {
    assert.ok(oficial.has(codigo), `${codigo} debe existir en el catálogo de agrupadores del SAT`);
  }
  for (const [codigo, nombre] of Object.entries(NOMBRES_IVA)) {
    assert.equal(oficial.get(codigo), nombre, `El nombre oficial de ${codigo} cambió`);
  }
  // Los tres que se corrigieron, con su nombre tal cual.
  assert.equal(oficial.get('216.10'), 'Impuestos retenidos de IVA');
  assert.equal(oficial.get('216.02'), 'Impuestos retenidos de ISR por asimilados a salarios');
  assert.equal(oficial.get('216.01'), 'Impuestos retenidos de ISR por sueldos y salarios');
  assert.equal(oficial.get('113.01'), 'IVA a favor');
  assert.ok(!Object.values(CUENTAS_IVA).includes('216.02'), '216.02 no se usa para IVA retenido');

  // Guarda general: todo código de agrupador que aparezca en cualquier módulo
  // debe existir en el Anexo 24 y, si está en CUENTAS_IVA, tener nombre aquí.
  const fs2 = await import('node:fs');
  const dir = new URL('../src/domain/', import.meta.url);
  const archivos = fs2.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const usados = new Set();
  for (const f of archivos) {
    const txt = fs2.readFileSync(new URL(f, dir), 'utf8');
    for (const m of txt.matchAll(/'\d{3}\.\d{2}'/g)) usados.add(m[0].slice(1, -1));
  }
  // Grupos de resumen propios del catálogo (no son agrupadores del SAT): el
  // Anexo 24 sólo trae 100.01/100.02/200.01/200.02.
  const resumen = new Set(['300.01', '400.01', '500.01', '600.01', '700.01', '800.01']);
  for (const codigo of usados) {
    if (resumen.has(codigo)) continue;
    assert.ok(oficial.has(codigo), `El código ${codigo} que usa un módulo no existe en el Anexo 24`);
  }
  for (const codigo of new Set(Object.values(CUENTAS_IVA))) {
    assert.ok(NOMBRES_IVA[codigo], `El código ${codigo} no tiene nombre en NOMBRES_IVA: la prueba falla`);
  }
  assert.ok(usados.size >= 10, `se revisaron ${usados.size} códigos de todos los módulos`);
});

// Sin esto el proceso queda vivo: en PostgreSQL el pool mantiene la conexión
// abierta y la corrida no termina por sí sola.
test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
