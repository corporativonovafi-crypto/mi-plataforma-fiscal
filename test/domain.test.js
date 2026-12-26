/**
 * Pruebas de aceptación del dominio contable.
 * Cada prueba corresponde a un punto verificable del documento de requisitos.
 *
 *   node --test test/domain.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { authenticate, createSession, resolveSession, requireCompanyAccess, can, createUser } from '../src/core/security.js';
import * as catalogo from '../src/domain/catalogo.js';
import * as cfdi from '../src/domain/cfdi.js';
import * as bancos from '../src/domain/bancos.js';
import * as contab from '../src/domain/contabilizador.js';
import * as polizas from '../src/domain/polizas.js';
import * as provisiones from '../src/domain/provisiones.js';
import * as reportes from '../src/domain/reportes.js';
import * as procesos from '../src/domain/procesos.js';
import * as ce from '../src/domain/sat/ce.js';
import * as diot from '../src/domain/sat/diot.js';
import * as contpaqi from '../src/export/contpaqi.js';
import { backupCompany, restoreCompany } from '../src/core/storage.js';
import { toCents, money, toISODate } from '../src/core/util.js';

const FIX = path.join(process.cwd(), 'fixtures');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-test-'));
process.env.DATA_DIR = path.join(TMP, 'files');

let db;
let T;
let S; // contexto: companyId, userId, bankAccountId...
let company;

test('preparación: migración y empresa ficticia', async () => {
  assert.ok(['sqlite', 'postgres'].includes(engineLabel()));
  if (engineLabel() === 'postgres') console.log('  motor de pruebas: PostgreSQL');
  T = await createTestDb('domain');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: 'prueba@plataforma.mx', password: 'ClaveDePrueba.2026' });
  company = await db.get('SELECT * FROM companies WHERE id = ?', [S.companyId]);
  assert.equal(company.rfc, 'DEMO010101AB1');
  assert.equal(company.is_demo, 1);
  const accounts = await db.all('SELECT COUNT(*) n FROM accounts');
  assert.ok(Number(accounts[0].n) >= 25, 'catálogo creado');
  const periods = await db.all('SELECT COUNT(*) n FROM periods');
  assert.equal(Number(periods[0].n), 12, 'doce periodos abiertos');
});

test('autenticación: contraseña correcta, incorrecta y bloqueo', async () => {
  const user = await authenticate(db, 'prueba@plataforma.mx', 'ClaveDePrueba.2026');
  assert.equal(user.email, 'prueba@plataforma.mx');
  await assert.rejects(() => authenticate(db, 'prueba@plataforma.mx', 'incorrecta'), /Credenciales incorrectas/);
  const s = await createSession(db, user, { ip: '127.0.0.1' });
  const resolved = await resolveSession(db, s.token);
  assert.equal(resolved.user.id, user.id);
  assert.equal(await resolveSession(db, 'token-inventado'), null);
});

test('permisos: matriz por rol', () => {
  assert.equal(can('admin', 'administrar'), true);
  assert.equal(can('auxiliar', 'autorizar'), false);
  assert.equal(can('revisor', 'autorizar'), true);
  assert.equal(can('consulta', 'crear'), false);
});

test('aislamiento por empresa: usuario sin acceso recibe 403', async () => {
  const otherCompany = await insert(db, 'companies', {
    legal_name: 'OTRA EMPRESA FICTICIA SA DE CV',
    rfc: 'OTRA010101ZZ9',
    tax_regime: '601',
    currency: 'MXN',
    fiscal_year: 2026,
    is_demo: 1,
    is_active: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const user = await db.get('SELECT * FROM users WHERE email = ?', ['prueba@plataforma.mx']);
  await assert.rejects(() => requireCompanyAccess(db, user, otherCompany, 'consultar'), /Sin acceso/);
  // Un auxiliar sí pertenece a la empresa pero no puede autorizar.
  const auxId = await createUser(db, { email: 'auxiliar@plataforma.mx', name: 'Auxiliar', password: 'Auxiliar.Clave.2026' });
  await insert(db, 'company_users', { company_id: S.companyId, user_id: auxId, role: 'auxiliar', created_at: new Date().toISOString() });
  const aux = await db.get('SELECT * FROM users WHERE id = ?', [auxId]);
  assert.equal(await requireCompanyAccess(db, aux, S.companyId, 'editar'), 'auxiliar');
  await assert.rejects(() => requireCompanyAccess(db, aux, S.companyId, 'autorizar'), /no tiene permiso/);
});

test('catálogo: alta, duplicado, jerarquía y código agrupador inválido', async () => {
  const id = await catalogo.createAccount(db, { companyId: S.companyId, userId: S.userId, code: '1108', name: 'CAJA CHICA', nature: 'D', type: 'activo', satCode: '100' });
  assert.ok(id);
  await assert.rejects(
    () => catalogo.createAccount(db, { companyId: S.companyId, userId: S.userId, code: '1108', name: 'OTRA', nature: 'D', type: 'activo' }),
    /ya existe/,
  );
  await assert.rejects(
    () => catalogo.createAccount(db, { companyId: S.companyId, userId: S.userId, code: '1109', name: 'X', nature: 'D', type: 'activo', satCode: '99999' }),
    /código agrupador/,
  );
  const tree = await catalogo.listAccounts(db, S.companyId);
  const parent = tree.find((a) => a.code === '1100');
  assert.equal(parent.is_postable, 0, 'la agrupadora no acepta movimientos');
  const child = tree.find((a) => a.code === '1101');
  assert.equal(child.parent_code, '1100', 'jerarquía conservada');
});

test('catálogo: importación desde CSV con jerarquía y duplicados', async () => {
  const csv = 'codigo,descripcion,cuenta_superior,naturaleza,tipo,codigo_agrupador\n1200,ACTIVO NO CIRCULANTE,,D,activo,100\n1201,MOBILIARIO Y EQUIPO,1200,D,activo,100\n1202,EQUIPO DE TRANSPORTE,1200,D,activo,100\n1101,BANCOS DUPLICADO,,D,activo,100\n';
  const r = await catalogo.importAccounts(db, { companyId: S.companyId, userId: S.userId, rows: csv });
  assert.equal(r.created, 3);
  assert.ok(r.errors.some((e) => e.includes('1101')), 'reporta el código existente');
});

test('CFDI: parseo de XML con retenciones', async () => {
  const xml = fs.readFileSync(path.join(FIX, 'cfdi_recibido_prov002_retenciones.xml'), 'utf8');
  const p = cfdi.parseCfdiXml(xml);
  assert.equal(p.uuid, '00000000-0000-4000-8000-000000000002');
  assert.equal(p.subtotal, 500000);
  assert.equal(p.iva_trasladado, 80000);
  assert.equal(p.isr_retenido, 50000);
  assert.equal(p.iva_retenido, 53333);
  assert.equal(p.total, 476667);
  assert.equal(p.items.length, 1);
});

test('CFDI: importación de ZIP, complemento de pago y nómina', async () => {
  const zip = fs.readFileSync(path.join(FIX, 'paquete_cfdi.zip'));
  const res = await cfdi.ingestZip(db, { companyId: S.companyId, company, userId: S.userId, buffer: zip });
  assert.equal(res.nuevos, 5);
  assert.equal(res.duplicados, 0);
  assert.equal(res.errores, 0);

  const pago = await db.get(`SELECT * FROM cfdi WHERE company_id = ? AND type = 'P'`, [S.companyId]);
  assert.ok(pago, 'complemento registrado');
  const factura = await db.get(`SELECT * FROM cfdi WHERE company_id = ? AND uuid = ?`, [S.companyId, '00000000-0000-4000-8000-000000000003']);
  assert.equal(factura.paid_amount, 2320000, 'el complemento actualiza el saldo pagado');
  assert.equal(factura.payment_status, 'pagada');

  const nomina = await db.get(`SELECT * FROM cfdi WHERE company_id = ? AND type = 'N'`, [S.companyId]);
  const nom = JSON.parse(nomina.nomina);
  assert.equal(nom.totalPercepciones, 800000);
  assert.equal(nom.deducciones.length, 2);
});

test('CFDI: UUID duplicado no crea segundo registro', async () => {
  const xml = fs.readFileSync(path.join(FIX, 'cfdi_recibido_prov001.xml'));
  const before = await db.get('SELECT COUNT(*) n FROM cfdi');
  const r = await cfdi.ingestXml(db, { companyId: S.companyId, company, userId: S.userId, buffer: xml, filename: 'repetido.xml' });
  assert.equal(r.status, 'duplicado');
  const after = await db.get('SELECT COUNT(*) n FROM cfdi');
  assert.equal(Number(after.n), Number(before.n), 'no se duplicó');
});

test('CFDI: otra empresa puede tener el mismo UUID sin colisión', async () => {
  const otherId = (await db.all('SELECT id FROM companies WHERE rfc = ?', ['OTRA010101ZZ9']))[0].id;
  const other = await db.get('SELECT * FROM companies WHERE id = ?', [otherId]);
  const xml = fs.readFileSync(path.join(FIX, 'cfdi_recibido_prov001.xml'));
  // La regla nueva es que sólo se carga lo del RFC de la empresa, así que la
  // segunda empresa usa el mismo RFC; lo que se prueba es el aislamiento por UUID.
  const mismaRfc = { ...other, rfc: 'DEMO010101AB1' };
  const r = await cfdi.ingestXml(db, { companyId: otherId, company: mismaRfc, userId: S.userId, buffer: xml, filename: 'ajena.xml' });
  assert.equal(r.status, 'nuevo', 'el aislamiento permite el mismo UUID en otra empresa');
  const rechazo = await cfdi.ingestXml(db, { companyId: otherId, company: other, userId: S.userId, buffer: xml, filename: 'ajena2.xml' });
  assert.equal(rechazo.status, 'error', 'con otro RFC el CFDI se rechaza');
});

test('bancos: importación, saldos y detección de archivo repetido', async () => {
  const buf = fs.readFileSync(path.join(FIX, 'estado_cuenta_banco_demo_nov2026.csv'));
  const r = await bancos.importStatement(db, { companyId: S.companyId, bankAccountId: S.bankAccountId, userId: S.userId, buffer: buf, filename: 'nov.csv', year: 2026, month: 11 });
  assert.equal(r.inserted, 4);
  assert.equal(r.opening, 0);
  assert.equal(r.closing, 645000);
  const again = await bancos.importStatement(db, { companyId: S.companyId, bankAccountId: S.bankAccountId, userId: S.userId, buffer: buf, filename: 'nov.csv', year: 2026, month: 11 });
  assert.equal(again.duplicatedFile, true);
  assert.equal(again.inserted, 0);
});

test('bancos: el mapeo con índice 0 se acepta (regresión)', () => {
  const p = bancos.previewStatement(fs.readFileSync(path.join(FIX, 'estado_cuenta_banco_demo_nov2026.csv')), 'x.csv');
  assert.equal(p.mapping.date, 0);
  const m = bancos.mapTransactions(p.rows, { mapping: p.mapping, headerRow: p.headerRow });
  assert.equal(m.transactions.length, 4);
  assert.equal(m.transactions[0].amount, -1160000);
});

test('motor de coincidencias: explica y no decide sólo por importe', async () => {
  const txPago = await db.get(`SELECT * FROM bank_transactions WHERE company_id = ? AND amount = -1160000`, [S.companyId]);
  const sug = await contab.suggestMatches(db, S.companyId, txPago.id);
  assert.equal(sug.direction, 'pago');
  const best = sug.candidates[0];
  assert.ok(best, 'hay candidato');
  assert.equal(best.level, 'A');
  assert.ok(best.reasons.length >= 2, 'explica en qué se basa');
  assert.ok(best.reasons.some((r) => /importe coincide/i.test(r)));

  // Escenario ambiguo: mismo importe, sin nombre ni RFC ni fecha cercana.
  await insert(db, 'bank_transactions', {
    company_id: S.companyId,
    bank_account_id: S.bankAccountId,
    date: '2026-11-20',
    description: 'PAGO',
    deposit: 0,
    withdrawal: 500000,
    amount: -500000,
    dedupe_hash: 'ambiguo-1',
    status: 'sin_contabilizar',
    matched_amount: 0,
    is_internal_transfer: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  await insert(db, 'cfdi', {
    company_id: S.companyId,
    uuid: '00000000-0000-4000-8000-00000000AA01',
    version: '4.0',
    type: 'I',
    rfc_emisor: 'PROVXX010101XX1',
    nombre_emisor: 'PROVEEDOR SIN RELACION',
    rfc_receptor: company.rfc,
    nombre_receptor: company.legal_name,
    fecha: '2026-11-19',
    subtotal: 431034,
    total: 500000,
    iva_trasladado: 68966,
    moneda: 'MXN',
    fx_rate_e4: 10000,
    estado_sat: 'vigente',
    estado_contable: 'sin_contabilizar',
    payment_status: 'pendiente',
    is_issued: 0,
    source: 'manual',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const txAmb = await db.get('SELECT * FROM bank_transactions WHERE dedupe_hash = ?', ['ambiguo-1']);
  const amb = await contab.suggestMatches(db, S.companyId, txAmb.id);
  const cand = amb.candidates[0];
  assert.ok(cand, 'hay candidato por importe');
  assert.notEqual(cand.level, 'A', 'no se asciende a nivel A sólo por importe');
  assert.ok(cand.reasons.some((r) => /Sólo coincide el importe/i.test(r)));
});

test('pólizas: partida doble obligatoria y descuadre rechazado', () => {
  const bad = polizas.validateLines([
    { account_id: 1, debit: 100, credit: 0 },
    { account_id: 2, debit: 0, credit: 90 },
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /descuadrada/i.test(e)));

  const one = polizas.validateLines([{ account_id: 1, debit: 100, credit: 0 }]);
  assert.equal(one.ok, false);

  const okLines = polizas.validateLines([
    { account_id: 1, debit: 100, credit: 0 },
    { account_id: 2, debit: 0, credit: 100 },
  ]);
  assert.equal(okLines.ok, true);
  assert.equal(okLines.totalDebit, 100);
});

test('pólizas: creación, duplicado, estado y bloqueo de periodo cerrado', async () => {
  const accs = await catalogo.listAccounts(db, S.companyId);
  const a1 = accs.find((a) => a.code === '1101');
  const a2 = accs.find((a) => a.code === '3101');
  const created = await polizas.createPoliza(db, {
    companyId: S.companyId,
    userId: S.userId,
    type: 'D',
    date: '2026-11-30',
    concept: 'Aporte de capital de prueba',
    lines: [
      { account_id: a1.id, debit: 100000, credit: 0 },
      { account_id: a2.id, debit: 0, credit: 100000 },
    ],
  });
  assert.ok(created.polizaId);
  await assert.rejects(
    () =>
      polizas.createPoliza(db, {
        companyId: S.companyId,
        userId: S.userId,
        type: 'D',
        date: '2026-11-30',
        concept: 'Aporte de capital de prueba',
        lines: [
          { account_id: a1.id, debit: 100000, credit: 0 },
          { account_id: a2.id, debit: 0, credit: 100000 },
        ],
      }),
    /Ya existe la póliza/,
  );
  await polizas.changeStatus(db, { companyId: S.companyId, userId: S.userId, polizaId: created.polizaId, status: 'autorizada' });
  await polizas.changeStatus(db, { companyId: S.companyId, userId: S.userId, polizaId: created.polizaId, status: 'contabilizada' });
  const posted = await db.get('SELECT * FROM polizas WHERE id = ?', [created.polizaId]);
  assert.equal(posted.status, 'contabilizada');

  const period = await db.get('SELECT * FROM periods WHERE company_id = ? AND year = 2026 AND month = 12', [S.companyId]);
  await db.run('UPDATE periods SET status = ? WHERE id = ?', ['cerrado', period.id]);
  await assert.rejects(
    () =>
      polizas.createPoliza(db, {
        companyId: S.companyId,
        userId: S.userId,
        type: 'D',
        date: '2026-12-15',
        concept: 'Intento en periodo cerrado',
        lines: [
          { account_id: a1.id, debit: 100, credit: 0 },
          { account_id: a2.id, debit: 0, credit: 100 },
        ],
      }),
    /está cerrado/,
  );
  await db.run('UPDATE periods SET status = ? WHERE id = ?', ['abierto', period.id]);
});

test('pólizas: reversión genera contra-póliza y cancela la original', async () => {
  const accs = await catalogo.listAccounts(db, S.companyId);
  const a1 = accs.find((a) => a.code === '1101');
  const a2 = accs.find((a) => a.code === '3101');
  const p = await polizas.createPoliza(db, {
    companyId: S.companyId,
    userId: S.userId,
    type: 'D',
    date: '2026-11-29',
    concept: 'Póliza para revertir',
    lines: [
      { account_id: a1.id, debit: 5000, credit: 0 },
      { account_id: a2.id, debit: 0, credit: 5000 },
    ],
  });
  await polizas.changeStatus(db, { companyId: S.companyId, userId: S.userId, polizaId: p.polizaId, status: 'autorizada' });
  await polizas.changeStatus(db, { companyId: S.companyId, userId: S.userId, polizaId: p.polizaId, status: 'contabilizada' });
  const rev = await polizas.reversePoliza(db, { companyId: S.companyId, userId: S.userId, polizaId: p.polizaId, reason: 'Prueba de reversión' });
  const original = await db.get('SELECT * FROM polizas WHERE id = ?', [p.polizaId]);
  assert.equal(original.status, 'contabilizada', 'la original sigue contabilizada');
  assert.equal(Number(original.reversed_by), Number(rev.polizaId));
  assert.ok(original.reversed_at);
  const contra = await db.get('SELECT * FROM polizas WHERE id = ?', [rev.polizaId]);
  assert.equal(contra.status, 'contabilizada');
});

test('provisiones: ingresos, egresos, nómina y no duplicación', async () => {
  const preview = await provisiones.previewProvisions(db, S.companyId, { year: 2026, month: 11 });
  const kinds = preview.map((p) => p.kind);
  assert.ok(kinds.includes('egreso'));
  assert.ok(kinds.includes('ingreso'));
  assert.ok(kinds.includes('nomina'));
  const r = await provisiones.applyProvisions(db, { companyId: S.companyId, userId: S.userId, year: 2026, month: 11 });
  assert.equal(r.creadas, preview.filter((p) => !p.provisionId).length);
  const again = await provisiones.applyProvisions(db, { companyId: S.companyId, userId: S.userId, year: 2026, month: 11 });
  assert.equal(again.creadas, 0, 'no duplica provisiones');

  // La provisión de nómina cuadra y separa el pasivo del pago.
  const nominaProv = await db.get(`SELECT * FROM provisions WHERE company_id = ? AND kind = 'nomina'`, [S.companyId]);
  const detail = await polizas.polizaDetail(db, S.companyId, nominaProv.poliza_id);
  assert.equal(detail.total_debit, detail.total_credit);
  const lines = detail.lines.map((l) => l.account_code);
  assert.ok(lines.includes('6103'), 'sueldos al debe');
  assert.ok(lines.includes('2105'), 'sueldos por pagar al haber');
});

test('reportes: balanza cuadrada, estado de resultados y ecuación contable', async () => {
  const bal = await reportes.balanza(db, S.companyId, { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(bal.balanced, true);
  assert.equal(bal.totals.debit, bal.totals.credit);
  const er = await reportes.estadoResultados(db, S.companyId, { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(er.subtotals.utilidadBruta, er.subtotals.ingresosNetos - er.subtotals.costoTotal);
  const bg = await reportes.balanceGeneral(db, S.companyId, { to: '2026-11-30', from: '2026-11-01' });
  assert.equal(bg.ecuacion.cumple, true, 'Activo = Pasivo + Capital');
});

test('proceso mensual completo: asocia, contabiliza y deja pendientes explicados', async () => {
  const buf2 = fs.readFileSync(path.join(FIX, 'estado_cuenta_banco_demo2_nov2026.csv'));
  await bancos.importStatement(db, { companyId: S.companyId, bankAccountId: S.bankAccount2Id, userId: S.userId, buffer: buf2, filename: 'nov2.csv', year: 2026, month: 11 });
  const r = await procesos.procesarMes(db, { companyId: S.companyId, company, userId: S.userId, year: 2026, month: 11 });
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 28);
  assert.equal(r.resumen.balanza.cuadra, true);
  assert.ok(r.resumen.provisiones >= 0);
  const sinPoliza = await db.get(
    'SELECT COUNT(*) n FROM bank_transactions WHERE company_id = ? AND poliza_id IS NULL AND is_internal_transfer = 0',
    [S.companyId],
  );
  assert.equal(Number(sinPoliza.n), r.resumen.pendientes, 'el resumen coincide con la base');
});

test('contabilidad electrónica: catálogo, balanza y pólizas con validación', async () => {
  const cat = await ce.buildCatalogoXml(db, company, { year: 2026, month: 11 });
  assert.match(cat.xml, /<catalogocuentas:Catalogo/);
  assert.match(cat.xml, /Version="1.3"/);
  // El agrupador emitido es la subcuenta del Anexo 24 que corresponde.
  assert.match(cat.xml, /<catalogocuentas:Cta CodAgrup="102.01" NumCta="1101"/);
  assert.match(cat.xml, /<catalogocuentas:Cta NumCta="1100"/);
  assert.equal(cat.validation.xsdValidated, false);

  const bal = await ce.buildBalanzaXml(db, company, { year: 2026, month: 11 });
  assert.match(bal.xml, /<BCE:Balanza/);
  assert.equal(bal.validation.ok, true);

  const pol = await ce.buildPolizasXml(db, company, { year: 2026, month: 11 });
  assert.match(pol.xml, /<PLZ:Polizas/);
  assert.match(pol.xml, /<PLZ:Transaccion Cuenta="/);
  assert.equal(pol.validation.ok, true);

  const stored = await ce.generate(db, company, { kind: 'balanza', year: 2026, month: 11, userId: S.userId });
  assert.ok(stored.fileId);
  const rec = await db.get('SELECT * FROM electronic_accounting WHERE company_id = ? AND kind = ?', [S.companyId, 'balanza']);
  assert.ok(rec, 'se registra el archivo generado');
});

test('DIOT: 54 campos, montos enteros y layout vigente', async () => {
  const built = await diot.buildDiot(db, S.companyId, { year: 2026, month: 11, mode: 'pagado' });
  assert.ok(built.rows.length >= 2);
  const txt = diot.renderDiotTxt(built.rows);
  const lines = txt.split('\r\n');
  assert.equal(lines.length, built.rows.length);
  for (const line of lines) {
    const fields = line.split('|');
    assert.equal(fields.length, 54, 'cada renglón tiene 54 campos');
    assert.equal(fields[53], '01', 'manifiesto en el campo 54');
    assert.ok(!/\.\d/.test(fields.slice(7).join('|')), 'sin decimales en los montos');
    assert.ok(['04', '05', '15'].includes(fields[0]));
  }
  // Verificación de magnitud: el proveedor PROV010101AA1 tiene una factura de
  // 10,000.00 de base; el campo 12 (índice 11) debe decir 10000, no 1000000.
  const prov = built.rows.find((r) => r.rfc === 'PROV010101AA1');
  assert.ok(prov, 'el proveedor está en el reporte');
  assert.equal(Math.round(prov.valor_16 / 100), 10000, 'base 16% en pesos');
  const linea = txt.split('\r\n').find((l) => l.split('|')[2] === 'PROV010101AA1');
  const campos = linea.split('|');
  assert.equal(campos[11], '10000', 'campo 12 = base 16% en pesos enteros');
  assert.equal(campos[21], '1600', 'campo 22 = IVA acreditable 16%');
  const out = await diot.generateDiot(db, company, { year: 2026, month: 11, mode: 'pagado', userId: S.userId });
  assert.ok(out.declarationId);
  assert.equal(out.validation.fields, 54);
});

test('CONTPAQi: largo y posiciones exactas de los registros', () => {
  const p = contpaqi.buildRecord('P', {
    fecha: '20261130',
    tipo: '3',
    folio: 12,
    clase: '1',
    idDiario: '0',
    concepto: 'PRUEBA DE LAYOUT',
    sistOrig: '11',
    impresa: '0',
    ajuste: '0',
    guid: '20B97315-B812-4D97-AC86-89B6D9F42AF1',
  });
  assert.equal(p.length, 185);
  assert.equal(p.slice(0, 1), 'P');
  assert.equal(p.slice(3, 11), '20261130');
  assert.equal(p.slice(12, 16), '   3');
  assert.equal(p.slice(17, 26), '       12');
  assert.equal(p.slice(40, 58), 'PRUEBA DE LAYOUT  ');
  assert.equal(p.slice(141, 143), '11', 'SistOrig es de ancho 2 alineado a la derecha');
  assert.equal(p.slice(144, 145), '0');
  assert.equal(p.slice(146, 147), '0');
  assert.equal(p.slice(148, 184), '20B97315-B812-4D97-AC86-89B6D9F42AF1');

  const m = contpaqi.buildRecord('M1', {
    cuenta: '1101',
    tipoMovto: '0',
    importe: contpaqi.fmtImporte(4967574),
    idDiario: '0',
    importeME: '0.0',
    fechaAplicacion: '20261130',
  });
  assert.equal(m.length, 272);
  assert.equal(m.slice(0, 2), 'M1');
  assert.equal(m.slice(3, 7), '1101');
  assert.equal(m.slice(65, 66), '0');
  assert.equal(m.slice(67, 75), '49675.74');
  assert.equal(m.slice(263, 271), '20261130');

  // Acentos y guion largo: el registro debe medir 185 BYTES, no sólo 185 caracteres.
  const conAcentos = contpaqi.buildRecord('P', {
    fecha: '20261130',
    tipo: '3',
    folio: 1,
    clase: '1',
    idDiario: '0',
    concepto: 'Provisión de nómina — año 2026, señalización',
    sistOrig: '11',
    impresa: '0',
    ajuste: '0',
    guid: '20B97315-B812-4D97-AC86-89B6D9F42AF1',
  });
  assert.equal(conAcentos.length, 185);
  assert.equal(Buffer.byteLength(conAcentos, 'latin1'), 185, 'un byte por carácter');
  assert.ok(!conAcentos.includes('\u2014'), 'el guion largo se sustituye');
  assert.ok(conAcentos.includes('Provisión'), 'conserva lo representable en Windows-1252');

  const am = contpaqi.buildRecord('AM', { uuid: 'A9D344A5-180F-4C05-A39F-097BCFAD01C2' });
  assert.equal(am.length, 40);
  assert.equal(am.slice(0, 2), 'AM');
  assert.equal(am.slice(3, 39), 'A9D344A5-180F-4C05-A39F-097BCFAD01C2');
});

test('CONTPAQi: exportación de pólizas cuadradas', async () => {
  const r = await contpaqi.exportPolizas(db, S.companyId, { from: '2026-11-01', to: '2026-11-30' });
  assert.ok(r.stats.polizas >= 3);
  const lines = r.txt.split('\r\n').filter(Boolean);
  assert.ok(lines.length >= r.stats.polizas * 3);
  for (const line of lines) {
    if (line.startsWith('M1')) assert.equal(line.length, 272, line.slice(0, 40));
    if (line.startsWith('P ')) assert.equal(line.length, 185, line.slice(0, 40));
    if (line.startsWith('AM')) assert.equal(line.length, 40);
  }
  // Los bytes del archivo descargable también deben ser 185/272/40 por registro.
  const buf = contpaqi.toBuffer(r.txt);
  for (const line of buf.toString('latin1').split('\r\n')) {
    if (!line) continue;
    const n = Buffer.byteLength(line, 'latin1');
    if (line.startsWith('M1')) assert.equal(n, 272);
    if (line.startsWith('P ')) assert.equal(n, 185);
    if (line.startsWith('AM')) assert.equal(n, 40);
  }
  // Cada póliza exportada debe tener cargos = abonos.
  const polys = r.txt.split(/(?=^P )/m).filter((b) => b.trim());
  for (const block of polys) {
    const rows = block.split('\r\n').filter((l) => l.startsWith('M1'));
    let d = 0;
    let c = 0;
    for (const row of rows) {
      const importe = Number(row.slice(67, 87).trim() || 0);
      if (row.slice(65, 66) === '0') d += importe;
      else c += importe;
    }
    assert.ok(Math.abs(d - c) < 0.005, `bloque cuadra: ${d} vs ${c}`);
  }
});

test('respaldos: exportación y restauración con verificación', async () => {
  const before = await db.get('SELECT COUNT(*) n FROM cfdi WHERE company_id = ?', [S.companyId]);
  const originalTotal = await db.get('SELECT total FROM cfdi WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  const b = await backupCompany(db, S.companyId, { byUserId: S.userId });
  assert.ok(b.size > 1000);
  await db.run('UPDATE cfdi SET total = 1 WHERE company_id = ?', [S.companyId]);
  const after = await db.get('SELECT total FROM cfdi WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  assert.equal(Number(after.total), 1, 'se alteró el dato');
  const { readFile } = await import('../src/core/storage.js');
  const file = await readFile(db, b.fileId);
  await restoreCompany(db, file.data, { confirmCompanyId: S.companyId, byUserId: S.userId });
  const restored = await db.get('SELECT COUNT(*) n FROM cfdi WHERE company_id = ?', [S.companyId]);
  assert.equal(Number(restored.n), Number(before.n), 'se recuperaron los CFDI');
  const restoredTotal = await db.get('SELECT total FROM cfdi WHERE company_id = ? ORDER BY id LIMIT 1', [S.companyId]);
  assert.equal(Number(restoredTotal.total), Number(originalTotal.total), 'se recuperó el valor original');
});

test('utilidades: importes exactos y fechas', () => {
  assert.equal(toCents('1,234.56'), 123456);
  assert.equal(toCents('1.234,56'), 123456);
  assert.equal(toCents('(123.45)'), -12345);
  assert.equal(toCents('$1,160.00'), 116000);
  assert.equal(money(116000), '1,160.00');
  assert.equal(toISODate('05/11/2026'), '2026-11-05');
  assert.equal(toISODate('2026-11-05'), '2026-11-05');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
