/**
 * Concurrencia e integridad de escritura.
 *
 * Cubre dos defectos de la auditoría:
 *  1.1 INSERT ejecutado dos veces  -> cada inserción debe crear UN renglón.
 *  1.3 conexión de transacción compartida -> 20 transacciones simultáneas no
 *      pueden mezclar escrituras ni perder filas.
 *
 * Se ejecuta igual contra SQLite y contra PostgreSQL (ver db-helper.js).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate, insert } from '../src/db/index.js';
import { createTestDb, engineLabel } from './db-helper.js';
import { seedDemo } from '../src/db/seed.js';
import { createUser } from '../src/core/security.js';

let db;
let T;
let S;
let company;

const now = () => new Date().toISOString();

test('preparación', async () => {
  T = await createTestDb('conc');
  db = await openDb(T.url);
  await migrate(db);
  S = await seedDemo(db, { email: `conc-${Date.now()}@plataforma.mx`, password: 'Concurrencia.2026' });
  company = await db.get('SELECT * FROM companies WHERE id = ?', [S.companyId]);
  console.log(`  motor: ${engineLabel()}`);
});

test('una inserción crea exactamente un renglón (no dos)', async () => {
  const cases = [
    ['cfdi', { company_id: S.companyId, uuid: 'AAAA0000-0000-4000-8000-000000000001', version: '4.0', type: 'I', rfc_emisor: 'PROV010101AA1', rfc_receptor: company.rfc, fecha: '2026-11-01', subtotal: 100000, total: 116000, estado_sat: 'vigente', estado_contable: 'sin_contabilizar', is_issued: 0, source: 'manual', created_at: now(), updated_at: now() }],
    ['third_parties', { company_id: S.companyId, rfc: 'UNO010101AA1', name: 'TERCERO UNO', kind: 'proveedor', diot_type: '04', is_foreign: 0, created_at: now(), updated_at: now() }],
    ['cost_centers', { company_id: S.companyId, code: 'CC-T1', name: 'CENTRO PRUEBA', kind: 'centro', is_active: 1, created_at: now(), updated_at: now() }],
  ];
  for (const [table, row] of cases) {
    const before = await db.get(`SELECT COUNT(*) n FROM "${table}"`);
    const id = await insert(db, table, row);
    const after = await db.get(`SELECT COUNT(*) n FROM "${table}"`);
    assert.equal(Number(after.n) - Number(before.n), 1, `${table}: una inserción debe crear un renglón`);
    assert.ok(id, `${table}: debe devolver el id generado`);
    const found = await db.get(`SELECT * FROM "${table}" WHERE id = ?`, [id]);
    assert.ok(found, `${table}: el id devuelto debe existir`);
  }
});

test('tabla con llave compuesta: inserta una vez y no devuelve id', async () => {
  const before = await db.get('SELECT COUNT(*) n FROM company_users');
  // El usuario del seed ya es miembro: se crea otro para no chocar con la PK.
  const otro = await createUser(db, { email: `cu-${Date.now()}@plataforma.mx`, name: 'Miembro Nuevo', password: 'Miembro.Clave.2026' });
  const id = await insert(db, 'company_users', { company_id: S.companyId, user_id: otro, role: 'contador', created_at: now() });
  const after = await db.get('SELECT COUNT(*) n FROM company_users');
  assert.equal(Number(after.n) - Number(before.n), 1);
  assert.equal(id, null, 'company_users no tiene columna id');
});

test('20 transacciones simultáneas: sin pérdidas ni mezcla de escrituras', async () => {
  const N = 20;
  const accs = await db.all('SELECT id, code FROM accounts WHERE company_id = ? AND is_postable = 1 ORDER BY code LIMIT 2', [S.companyId]);
  const [debe, haber] = accs;

  const tasks = Array.from({ length: N }, (_, i) =>
    db.tx(async (tx) => {
      const polizaId = await insert(tx, 'polizas', {
        company_id: S.companyId,
        period_id: 11,
        type: 'D',
        number: 9000 + i,
        date: '2026-11-15',
        concept: `Concurrencia ${i}`,
        status: 'contabilizada',
        total_debit: 1000 + i,
        total_credit: 1000 + i,
        source: 'manual',
        version: 1,
        created_at: now(),
        updated_at: now(),
      });
      await insert(tx, 'poliza_lines', {
        company_id: S.companyId, poliza_id: polizaId, line_no: 1, account_id: debe.id, account_code: debe.code,
        account_name: 'D', debit: 1000 + i, credit: 0, created_at: now(),
      });
      await insert(tx, 'poliza_lines', {
        company_id: S.companyId, poliza_id: polizaId, line_no: 2, account_id: haber.id, account_code: haber.code,
        account_name: 'H', debit: 0, credit: 1000 + i, created_at: now(),
      });
      // Pausa dentro de la transacción: si la conexión estuviera compartida,
      // otra petición escribiría aquí y se mezclarían los datos.
      await new Promise((r) => setTimeout(r, 5 + i));
      const own = await tx.get('SELECT COUNT(*) n FROM poliza_lines WHERE poliza_id = ?', [polizaId]);
      assert.equal(Number(own.n), 2, `la transacción ${i} debe ver sus 2 partidas y sólo las suyas`);
      return polizaId;
    }),
  );

  const ids = await Promise.all(tasks);
  assert.equal(new Set(ids).size, N, 'cada transacción obtuvo su propia póliza');

  const polizas = await db.all(`SELECT * FROM polizas WHERE company_id = ? AND number >= 9000`, [S.companyId]);
  assert.equal(polizas.length, N, 'no se perdieron ni duplicaron pólizas');

  const lines = await db.all(
    `SELECT l.poliza_id, COUNT(*) n, SUM(l.debit) d, SUM(l.credit) c
       FROM poliza_lines l JOIN polizas p ON p.id = l.poliza_id
      WHERE p.company_id = ? AND p.number >= 9000 GROUP BY l.poliza_id`,
    [S.companyId],
  );
  assert.equal(lines.length, N, 'cada póliza tiene sus partidas');
  for (const l of lines) {
    assert.equal(Number(l.n), 2);
    assert.equal(Number(l.d), Number(l.c), 'cada póliza cuadra');
  }
  const total = lines.reduce((a, l) => a + Number(l.n), 0);
  assert.equal(total, N * 2, 'exactamente 40 partidas, sin renglones extra');
});

test('CFDI simultáneos con el mismo UUID: sólo uno entra', async () => {
  const uuid = 'BBBB0000-0000-4000-8000-000000000001';
  const attempts = 8;
  const results = await Promise.allSettled(
    Array.from({ length: attempts }, () =>
      insert(db, 'cfdi', {
        company_id: S.companyId, uuid, version: '4.0', type: 'I', rfc_emisor: 'PROV010101AA1',
        rfc_receptor: company.rfc, fecha: '2026-11-02', subtotal: 100000, total: 116000,
        estado_sat: 'vigente', estado_contable: 'sin_contabilizar', is_issued: 0, source: 'manual',
        created_at: now(), updated_at: now(),
      }),
    ),
  );
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const rows = await db.all('SELECT id FROM cfdi WHERE company_id = ? AND uuid = ?', [S.companyId, uuid]);
  assert.equal(rows.length, 1, 'el índice único deja un solo registro');
  assert.equal(ok, 1, 'sólo una inserción tuvo éxito');
});

test('cierre', async () => {
  await db.close();
  await T.cleanup();
});
