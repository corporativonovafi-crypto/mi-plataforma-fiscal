/**
 * Fase C: máscara de cuentas, catálogo base e importación de catálogo.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import {
  validarMascara, nivelDeCodigo, padreDeCodigo, validarCodigo, ajustarAMascara,
  crearCatalogoBase, cambiarMascara, CATALOGO_BASE,
} from '../src/domain/plan_cuentas.js';
import { createAccount, listAccounts, importAccounts, importSatGroups, resolveAccounts } from '../src/domain/catalogo.js';
import { CATALOGO_CONTPAQI_CSV } from './fixtures-catalogo.js';

let db;
let T;
let S;
let nuevaEmpresa;

test('preparación', async () => {
  T = await createTestDb('catalogo');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: `cat-${Date.now()}@ficticio.mx`, password: 'Catalogo.Ficticio.26' });
  console.log(`  motor: ${engineLabel()}`);
});

test('máscara: valida y calcula largos por nivel', () => {
  assert.deepEqual(validarMascara('4-3-3').largos, [4, 7, 10]);
  assert.deepEqual(validarMascara('3-2-3-3').largos, [3, 5, 8, 11]);
  assert.throws(() => validarMascara('4'), /2 y 6 niveles/);
  assert.throws(() => validarMascara('4-9'), /entre 1 y 8/);
  assert.throws(() => validarMascara('8-8-8-8-8'), /24/);
});

test('máscara: nivel, padre y validación del código', () => {
  assert.equal(nivelDeCodigo('4-3-3', '1100'), 1);
  assert.equal(nivelDeCodigo('4-3-3', '1100001'), 2);
  assert.equal(nivelDeCodigo('4-3-3', '1100001001'), 3);
  assert.equal(nivelDeCodigo('4-3-3', '11000'), null);

  assert.equal(padreDeCodigo('4-3-3', '1100001'), '1100');
  assert.equal(padreDeCodigo('4-3-3', '1100001001'), '1100001');
  assert.equal(padreDeCodigo('4-3-3', '1100'), null);

  assert.equal(validarCodigo('4-3-3', '1100001').ok, true);
  const malo = validarCodigo('4-3-3', '11000');
  assert.equal(malo.ok, false);
  assert.match(malo.error, /no respeta la máscara/);
  assert.equal(validarCodigo('4-3-3', 'ABC').ok, false);
});

test('máscara: el catálogo base se ajusta a otra máscara', () => {
  assert.equal(ajustarAMascara('4-3-3', '1100001'), '1100001');
  assert.equal(ajustarAMascara('3-2-3', '1100001'), '11000');
  assert.equal(ajustarAMascara('5-5', '1100'), '11000');
});

test('catálogo base: crea la estructura completa con agrupador sólo donde consta', async () => {
  nuevaEmpresa = await insert(db, 'companies', {
    legal_name: 'EMPRESA FICTICIA DE PRUEBA SA DE CV',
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

  const r = await crearCatalogoBase(db, { companyId: nuevaEmpresa, userId: S.userId, mask: '4-3-3' });
  console.log(`  cuentas: ${r.creadas} · sin agrupador: ${r.sinAgrupador.length} · mapeo: ${Object.keys(r.mapeo).length}`);
  assert.equal(r.creadas, CATALOGO_BASE.length);

  const cuentas = await listAccounts(db, nuevaEmpresa);
  for (const c of cuentas) {
    assert.ok([4, 7, 10].includes(c.code.length), `código ${c.code} fuera de la máscara`);
    if (c.code.length > 4) assert.equal(c.level, c.code.length === 7 ? 2 : 3);
  }
  // Cada cuenta de último nivel lleva una subcuenta del Anexo 24 que existe en
  // el catálogo oficial; las agrupadoras no llevan código de relleno.
  const grupos = new Map((await db.all('SELECT code, level FROM sat_account_groups')).map((g) => [g.code, g.level]));
  const ultimoNivel = cuentas.filter((c) => c.is_postable);
  assert.ok(ultimoNivel.length > 0);
  for (const c of ultimoNivel) {
    assert.ok(c.sat_code, `la cuenta ${c.code} ${c.name} no tiene agrupador`);
    assert.ok(grupos.has(c.sat_code), `el agrupador ${c.sat_code} de ${c.code} no existe en sat_account_groups`);
    assert.equal(grupos.get(c.sat_code), 3, `el agrupador ${c.sat_code} debe ser de subcuenta (nivel 3)`);
  }
  const agrupadoras = cuentas.filter((c) => !c.is_postable);
  assert.equal(agrupadoras.filter((c) => c.sat_code).length, 0, 'las agrupadoras no se rellenan con el código del grupo');
  assert.equal(r.sinAgrupador.length, agrupadoras.length, 'sólo las agrupadoras quedan marcadas');

  // El mapeo del motor apunta a cuentas existentes y de último nivel.
  for (const [clave, id] of Object.entries(r.mapeo)) {
    const acc = cuentas.find((c) => Number(c.id) === Number(id));
    assert.ok(acc, `el mapeo ${clave} apunta a una cuenta inexistente`);
    assert.equal(acc.is_postable, 1, `la cuenta mapeada ${clave} debe aceptar movimientos`);
  }
  for (const clave of ['banco', 'clientes', 'proveedores', 'ivaAcreditable', 'ivaTrasladado', 'retencionesPorCobrar', 'sueldosPorPagar', 'imssPorPagar', 'infonavitPorPagar', 'isnPorPagar', 'ingresos', 'gastos', 'ordenDeudora']) {
    if (clave === 'ordenDeudora') continue;
    assert.ok(r.mapeo[clave], `falta el mapeo ${clave}`);
  }
});

test('el tipo de cada cuenta coincide con el grupo de su agrupador', async () => {
  const grupos = new Map((await db.all('SELECT code, level FROM sat_account_groups')).map((g) => [g.code, Number(g.level)]));
  const esperado = { 1: 'activo', 2: 'pasivo', 3: 'capital', 4: 'ingresos', 5: 'costos', 6: 'gastos', 7: 'rif', 8: 'orden' };
  const cuentas = await listAccounts(db, nuevaEmpresa);
  for (const c of cuentas.filter((x) => x.is_postable)) {
    assert.ok(c.sat_code, `${c.code} sin agrupador`);
    assert.equal(grupos.get(c.sat_code), 3, `${c.code}: ${c.sat_code} no es subcuenta`);
    const grupo = Number(String(c.sat_code).split('.')[0][0]);
    assert.equal(c.type, esperado[grupo], `${c.code} ${c.name}: tipo ${c.type} no corresponde al grupo ${grupo}`);
  }
  // Las cuentas nuevas del catálogo base están presentes con su código.
  const porCodigo = new Map(cuentas.map((c) => [c.code, c]));
  for (const [code, agrup, tipo] of [
    ['1100008', '101.01', 'activo'], ['1100009', '107.05', 'activo'], ['1100010', '114.01', 'activo'],
    ['1100011', '120.01', 'activo'], ['2100010', '205.02', 'pasivo'], ['2100011', '206.01', 'pasivo'],
    ['2100012', '213.01', 'pasivo'], ['2100013', '213.03', 'pasivo'], ['2100014', '216.04', 'pasivo'],
    ['2100015', '216.03', 'pasivo'], ['2100016', '216.11', 'pasivo'], ['2100017', '211.02', 'pasivo'],
    ['7100002', '701.10', 'rif'], ['6100004', '603.26', 'gastos'],
  ]) {
    const c = porCodigo.get(code);
    assert.ok(c, `falta la cuenta ${code}`);
    assert.equal(c.sat_code, agrup, `${code} debe llevar ${agrup}`);
    assert.equal(c.type, tipo, `${code} debe ser ${tipo}`);
  }
  assert.equal(porCodigo.get('1200001').name, 'MOBILIARIO Y EQUIPO DE OFICINA');
});

test('alta de cuenta: rechaza fuera de máscara y deduce el padre', async () => {
  await assert.rejects(
    () => createAccount(db, { companyId: nuevaEmpresa, userId: S.userId, code: '99999', name: 'MALA', nature: 'D', type: 'activo' }),
    /no respeta la máscara/,
  );

  // El padre 1100001 (BANCOS) ya existe en el catálogo base.
  const id = await createAccount(db, { companyId: nuevaEmpresa, userId: S.userId, code: '1100001001', name: 'BANCOS MONEDA EXTRANJERA', nature: 'D', type: 'activo' });
  const hija = await db.get('SELECT * FROM accounts WHERE id = ?', [id]);
  assert.equal(hija.level, 3);
  const padre = await db.get('SELECT * FROM accounts WHERE id = ?', [hija.parent_id]);
  assert.equal(padre.code, '1100001', 'el padre se dedujo del prefijo');

  // Sin padre, el sistema no inventa jerarquía: exige crearlo antes.
  await assert.rejects(
    () => createAccount(db, { companyId: nuevaEmpresa, userId: S.userId, code: '4400001001', name: 'SIN PADRE', nature: 'D', type: 'ingresos' }),
    /Falta la cuenta superior/,
  );
});

test('máscara bloqueada cuando ya hay movimientos', async () => {
  const acc = await db.get(`SELECT * FROM accounts WHERE company_id = ? AND is_postable = 1 ORDER BY code LIMIT 1`, [nuevaEmpresa]);
  const per = await insert(db, 'periods', { company_id: nuevaEmpresa, year: 2026, month: 1, status: 'abierto', opened_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  const pol = await insert(db, 'polizas', {
    company_id: nuevaEmpresa, period_id: per, type: 'D', number: 1, date: '2026-01-02',
    concept: 'PÓLIZA FICTICIA', status: 'contabilizada', total_debit: 100, total_credit: 100,
    source: 'manual', version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  await insert(db, 'poliza_lines', { company_id: nuevaEmpresa, poliza_id: pol, line_no: 1, account_id: acc.id, account_code: acc.code, account_name: acc.name, debit: 100, credit: 0, created_at: new Date().toISOString() });

  await assert.rejects(() => cambiarMascara(db, { companyId: nuevaEmpresa, mask: '3-2-3-3', userId: S.userId }), /ya tiene movimientos/);
  const empresa = await db.get('SELECT account_mask FROM companies WHERE id = ?', [nuevaEmpresa]);
  assert.equal(empresa.account_mask, '4-3-3');
});

test('importación de catálogo CONTPAQi (archivo ficticio)', async () => {
  const r = await importAccounts(db, { companyId: nuevaEmpresa, userId: S.userId, rows: CATALOGO_CONTPAQI_CSV });
  console.log(`  importadas: ${r.created} · errores: ${r.errors.length}`);
  assert.equal(r.created, 8);
  assert.equal(r.errors.length, 0);

  const cuentas = await listAccounts(db, nuevaEmpresa);
  const porCodigo = new Map(cuentas.map((c) => [c.code, c]));
  assert.ok(porCodigo.has('1300001001'), 'creó el tercer nivel');
  assert.equal(porCodigo.get('1300001001').parent_code, '1300001', 'respetó la jerarquía');
  assert.equal(porCodigo.get('1300').sat_code, '100');
});

test('importación de catálogo: el orden de las columnas no altera el mapeo', async () => {
  // El agrupador va antes que el código y la descripción al final: si el lector
  // buscara sólo por coincidencia parcial, `codigo` caería en `codigo_agrupador`.
  const csv = [
    'codigo_agrupador,cuenta_superior,naturaleza,codigo,acepta,nombre',
    '100,1400,D,1400001,Si,CAJA CHICA FICTICIA',
    ', ,D,1400,No,OTROS ACTIVOS FICTICIOS',
  ].join('\n');
  const r = await importAccounts(db, { companyId: nuevaEmpresa, userId: S.userId, rows: csv });
  assert.equal(r.created, 2, JSON.stringify(r.errors));
  assert.equal(r.errors.length, 0);

  const cuentas = await listAccounts(db, nuevaEmpresa);
  const porCodigo = new Map(cuentas.map((c) => [c.code, c]));
  assert.ok(porCodigo.has('1400001'), 'el código no se tomó del agrupador');
  assert.equal(porCodigo.get('1400001').sat_code, '100');
  assert.equal(porCodigo.get('1400001').name, 'CAJA CHICA FICTICIA');
  assert.equal(porCodigo.get('1400001').parent_code, '1400', 'resolvió el padre aunque viniera después');
  assert.equal(porCodigo.get('1400').is_postable, 0, 'acepta=No se respetó');
});

test('importSatGroups respeta el nivel 1, 2 y 3 del archivo oficial', async () => {
  const csv = [
    'codigo,descripcion,nivel,codigo_padre',
    '900,Prueba nivel uno,1,',
    '900.01,Prueba nivel dos,2,900',
    '900.01.01,Prueba nivel tres,3,900.01',
    '901,Nivel sin columna,2,900',
  ].join('\n');
  const { parseDelimited } = await import('../src/domain/bancos.js');
  const filas = parseDelimited(csv, ',');
  const rows = filas.slice(1).map((r) => ({ code: r[0], name: r[1], level: r[2], parent_code: r[3] }));
  const r = await importSatGroups(db, rows);
  assert.equal(r.imported, 4);

  const niveles = new Map((await db.all("SELECT code, level FROM sat_account_groups WHERE code LIKE '90%'")).map((g) => [g.code, Number(g.level)]));
  assert.equal(niveles.get('900'), 1);
  assert.equal(niveles.get('900.01'), 2);
  assert.equal(niveles.get('900.01.01'), 3);
});

test('importación de catálogo: rechaza códigos fuera de la máscara', async () => {
  const csv = 'codigo,descripcion,cuenta_superior,naturaleza,tipo\n55555,CUENTA MAL FORMADA,,D,activo\n';
  const r = await importAccounts(db, { companyId: nuevaEmpresa, userId: S.userId, rows: csv });
  assert.equal(r.created, 0);
  assert.ok(r.errors.some((e) => /no respeta la máscara/.test(e)), JSON.stringify(r.errors));
});

test('el motor no deduce cuentas por nombre: sin mapeo confirmado no hay cuenta', async () => {
  const otra = await insert(db, 'companies', {
    legal_name: 'EMPRESA SIN MAPEO SA DE CV',
    rfc: 'XAXX010101000',
    tax_regime: '601',
    currency: 'MXN',
    account_mask: '4-3-3',
    fiscal_year: 2026,
    is_active: 1,
    is_demo: 1,
    settings: '{}',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  // Catálogo con nombres que antes bastaban para adivinar la cuenta.
  for (const [code, name] of [['1100', 'ACTIVO'], ['1100001', 'BANCOS'], ['2100', 'PASIVO'], ['2100001', 'PROVEEDORES']]) {
    await createAccount(db, { companyId: otra, userId: S.userId, code, name, nature: 'D', type: 'activo', isPostable: code.length === 7 ? 1 : 0 });
  }

  const r = await resolveAccounts(db, otra);
  assert.equal(Object.keys(r.accounts).length, 0, 'no debe resolver ninguna cuenta por nombre');
  assert.ok(r.missing.includes('proveedores'), JSON.stringify(r.missing));
  assert.ok(r.missing.includes('clientes'));

  // Confirmado el mapeo, sí resuelve.
  const cuentas = await listAccounts(db, otra);
  const id = cuentas.find((c) => c.code === '2100001').id;
  await db.run(`UPDATE companies SET settings = ? WHERE id = ?`, [JSON.stringify({ accountMap: { proveedores: Number(id) } }), otra]);
  const r2 = await resolveAccounts(db, otra);
  assert.equal(r2.accounts.proveedores.code, '2100001');
  assert.ok(!r2.missing.includes('proveedores'));
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
