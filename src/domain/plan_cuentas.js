/**
 * Estructura de cuentas tipo CONTPAQi: máscara de niveles, catálogo base y
 * mapeo de cuentas del motor.
 *
 * La máscara define cuántos dígitos tiene cada nivel (4-3-3 = 4 + 3 + 3). El
 * código completo es la concatenación; el padre se deduce por prefijo, así que
 * no puede quedar inconsistente con la jerarquía.
 */

/** Valida y normaliza una máscara: "4-3-3" -> { niveles: [4,3,3], largos: [4,7,10] }. */
export function validarMascara(mask) {
  const texto = String(mask || '').trim();
  if (!/^\d+(-\d+){1,5}$/.test(texto)) {
    throw new Error('La máscara debe tener entre 2 y 6 niveles separados por guion, por ejemplo 4-3-3');
  }
  const niveles = texto.split('-').map((n) => Number(n));
  if (niveles.some((n) => n < 1 || n > 8)) throw new Error('Cada nivel debe tener entre 1 y 8 dígitos');
  if (niveles.reduce((a, b) => a + b, 0) > 24) throw new Error('La máscara no puede superar 24 dígitos en total');
  const largos = [];
  let acumulado = 0;
  for (const n of niveles) {
    acumulado += n;
    largos.push(acumulado);
  }
  return { texto: niveles.join('-'), niveles, largos, max: acumulado };
}

/** Nivel (1..N) de un código, o null si su longitud no corresponde a la máscara. */
export function nivelDeCodigo(mask, code) {
  const { largos } = validarMascara(mask);
  const i = largos.indexOf(String(code || '').length);
  return i === -1 ? null : i + 1;
}

/** Código del padre, deducido por prefijo. null en el primer nivel. */
export function padreDeCodigo(mask, code) {
  const nivel = nivelDeCodigo(mask, code);
  if (!nivel || nivel === 1) return null;
  const { largos } = validarMascara(mask);
  return String(code).slice(0, largos[nivel - 2]);
}

/** Valida un código contra la máscara. */
export function validarCodigo(mask, code) {
  const limpio = String(code || '').trim();
  if (!/^\d+$/.test(limpio)) return { ok: false, error: 'El número de cuenta debe ser numérico' };
  const nivel = nivelDeCodigo(mask, limpio);
  if (!nivel) {
    const { largos } = validarMascara(mask);
    return { ok: false, error: `La cuenta ${limpio} no respeta la máscara ${mask}: se esperan ${largos.join(', ')} dígitos` };
  }
  return { ok: true, nivel };
}

/**
 * Catálogo base estándar mexicano.
 *
 * Los códigos agrupadores se asignan SÓLO en el primer nivel, con los grupos
 * 100-800 que ya están en la semilla. El segundo nivel queda sin agrupador a
 * propósito: no se puede confirmar desde este entorno y la pantalla lo señala.
 * El catálogo oficial completo se carga con el importador del Anexo 24.
 */
export const CATALOGO_BASE = [
  { code: '1100', name: 'ACTIVO CIRCULANTE', type: 'activo', nature: 'D' },
  { code: '1100008', name: 'CAJA', type: 'activo', nature: 'D', map: 'caja', agrup: '101.01' },
  { code: '1100001', name: 'BANCOS', type: 'activo', nature: 'D', map: 'banco', agrup: '102.01' },
  { code: '1100002', name: 'CLIENTES', type: 'activo', nature: 'D', map: 'clientes', agrup: '105.01' },
  { code: '1100009', name: 'DEUDORES DIVERSOS', type: 'activo', nature: 'D', map: 'deudores', agrup: '107.05' },
  { code: '1100010', name: 'PAGOS PROVISIONALES DE ISR', type: 'activo', nature: 'D', map: 'pagosProvisionalesIsr', agrup: '114.01' },
  { code: '1100003', name: 'IVA ACREDITABLE PAGADO', type: 'activo', nature: 'D', map: 'ivaAcreditable', agrup: '118.01' },
  { code: '1100004', name: 'IVA ACREDITABLE PENDIENTE DE PAGAR', type: 'activo', nature: 'D', map: 'ivaAcreditablePendiente', agrup: '119.01' },
  { code: '1100011', name: 'ANTICIPO A PROVEEDORES', type: 'activo', nature: 'D', map: 'anticipoProveedores', agrup: '120.01' },
  { code: '1100005', name: 'RETENCIONES DE IVA POR COBRAR', type: 'activo', nature: 'D', map: 'retencionesPorCobrar', agrup: '113.01' },
  { code: '1100006', name: 'RETENCIONES DE ISR POR COBRAR', type: 'activo', nature: 'D', map: 'isrPorCobrar', agrup: '113.02' },
  { code: '1100007', name: 'INVENTARIOS', type: 'activo', nature: 'D', map: 'inventarios', agrup: '115.01' },
  { code: '1200', name: 'ACTIVO NO CIRCULANTE', type: 'activo', nature: 'D' },
  { code: '1200001', name: 'MOBILIARIO Y EQUIPO DE OFICINA', type: 'activo', nature: 'D', map: 'activoFijo', agrup: '155.01' },
  { code: '1200002', name: 'DEPRECIACIÓN ACUMULADA DE MOBILIARIO Y EQUIPO', type: 'activo', nature: 'A', agrup: '171.04' },
  { code: '2100', name: 'PASIVO CIRCULANTE', type: 'pasivo', nature: 'A' },
  { code: '2100001', name: 'PROVEEDORES', type: 'pasivo', nature: 'A', map: 'proveedores', agrup: '201.01' },
  { code: '2100010', name: 'ACREEDORES DIVERSOS', type: 'pasivo', nature: 'A', map: 'acreedores', agrup: '205.02' },
  { code: '2100011', name: 'ANTICIPOS DE CLIENTES', type: 'pasivo', nature: 'A', map: 'anticipoClientes', agrup: '206.01' },
  { code: '2100002', name: 'IVA TRASLADADO COBRADO', type: 'pasivo', nature: 'A', map: 'ivaTrasladado', agrup: '208.01' },
  { code: '2100003', name: 'IVA TRASLADADO POR COBRAR', type: 'pasivo', nature: 'A', map: 'ivaTrasladadoPorCobrar', agrup: '209.01' },
  { code: '2100012', name: 'IVA POR PAGAR', type: 'pasivo', nature: 'A', map: 'ivaPorPagar', agrup: '213.01' },
  { code: '2100013', name: 'ISR POR PAGAR', type: 'pasivo', nature: 'A', map: 'isrPorPagar', agrup: '213.03' },
  { code: '2100005', name: 'ISR RETENIDO POR SUELDOS Y SALARIOS', type: 'pasivo', nature: 'A', map: 'isrPorPagarSueldos', agrup: '216.01' },
  { code: '2100014', name: 'ISR RETENIDO POR SERVICIOS PROFESIONALES', type: 'pasivo', nature: 'A', map: 'isrPorPagarServicios', agrup: '216.04' },
  { code: '2100015', name: 'ISR RETENIDO POR ARRENDAMIENTO', type: 'pasivo', nature: 'A', map: 'isrPorPagarArrendamiento', agrup: '216.03' },
  { code: '2100004', name: 'IVA RETENIDO POR PAGAR', type: 'pasivo', nature: 'A', map: 'ivaRetenidoPorPagar', agrup: '216.10' },
  { code: '2100016', name: 'RETENCIONES DE IMSS A TRABAJADORES', type: 'pasivo', nature: 'A', map: 'retencionesImss', agrup: '216.11' },
  { code: '2100006', name: 'IMSS POR PAGAR', type: 'pasivo', nature: 'A', map: 'imssPorPagar', agrup: '211.01' },
  { code: '2100017', name: 'PROVISIÓN DE SAR POR PAGAR', type: 'pasivo', nature: 'A', map: 'sarPorPagar', agrup: '211.02' },
  { code: '2100007', name: 'INFONAVIT POR PAGAR', type: 'pasivo', nature: 'A', map: 'infonavitPorPagar', agrup: '211.03' },
  { code: '2100008', name: 'ISN POR PAGAR', type: 'pasivo', nature: 'A', map: 'isnPorPagar', agrup: '213.04' },
  { code: '2100009', name: 'SUELDOS POR PAGAR', type: 'pasivo', nature: 'A', map: 'sueldosPorPagar', agrup: '210.01' },
  { code: '3100', name: 'CAPITAL CONTABLE', type: 'capital', nature: 'A' },
  { code: '3100001', name: 'CAPITAL SOCIAL', type: 'capital', nature: 'A', agrup: '301.01' },
  { code: '3100002', name: 'RESULTADOS ACUMULADOS', type: 'capital', nature: 'A', agrup: '304.01' },
  { code: '4100', name: 'INGRESOS', type: 'ingresos', nature: 'A' },
  { code: '4100001', name: 'INGRESOS POR SERVICIOS', type: 'ingresos', nature: 'A', map: 'ingresos', agrup: '401.01' },
  { code: '4100002', name: 'DEVOLUCIONES Y DESCUENTOS', type: 'ingresos', nature: 'D', map: 'devoluciones', agrup: '402.01' },
  { code: '5100', name: 'COSTOS', type: 'costos', nature: 'D' },
  { code: '5100001', name: 'COSTO DE VENTAS', type: 'costos', nature: 'D', map: 'costo', agrup: '501.01' },
  { code: '6100', name: 'GASTOS', type: 'gastos', nature: 'D' },
  { code: '6100001', name: 'GASTOS ADMINISTRATIVOS', type: 'gastos', nature: 'D', map: 'gastos', agrup: '603.82' },
  { code: '6100002', name: 'GASTOS DE VENTA', type: 'gastos', nature: 'D', agrup: '602.84' },
  { code: '6100003', name: 'SUELDOS Y SALARIOS', type: 'gastos', nature: 'D', map: 'sueldos', agrup: '603.01' },
  { code: '6100004', name: 'CUOTAS PATRONALES', type: 'gastos', nature: 'D', map: 'cuotasPatronales', agrup: '603.26' },
  { code: '7100', name: 'RESULTADO INTEGRAL DE FINANCIAMIENTO', type: 'rif', nature: 'D' },
  { code: '7100002', name: 'COMISIONES BANCARIAS', type: 'rif', nature: 'D', map: 'comisionesBancarias', agrup: '701.10' },
  { code: '7100001', name: 'GASTOS FINANCIEROS', type: 'rif', nature: 'D', agrup: '701.11' },
  { code: '8100', name: 'CUENTAS DE ORDEN', type: 'orden', nature: 'D' },
  { code: '8100001', name: 'ORDEN DEUDORA', type: 'orden', nature: 'D', agrup: '899.01' },
  { code: '8100002', name: 'ORDEN ACREEDORA', type: 'orden', nature: 'A', agrup: '899.02' },
];

/** Ajusta un código base a la máscara de la empresa, nivel por nivel. */
export function ajustarAMascara(mask, codeBase) {
  const { largos } = validarMascara(mask);
  const nivel = nivelDeCodigo('4-3-3', codeBase) || 1;
  const corte = { 1: 4, 2: 7, 3: 10 }[nivel] || codeBase.length;
  const base = String(codeBase).slice(0, corte);
  const objetivo = largos[nivel - 1];
  if (base.length === objetivo) return base;
  if (base.length > objetivo) return base.slice(0, objetivo);
  return base.padEnd(objetivo, '0');
}

/**
 * Cambia la máscara de la empresa. No se permite si ya hay movimientos: los
 * códigos existentes dejarían de ser válidos y la contabilidad quedaría rota.
 */
export async function cambiarMascara(db, { companyId, mask, userId, ip }) {
  const { texto } = validarMascara(mask);
  const usadas = await db.get(
    `SELECT COUNT(*) n FROM poliza_lines l WHERE l.company_id = ?`,
    [companyId],
  );
  if (Number(usadas.n) > 0) {
    const err = new Error('No se puede cambiar la máscara: la empresa ya tiene movimientos contables');
    err.status = 409;
    throw err;
  }
  const cuentas = await db.get('SELECT COUNT(*) n FROM accounts WHERE company_id = ?', [companyId]);
  if (Number(cuentas.n) > 0) {
    const err = new Error('No se puede cambiar la máscara: ya existen cuentas capturadas');
    err.status = 409;
    throw err;
  }
  await db.run('UPDATE companies SET account_mask = ?, updated_at = ? WHERE id = ?', [texto, new Date().toISOString(), companyId]);
  const { audit } = await import('../core/storage.js');
  await audit(db, { companyId, userId, entity: 'company', entityId: companyId, action: 'mascara', after: { mask: texto }, ip });
  return { mask: texto };
}

/**
 * Crea el catálogo base en una empresa.
 * @returns {Promise<{creadas:number, mapeo:object, sinAgrupador:string[]}>}
 */
export async function crearCatalogoBase(db, { companyId, userId, mask = '4-3-3', ip }) {
  const { createAccount, ensureOfficialSatCatalog } = await import('./catalogo.js');
  // Sin el Anexo 24 cargado no se puede validar el agrupador de cada cuenta.
  await ensureOfficialSatCatalog(db);
  const { largos } = validarMascara(mask);
  const creadas = new Map(); // codeBase -> id
  const mapeo = {};
  const sinAgrupador = [];

  for (const c of CATALOGO_BASE) {
    const code = ajustarAMascara(mask, c.code);
    const nivelBase = nivelDeCodigo('4-3-3', c.code) || 1;
    const padreBase = nivelBase > 1 ? c.code.slice(0, { 2: 4, 3: 7 }[nivelBase]) : null;
    const parentId = padreBase ? creadas.get(padreBase) : null;

    const id = await createAccount(db, {
      companyId,
      userId,
      code,
      name: c.name,
      nature: c.nature,
      type: c.type,
      satCode: c.agrup || null,
      parentId,
      isPostable: nivelBase === largos.length || !CATALOGO_BASE.some((x) => x.code.startsWith(c.code) && x.code !== c.code) ? 1 : 0,
      ip,
    });
    creadas.set(c.code, id);
    if (c.map) mapeo[c.map] = id;
    if (!c.agrup) sinAgrupador.push(code);
  }

  // El mapeo del motor se guarda como propuesta: la pantalla lo confirma.
  const { setAccountMap } = await import('./catalogo.js');
  await setAccountMap(db, { companyId, userId, map: mapeo, ip });

  return { creadas: creadas.size, mapeo, sinAgrupador };
}
