/**
 * Servidor SOLO para las pruebas de extremo a extremo.
 *
 * Hace lo mismo que `server.js` (con la empresa ficticia sembrada) y además
 * crea un superadministrador de pruebas con contraseña fija. Ese usuario no
 * puede existir en producción: este script no se usa para desplegar y
 * `seedDemo` se niega a correr con NODE_ENV=production.
 *
 *   SEED_DEMO=1 PORT=3100 node scripts/e2e-server.js
 */

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Secreto de pruebas para la bóveda de accesos (cifra las contraseñas guardadas).
if (!process.env.APP_SECRET) process.env.APP_SECRET = 'secreto-ficticio-de-pruebas-e2e-2026';
// La suite E2E inicia sesión decenas de veces por minuto: límite amplio en pruebas.
process.env.RATE_LIMIT_LOGIN_IP = process.env.RATE_LIMIT_LOGIN_IP || '5000';
process.env.RATE_LIMIT_LOGIN_CUENTA = process.env.RATE_LIMIT_LOGIN_CUENTA || '5000';

// Base propia y limpia en cada corrida: si se reutilizara la de desarrollo,
// una segunda ejecución chocaría con la póliza ya guardada (409 por duplicado).
if (!process.env.DATABASE_URL) {
  const file = path.join(os.tmpdir(), 'e2e-contable.db');
  for (const f of [file, `${file}-wal`, `${file}-shm`]) if (fs.existsSync(f)) fs.unlinkSync(f);
  process.env.DATABASE_URL = `sqlite:${file}`;
}

const { createApp } = await import('../src/app.js');
const { createUser } = await import('../src/core/security.js');
const { insert } = await import('../src/db/index.js');

const PORT = Number(process.env.PORT || 3100);
const SUPER_EMAIL = process.env.E2E_SUPER_EMAIL || 'super@ficticio.mx';
const SUPER_PASS = process.env.E2E_SUPER_PASS || 'Super.Ficticio.2026';

const { db, handle } = await createApp();

// Superadministrador de pruebas: idempotente y separado del usuario demo, que
// sigue siendo un usuario normal (la interfaz no le muestra el panel).
const existente = await db.get('SELECT id, is_superadmin FROM users WHERE email = ?', [SUPER_EMAIL]);
if (!existente) {
  const id = await createUser(db, { email: SUPER_EMAIL, name: 'SUPERVISOR FICTICIO', password: SUPER_PASS });
  // Sin cambio obligatorio: es un usuario de pruebas, no una cuenta entregada.
  await db.run('UPDATE users SET is_superadmin = 1, must_change_password = 0 WHERE id = ?', [id]);
  console.log(`Superadministrador de pruebas creado: ${SUPER_EMAIL}`);
} else if (!existente.is_superadmin) {
  await db.run('UPDATE users SET is_superadmin = 1 WHERE id = ?', [existente.id]);
}

// Segunda empresa con máscara 3-2-4 y catálogo del SAT, para la prueba de
// «+ Subcuenta» sobre una subcuenta real del Anexo 24.
const { crearCatalogoSat } = await import('../src/domain/sat_catalogo.js');
const yaSat = await db.get("SELECT id FROM companies WHERE rfc = 'XAXX010101000' AND legal_name = 'DESPACHO SAT FICTICIO'");
if (!yaSat) {
  const cid = await insert(db, 'companies', {
    legal_name: 'DESPACHO SAT FICTICIO', rfc: 'XAXX010101000', tax_regime: '601', currency: 'MXN',
    account_mask: '3-2-4', fiscal_year: 2026, is_active: 1, is_demo: 1, settings: '{}',
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  await crearCatalogoSat(db, { companyId: cid, mask: '3-2-4' });
  const demo = await db.get("SELECT id FROM users WHERE email = 'demo@plataforma.mx'");
  if (demo) {
    await db.run('INSERT INTO company_users (company_id, user_id, role, created_at) VALUES (?, ?, ?, ?)', [
      cid, demo.id, 'admin', new Date().toISOString(),
    ]);
  }
  for (let m = 1; m <= 12; m += 1) {
    await db.run('INSERT INTO periods (company_id, year, month, status, opened_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', [
      cid, 2026, m, 'abierto', new Date().toISOString(), new Date().toISOString(), new Date().toISOString(),
    ]);
  }
  console.log('Empresa 3-2-4 con catálogo del SAT creada.');
}

// Movimientos bancarios ficticios: el Contabilizador necesita algo que mostrar.
const empresa = await db.get("SELECT id FROM companies WHERE rfc = 'DEMO010101AB1'");
const banco = empresa && (await db.get('SELECT id FROM bank_accounts WHERE company_id = ? ORDER BY id LIMIT 1', [empresa.id]));
if (banco && !(await db.get('SELECT id FROM bank_transactions WHERE company_id = ? LIMIT 1', [empresa.id]))) {
  const hoy = new Date().toISOString().slice(0, 10);
  const filas = [
    { date: hoy, reference: 'SPEI FICTICIO 001', description: 'PAGO PROVEEDOR FICTICIO', beneficiary: 'PROVEEDOR FICTICIO SA DE CV', amount: -11600, withdrawal: 11600, deposit: 0, hash: 'e2e-1' },
    { date: hoy, reference: 'SPEI FICTICIO 002', description: 'COBRO CLIENTE FICTICIO', beneficiary: 'CLIENTE FICTICIO SA DE CV', amount: 23200, withdrawal: 0, deposit: 23200, hash: 'e2e-2' },
  ];
  for (const f of filas) {
    await insert(db, 'bank_transactions', {
      company_id: empresa.id,
      bank_account_id: banco.id,
      date: f.date,
      reference: f.reference,
      description: f.description,
      beneficiary: f.beneficiary,
      deposit: f.deposit,
      withdrawal: f.withdrawal,
      amount: f.amount,
      currency: 'MXN',
      dedupe_hash: f.hash,
      status: 'sin_contabilizar',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }
  console.log('Movimientos bancarios ficticios creados para el Contabilizador.');
}

// Estado de cuenta ficticio para la conciliación (E2): dos movimientos que
// corresponden exactamente a los CFDI sembrados arriba, para que la pantalla
// tenga propuestas que el contador pueda aceptar.
if (banco && !(await db.get('SELECT id FROM bank_statements WHERE company_id = ? LIMIT 1', [empresa.id]))) {
  const ahora = new Date();
  const hoyIso = ahora.toISOString().slice(0, 10);
  const anio = ahora.getUTCFullYear();
  const mes = ahora.getUTCMonth() + 1;
  const stId = await insert(db, 'bank_statements', {
    company_id: empresa.id, bank_account_id: banco.id, year: anio, month: mes,
    file_name: 'estado_cuenta_ficticio_e2e.csv', format: 'csv', row_count: 2,
    opening_balance: 0, closing_balance: 0, status: 'importado',
    created_at: new Date().toISOString(),
  });
  const movs = [
    { ref: 'CONC-1', desc: 'COBRO CLIENTE FICTICIO SA DE CV RFC CLIE010101CC3', amount: 116000, hash: 'e2e-conc-1' },
    { ref: 'CONC-2', desc: 'PAGO PROVEEDOR FICTICIO SA DE CV RFC PROV010101AA1', amount: -58000, hash: 'e2e-conc-2' },
  ];
  for (const m of movs) {
    await insert(db, 'bank_transactions', {
      company_id: empresa.id, bank_account_id: banco.id, statement_id: stId,
      date: hoyIso, reference: m.ref, description: m.desc, beneficiary: '',
      deposit: m.amount > 0 ? m.amount : 0, withdrawal: m.amount < 0 ? -m.amount : 0,
      amount: m.amount, currency: 'MXN', dedupe_hash: m.hash, status: 'sin_contabilizar',
      matched_amount: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
  }
  console.log('Estado de cuenta ficticio creado para la conciliación.');
}

// Membresía a la empresa ficticia: sin ella el panel abre sin empresa activa.
const empresaDemo = await db.get("SELECT id FROM companies WHERE rfc = 'DEMO010101AB1'");
const superUser = await db.get('SELECT id FROM users WHERE email = ?', [SUPER_EMAIL]);
if (empresaDemo && superUser) {
  const ya = await db.get('SELECT 1 AS x FROM company_users WHERE company_id = ? AND user_id = ?', [empresaDemo.id, superUser.id]);
  if (!ya) {
    await db.run('INSERT INTO company_users (company_id, user_id, role, created_at) VALUES (?, ?, ?, ?)', [
      empresaDemo.id, superUser.id, 'admin', new Date().toISOString(),
    ]);
  }
}

// Datos ficticios para que las capturas muestren cifras y no sólo ceros.
if (empresaDemo) {
  const cuentas = await db.all('SELECT id, code FROM accounts WHERE company_id = ?', [empresaDemo.id]);
  const cta = (code) => cuentas.find((c) => c.code === code)?.id;
  const periodo = await db.get('SELECT id FROM periods WHERE company_id = ? AND status = ? ORDER BY id LIMIT 1', [empresaDemo.id, 'abierto']);
  const hoy = new Date().toISOString().slice(0, 10);

  if (!(await db.get('SELECT id FROM cfdi WHERE company_id = ? LIMIT 1', [empresaDemo.id]))) {
    const base = [
      { uuid: 'E2E-EMITIDO-0001', type: 'I', emisor: 'DEMO010101AB1', receptor: 'CLIE010101CC3', nombre: 'CLIENTE FICTICIO SA DE CV', subtotal: 100000, iva: 16000, total: 116000, is: 1 },
      { uuid: 'E2E-RECIBIDO-0001', type: 'I', emisor: 'PROV010101AA1', receptor: 'DEMO010101AB1', nombre: 'PROVEEDOR FICTICIO SA DE CV', subtotal: 50000, iva: 8000, total: 58000, is: 0 },
      { uuid: 'E2E-RECIBIDO-0002', type: 'I', emisor: 'PROV020202BB2', receptor: 'DEMO010101AB1', nombre: 'PROVEEDOR DOS FICTICIO SA DE CV', subtotal: 10000, iva: 1600, total: 11600, is: 0 },
    ];
    for (const c of base) {
      await insert(db, 'cfdi', {
        company_id: empresaDemo.id,
        uuid: c.uuid,
        version: '4.0',
        type: c.type,
        is_issued: c.is,
        rfc_emisor: c.emisor,
        nombre_emisor: c.nombre,
        rfc_receptor: c.receptor,
        nombre_receptor: c.nombre,
        fecha: `${hoy}T10:00:00`,
        subtotal: c.subtotal,
        total: c.total,
        iva_trasladado: c.iva,
        moneda: 'MXN',
        forma_pago: '03',
        metodo_pago: 'PUE',
        estado_sat: 'vigente',
        estado_contable: 'sin_contabilizar',
        source: 'manual',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  }

  if (periodo && !(await db.get('SELECT id FROM polizas WHERE company_id = ? LIMIT 1', [empresaDemo.id]))) {
    const polizas = [
      { type: 'I', number: 1, concept: 'COBRO CLIENTE FICTICIO', lines: [['1101', 116000, 0], ['4101', 0, 100000], ['2102', 0, 16000]] },
      { type: 'E', number: 1, concept: 'PAGO PROVEEDOR FICTICIO', lines: [['6101', 50000, 0], ['1103', 8000, 0], ['1101', 0, 58000]] },
    ];
    for (const p of polizas) {
      const debit = p.lines.reduce((a, l) => a + l[1], 0);
      const id = await insert(db, 'polizas', {
        company_id: empresaDemo.id, period_id: periodo.id, type: p.type, number: p.number,
        date: hoy, concept: p.concept, status: 'contabilizada', total_debit: debit, total_credit: debit,
        source: 'e2e', version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      });
      let n = 0;
      for (const [code, d, c] of p.lines) {
        n += 1;
        await insert(db, 'poliza_lines', {
          company_id: empresaDemo.id, poliza_id: id, line_no: n, account_id: cta(code),
          account_code: code, account_name: code, debit: d, credit: c, concept: p.concept,
          created_at: new Date().toISOString(),
        });
      }
    }
    console.log('CFDI y pólizas ficticias creadas.');
  }
}

const server = http.createServer(handle);
server.listen(PORT, () => {
  console.log(`E2E escuchando en http://127.0.0.1:${PORT} (${db.dialect})`);
});

const shutdown = async () => {
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
