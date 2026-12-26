/**
 * Datos iniciales.
 *
 * La empresa de demostración es FICTICIA y está marcada con is_demo = 1:
 *   RFC DEMO010101AB1 · EMPRESA DEMO FICTICIA, S.A. DE C.V.
 * No se usa el RFC de ninguna empresa real. Los importes son redondos a
 * propósito para poder verificarlos a mano.
 */

import { insert, update } from './index.js';
import { nowISO } from '../core/util.js';
import { seedSatGroups, createAccount } from '../domain/catalogo.js';
import { createUser } from '../core/security.js';

export const DEMO = {
  rfc: 'DEMO010101AB1',
  legalName: 'EMPRESA DEMO FICTICIA, S.A. DE C.V.',
  regime: '601',
};

const CHART = [
  // [código, nombre, tipo, naturaleza, agrupador, acepta movimientos]
  ['1100', 'ACTIVO CIRCULANTE', 'activo', 'D', null, 0],
  ['1101', 'BANCOS NACIONALES', 'activo', 'D', '102.01', 1],
  ['1102', 'CLIENTES', 'activo', 'D', '105.01', 1],
  ['1103', 'IVA ACREDITABLE', 'activo', 'D', '118.01', 1],
  ['1104', 'RETENCIONES POR COBRAR', 'activo', 'D', '113.01', 1],
  ['1105', 'INVENTARIOS', 'activo', 'D', '115.01', 1],
  ['1106', 'MOBILIARIO Y EQUIPO DE OFICINA', 'activo', 'D', '155.01', 1],
  ['1107', 'PARTIDAS POR IDENTIFICAR', 'activo', 'D', '107.05', 1],
  ['2100', 'PASIVO CIRCULANTE', 'pasivo', 'A', null, 0],
  ['2101', 'PROVEEDORES', 'pasivo', 'A', '201.01', 1],
  ['2102', 'IMPUESTOS POR PAGAR', 'pasivo', 'A', '216.10', 1],
  ['2103', 'ISR RETENIDO POR PAGAR', 'pasivo', 'A', '216.01', 1],
  ['2104', 'IMSS POR PAGAR', 'pasivo', 'A', '211.01', 1],
  ['2105', 'SUELDOS POR PAGAR', 'pasivo', 'A', '210.01', 1],
  ['3100', 'CAPITAL CONTABLE', 'capital', 'A', null, 0],
  ['3101', 'CAPITAL SOCIAL', 'capital', 'A', '301.01', 1],
  ['3201', 'RESULTADOS ACUMULADOS', 'capital', 'A', '304.01', 1],
  // Cuentas del cierre: sin ellas el ejercicio no se puede cerrar.
  ['3301', 'UTILIDAD DEL EJERCICIO', 'capital', 'A', '305.01', 1],
  ['3302', 'PERDIDA DEL EJERCICIO', 'capital', 'D', '305.02', 1],
  ['4100', 'INGRESOS', 'ingresos', 'A', null, 0],
  ['4101', 'INGRESOS POR SERVICIOS', 'ingresos', 'A', '401.01', 1],
  ['4102', 'DEVOLUCIONES Y DESCUENTOS SOBRE VENTAS', 'ingresos', 'D', '402.01', 1],
  ['5100', 'COSTOS', 'costos', 'D', null, 0],
  ['5101', 'COSTO DE VENTAS', 'costos', 'D', '501.01', 1],
  ['6100', 'GASTOS', 'gastos', 'D', null, 0],
  ['6101', 'GASTOS ADMINISTRATIVOS', 'gastos', 'D', '603.82', 1],
  ['6102', 'GASTOS DE VENTA', 'gastos', 'D', '602.84', 1],
  ['6103', 'SUELDOS Y SALARIOS', 'gastos', 'D', '603.01', 1],
  ['6104', 'COMISIONES BANCARIAS', 'gastos', 'D', '701.10', 1],
  ['7100', 'RESULTADO INTEGRAL DE FINANCIAMIENTO', 'rif', 'D', null, 0],
  ['7101', 'GASTOS FINANCIEROS', 'rif', 'D', '701.11', 1],
];

/** Crea usuario, empresa demo, catálogo, bancos y centros de costo. */
export async function seedDemo(db, { email = 'demo@plataforma.mx', password = 'Demo.Contable.2026', name = 'Contador Demo' } = {}) {
  // La empresa de demostración tiene credenciales públicas: nunca en producción.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seedDemo no puede ejecutarse con NODE_ENV=production. Cree el superadministrador con scripts/create-admin.js --superadmin.');
  }
  const existing = await db.get('SELECT id FROM companies WHERE rfc = ?', [DEMO.rfc]);
  if (existing) return { companyId: existing.id, created: false };

  await seedSatGroups(db);

  let user = await db.get('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
  if (!user) {
    const id = await createUser(db, { email, name, password });
    user = await db.get('SELECT * FROM users WHERE id = ?', [id]);
  }

  const orgId = await insert(db, 'orgs', {
    name: 'DESPACHO FICTICIO DE PRUEBA',
    kind: 'despacho',
    status: 'activa',
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  // El usuario demo es administrador SÓLO de su empresa ficticia. El rol de
  // superadministrador se crea exclusivamente con scripts/create-admin.js.

  const companyId = await insert(db, 'companies', {
    org_id: orgId,
    legal_name: DEMO.legalName,
    rfc: DEMO.rfc,
    tax_regime: DEMO.regime,
    fiscal_address: 'CALLE FICTICIA 100, COL. DEMO, CIUDAD DE MÉXICO',
    zip_code: '01000',
    currency: 'MXN',
    fiscal_year: new Date().getFullYear(),
    settings: JSON.stringify({ sistOrig: '11', diot: { tipoOperacion: '85' } }),
    is_demo: 1,
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  await insert(db, 'company_users', {
    company_id: companyId,
    user_id: user.id,
    role: 'admin',
    created_at: nowISO(),
  });

  const accounts = new Map();
  for (const [code, name_, type, nature, sat, postable] of CHART) {
    const id = await createAccount(db, {
      companyId,
      userId: user.id,
      code,
      name: name_,
      nature,
      type,
      satCode: sat,
      isPostable: postable,
    });
    accounts.set(code, id);
  }
  // Jerarquía simple: las cuentas de detalle cuelgan de su agrupador interno.
  const parents = { '1': '1100', '2': '2100', '3': '3100', '4': '4100', '5': '5100', '6': '6100', '7': '7100' };
  for (const [code] of CHART) {
    const parentCode = parents[code[0]];
    if (parentCode && code !== parentCode) {
      const parentId = accounts.get(parentCode);
      const child = await db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [companyId, code]);
      if (parentId && child) {
        await update(db, 'accounts', child.id, { parent_id: parentId, level: 2 });
        await update(db, 'accounts', parentId, { is_postable: 0 });
      }
    }
  }

  const bankAccountId = await insert(db, 'bank_accounts', {
    company_id: companyId,
    bank_name: 'BANCO DEMO',
    alias: 'CUENTA DE OPERACIÓN',
    account_number: '0000000001',
    clabe: '000000000000000001',
    currency: 'MXN',
    account_id: accounts.get('1101'),
    opening_balance: 0,
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  const bankAccount2Id = await insert(db, 'bank_accounts', {
    company_id: companyId,
    bank_name: 'BANCO DEMO',
    alias: 'CUENTA COMPLEMENTARIA',
    account_number: '0000000002',
    clabe: '000000000000000002',
    currency: 'MXN',
    account_id: accounts.get('1101'),
    opening_balance: 0,
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  await insert(db, 'bank_import_profiles', {
    company_id: companyId,
    name: 'Formato CSV genérico (fecha, referencia, descripción, depósito, retiro, saldo)',
    bank_account_id: bankAccountId,
    format: 'csv',
    mapping: JSON.stringify({ date: 0, reference: 1, description: 2, deposit: 3, withdrawal: 4, balance: 5 }),
    date_format: 'DD/MM/YYYY',
    decimal_style: 'mx',
    header_rows: 1,
    sign_convention: 'columns',
    is_default: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  const ccAdmin = await insert(db, 'cost_centers', {
    company_id: companyId,
    code: 'CC-ADM',
    name: 'ADMINISTRACIÓN',
    kind: 'centro',
    responsible: 'Contador Demo',
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  await insert(db, 'cost_centers', {
    company_id: companyId,
    code: 'OB-001',
    name: 'OBRA DEMO 001',
    kind: 'obra',
    responsible: 'Residente Demo',
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  // Mapeo de cuentas del motor (explícito, no por adivinanza).
  await update(db, 'companies', companyId, {
    settings: JSON.stringify({
      sistOrig: '11',
      accountMap: {
        banco: accounts.get('1101'),
        clientes: accounts.get('1102'),
        ivaAcreditable: accounts.get('1103'),
        retencionesPorCobrar: accounts.get('1104'),
        proveedores: accounts.get('2101'),
        impuestosPorPagar: accounts.get('2102'),
        isrPorPagar: accounts.get('2103'),
        imssPorPagar: accounts.get('2104'),
        sueldosPorPagar: accounts.get('2105'),
        ingresos: accounts.get('4101'),
        devoluciones: accounts.get('4102'),
        costo: accounts.get('5101'),
        gastos: accounts.get('6101'),
        sueldos: accounts.get('6103'),
        suspense: accounts.get('1107'),
      },
      diot: { tipoOperacion: '85' },
    }),
  });

  const year = new Date().getFullYear();
  for (let m = 1; m <= 12; m++) {
    await insert(db, 'periods', {
      company_id: companyId,
      year,
      month: m,
      status: 'abierto',
      opened_at: nowISO(),
      created_at: nowISO(),
      updated_at: nowISO(),
    });
  }

  // Regla aprobada de demostración: comisiones bancarias.
  await insert(db, 'accounting_rules', {
    company_id: companyId,
    name: 'Comisiones y gastos bancarios',
    priority: 10,
    is_active: 1,
    conditions: JSON.stringify({ direction: 'pago', descriptionContains: 'COMISION' }),
    actions: JSON.stringify({ debitAccountId: accounts.get('6104'), creditAccountId: accounts.get('1101') }),
    confidence: 90,
    evidence_count: 5,
    source: 'manual',
    approved_by: user.id,
    approved_at: nowISO(),
    uses: 0,
    created_at: nowISO(),
    updated_at: nowISO(),
  });

  // Terceros ficticios.
  for (const tp of [
    { rfc: 'PROV010101AA1', name: 'PROVEEDOR DEMO UNO SA DE CV', kind: 'proveedor' },
    { rfc: 'PROV020202BB2', name: 'SERVICIOS DEMO DOS SA DE CV', kind: 'proveedor' },
    { rfc: 'CLIE010101CC3', name: 'CLIENTE DEMO TRES SA DE CV', kind: 'cliente' },
  ]) {
    await insert(db, 'third_parties', {
      company_id: companyId,
      rfc: tp.rfc,
      name: tp.name,
      kind: tp.kind,
      diot_type: '04',
      is_foreign: 0,
      created_at: nowISO(),
      updated_at: nowISO(),
    });
  }

  return { companyId, orgId, userId: user.id, bankAccountId, bankAccount2Id, accounts, costCenterId: ccAdmin, created: true };
}

export default { seedDemo, DEMO };
