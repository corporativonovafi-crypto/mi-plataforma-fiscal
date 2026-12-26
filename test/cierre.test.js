/**
 * Cierre del ejercicio: utilidad, pérdida, apertura, bloqueo y reapertura.
 * Ejecutar: node --test test/cierre.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { ensureOfficialSatCatalog } from '../src/domain/catalogo.js';
import { crearCatalogoSat } from '../src/domain/sat_catalogo.js';
import { createPoliza, changeStatus } from '../src/domain/polizas.js';
import { cerrarEjercicio, reabrirEjercicio, validarCierre, vistaPreviaCierre, estadoCierre } from '../src/domain/cierre.js';
import { balanza, balanceGeneral, estadoResultados } from '../src/domain/reportes.js';
import { nowISO } from '../src/core/util.js';

const T = await createTestDb('cierre');
const db = await openDb(T.url);
await migrate(db);
const S = await seedDemo(db, { email: 'cie@ficticio.mx', password: 'Cie.Ficticio.2026' });
await ensureOfficialSatCatalog(db);

async function empresaConCatalogo(nombre) {
  const cid = await insert(db, 'companies', {
    legal_name: nombre, rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
    account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
    created_at: nowISO(), updated_at: nowISO(),
  });
  await crearCatalogoSat(db, { companyId: cid, userId: S.userId, mask: '3-2-4' });
  for (let m = 1; m <= 12; m += 1) {
    await insert(db, 'periods', {
      company_id: cid, year: 2026, month: m, status: 'abierto',
      opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
    });
  }
  return cid;
}

const cuenta = (cid, code) => db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [cid, code]);

async function polizaContabilizada(cid, { date, concept, lines }) {
  const p = await createPoliza(db, { companyId: cid, userId: S.userId, type: 'D', date, concept, lines });
  const id = p.polizaId ?? p.id;
  for (const status of ['autorizada', 'contabilizada']) {
    await changeStatus(db, { companyId: cid, userId: S.userId, polizaId: id, status });
  }
  return id;
}

async function saldoDe(cid, code, desde = '2026-01-01', hasta = '2026-12-31') {
  const row = await db.get(
    `SELECT COALESCE(SUM(pl.debit),0) - COALESCE(SUM(pl.credit),0) AS s
       FROM poliza_lines pl JOIN polizas p ON p.id = pl.poliza_id JOIN accounts a ON a.id = pl.account_id
      WHERE pl.company_id = ? AND a.code = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?`,
    [cid, code, desde, hasta],
  );
  return Number(row.s);
}

test('ejercicio con utilidad: cierra a 305.01 y abre el año siguiente', async () => {
  const cid = await empresaConCatalogo('CIERRE UTILIDAD SA DE CV');
  const banco = await cuenta(cid, '10201');
  const capital = await cuenta(cid, '30101');
  const ingreso = await cuenta(cid, '40101');
  const gasto = await cuenta(cid, '60101');

  await polizaContabilizada(cid, { date: '2026-01-02', concept: 'APERTURA', lines: [
    { account_id: banco.id, debit: 10000000, credit: 0 },
    { account_id: capital.id, debit: 0, credit: 10000000 },
  ] });
  await polizaContabilizada(cid, { date: '2026-06-15', concept: 'VENTA FICTICIA', lines: [
    { account_id: banco.id, debit: 5000000, credit: 0 },
    { account_id: ingreso.id, debit: 0, credit: 5000000 },
  ] });
  await polizaContabilizada(cid, { date: '2026-07-15', concept: 'GASTO FICTICIO', lines: [
    { account_id: gasto.id, debit: 2000000, credit: 0 },
    { account_id: banco.id, debit: 0, credit: 2000000 },
  ] });

  const validacion = await validarCierre(db, { companyId: cid, year: 2026 });
  assert.equal(validacion.ok, true, JSON.stringify(validacion.problemas));

  const previa = await vistaPreviaCierre(db, { companyId: cid, year: 2026 });
  assert.equal(previa.resultado, 3000000, 'utilidad de 30,000.00');
  assert.equal(previa.tipo, 'utilidad');

  const r = await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026, ip: '127.0.0.1' });
  assert.ok(r.cierre);
  assert.ok(r.apertura);

  assert.equal(await saldoDe(cid, '40101'), 0, 'ingresos quedan en cero');
  assert.equal(await saldoDe(cid, '60101'), 0, 'gastos quedan en cero');
  assert.equal(await saldoDe(cid, '30501'), -3000000, 'utilidad del ejercicio acreedora');


  // A: la póliza de cierre vive en el periodo 13, no en diciembre.
  const periodoCierre = await db.get('SELECT month FROM periods WHERE id = (SELECT period_id FROM polizas WHERE concept LIKE \'PÓLIZA DE CIERRE 2026%\')');
  assert.equal(Number(periodoCierre.month), 13, 'el cierre se asigna al periodo 13');
  const er = await estadoResultados(db, cid, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(er.result.utilidadNeta, 3000000, 'el estado de resultados anual sigue mostrando 30,000 después de cerrar');
  const erConAjustes = await estadoResultados(db, cid, { from: '2026-01-01', to: '2026-12-31', incluirAjustes: true });
  assert.equal(erConAjustes.result.utilidadNeta, 0, 'con ajustes de cierre el resultado queda en cero');

  // B: enero 2027 cuenta por cuenta contra el balance al 31/12 (saldo final).
  const eneroFull = await balanza(db, cid, { from: '2027-01-01', to: '2027-01-31' });
  const bg2026 = await balanceGeneral(db, cid, { to: '2026-12-31' });
  const activo = eneroFull.rows.filter((r2) => r2.code.startsWith('1')).reduce((a, r2) => a + Number(r2.final), 0);
  assert.equal(activo, bg2026.activo.total, `sin póliza de saldos iniciales los saldos no se duplican: ${JSON.stringify(eneroFull.rows.map((r2) => [r2.code, r2.initial, r2.final]))}`);

  const estado = await estadoCierre(db, { companyId: cid, year: 2026 });
  assert.equal(estado.cerrado, true);
  assert.equal(estado.polizaApertura.status, 'contabilizada');
  const periodos = await db.all('SELECT status FROM periods WHERE company_id = ? AND year = 2026', [cid]);
  assert.ok(periodos.every((p2) => p2.status === 'bloqueado'), 'todos los periodos quedan bloqueados');
  assert.equal(periodos.length, 13, 'existe el periodo 13 de ajustes');

  // Volver a cerrar no duplica: se rechaza.
  await assert.rejects(
    () => cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 }),
    /ya tiene póliza de cierre/,
  );
});

test('ejercicio con pérdida: cierra a 305.02 y traspasa a 304.02', async () => {
  const cid = await empresaConCatalogo('CIERRE PERDIDA SA DE CV');
  const banco = await cuenta(cid, '10201');
  const capital = await cuenta(cid, '30101');
  const gasto = await cuenta(cid, '60101');
  const ingreso = await cuenta(cid, '40101');

  await polizaContabilizada(cid, { date: '2026-01-02', concept: 'APERTURA', lines: [
    { account_id: banco.id, debit: 10000000, credit: 0 },
    { account_id: capital.id, debit: 0, credit: 10000000 },
  ] });
  await polizaContabilizada(cid, { date: '2026-03-01', concept: 'GASTO GRANDE', lines: [
    { account_id: gasto.id, debit: 4000000, credit: 0 },
    { account_id: banco.id, debit: 0, credit: 4000000 },
  ] });
  await polizaContabilizada(cid, { date: '2026-04-01', concept: 'INGRESO PEQUEÑO', lines: [
    { account_id: banco.id, debit: 1000000, credit: 0 },
    { account_id: ingreso.id, debit: 0, credit: 1000000 },
  ] });

  const previa = await vistaPreviaCierre(db, { companyId: cid, year: 2026 });
  assert.equal(previa.tipo, 'pérdida');
  assert.equal(previa.resultado, -3000000);

  await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 });
  assert.equal(await saldoDe(cid, '30502'), 3000000, 'pérdida del ejercicio deudora');
  assert.equal(await saldoDe(cid, '30501'), 0);
  assert.equal(await saldoDe(cid, '40101'), 0);

  const apertura = await db.get(
    "SELECT * FROM polizas WHERE company_id = ? AND concept LIKE '%APERTURA 2027%'",
    [cid],
  );
  assert.ok(apertura);
  const lineas = await db.all('SELECT * FROM poliza_lines WHERE poliza_id = ?', [apertura.id]);
  assert.equal(lineas.length, 2, 'sólo el traspaso del resultado: los saldos de balance se arrastran solos');
});

test('con pólizas en borrador no se cierra', async () => {
  const cid = await empresaConCatalogo('CIERRE CON BORRADOR SA DE CV');
  const banco = await cuenta(cid, '10201');
  const capital = await cuenta(cid, '30101');
  await createPoliza(db, { companyId: cid, userId: S.userId, type: 'D', date: '2026-02-01', concept: 'BORRADOR', lines: [
    { account_id: banco.id, debit: 1000, credit: 0 },
    { account_id: capital.id, debit: 0, credit: 1000 },
  ] });
  const v = await validarCierre(db, { companyId: cid, year: 2026 });
  assert.equal(v.ok, false);
  assert.match(v.problemas.join(' '), /borrador/);
  await assert.rejects(
    () => cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 }),
    /No se puede cerrar/,
  );
});

test('reabrir exige motivo y regenerar el cierre no duplica pólizas', async () => {
  const cid = await empresaConCatalogo('CIERRE REAPERTURA SA DE CV');
  const banco = await cuenta(cid, '10201');
  const capital = await cuenta(cid, '30101');
  const ingreso = await cuenta(cid, '40101');
  await polizaContabilizada(cid, { date: '2026-01-02', concept: 'APERTURA', lines: [
    { account_id: banco.id, debit: 1000000, credit: 0 },
    { account_id: capital.id, debit: 0, credit: 1000000 },
  ] });
  await polizaContabilizada(cid, { date: '2026-05-02', concept: 'INGRESO', lines: [
    { account_id: banco.id, debit: 500000, credit: 0 },
    { account_id: ingreso.id, debit: 0, credit: 500000 },
  ] });
  await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 });

  await assert.rejects(
    () => reabrirEjercicio(db, { companyId: cid, userId: S.userId, year: 2026, motivo: 'corto' }),
    /motivo de al menos 10/,
  );

  // C: la reapertura desbloquea y revierte ella misma, sin SQL directo.
  const r = await reabrirEjercicio(db, { companyId: cid, userId: S.userId, year: 2026, motivo: 'error en el gasto de julio' });
  assert.equal(r.reabierto, true);
  assert.equal(r.reversiones.length, 2, 'revierte cierre y traspaso');
  const periodos = await db.all('SELECT status FROM periods WHERE company_id = ? AND year = 2026', [cid]);
  assert.ok(periodos.every((x) => x.status === 'abierto'), 'los periodos quedan abiertos');
  const revertidas = await db.all('SELECT id FROM polizas WHERE company_id = ? AND reversed_by IS NOT NULL', [cid]);
  assert.equal(revertidas.length, 2, 'las pólizas de cierre quedan revertidas con su contra-póliza');
  const canceladas = await db.all("SELECT id FROM polizas WHERE company_id = ? AND status = 'cancelada'", [cid]);
  assert.equal(canceladas.length, 0, 'nada se cancela: la contra-póliza compensa');

  await cerrarEjercicio(db, { companyId: cid, userId: S.userId, year: 2026 });
  const n = await db.get("SELECT COUNT(*) AS n FROM polizas WHERE company_id = ? AND concept = 'PÓLIZA DE CIERRE 2026 — CIERRE DE EJERCICIO' AND status <> 'cancelada' AND reversed_by IS NULL", [cid]);
  assert.equal(Number(n.n), 1, 'el cierre regenerado es uno solo');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
  console.log(engineLabel());
});
