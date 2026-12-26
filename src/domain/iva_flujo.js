/**
 * Punto 2 · IVA en flujo de efectivo (LIVA art. 1o.-B y 5o.-D).
 *
 * Regla: una factura PPD no causa el IVA al emitirse; lo causa cuando se cobra
 * o se paga. Por eso:
 *   - Factura recibida PPD: el IVA va a 119.01 (acreditable pendiente de pago).
 *   - Al pagar (todo o en parte): el IVA que corresponde al pago se traspasa
 *     de 119.01 a 118.01 (acreditable pagado).
 *   - Factura emitida PPD: el IVA va a 209.01 (trasladado por cobrar); al
 *     cobrar se traspasa a 208.01 (trasladado cobrado).
 *   - Factura PUE: el IVA va directo a 118.01 / 208.01.
 *   - Retenciones: el IVA que yo retengo a mis proveedores va a 216.10; el ISR
 *     según el tipo (216.04 servicios, 216.03 arrendamiento, 216.12 otros).
 *     Lo que ME retienen mis clientes va en cuentas propias (113.08 / 113.02).
 *
 * Todo se calcula en centavos y se redondea al centavo más cercano; la
 * proporción del pago se toma sobre el total de la factura (base + IVA).
 */

import { nowISO, toCents } from '../core/util.js';
import { createPoliza } from './polizas.js';
import { providerAccount } from './provisiones.js';
import { createAccount } from './catalogo.js';

/** Cuentas del esquema de flujo, por código de agrupador del SAT. */
export const CUENTAS_IVA = {
  acreditablePagado: '118.01',
  acreditablePendiente: '119.01',
  trasladadoCobrado: '208.01',
  trasladadoPorCobrar: '209.01',
  retencionesTercerosIva: '216.10', // Impuestos retenidos de IVA
  isrServicios: '216.04',
  isrArrendamiento: '216.03',
  isrOtros: '216.12',
  retencionesClientesIva: '113.08', // Otros impuestos a favor
  retencionesClientesIsr: '113.02', // ISR a favor
  clientes: '105.01',
  proveedores: '201.01',
  banco: '102.01',
  // Las cuentas de gasto y de ingreso NO las decide este módulo: el gasto sale
  // del Contabilizador (regla del proveedor) y el ingreso de la tasa del CFDI.
  gastoSugerido: '601.84', // Otros gastos generales (nunca 601.01, que es sueldos)
  ingresoTasaGeneral: '401.01',
  ingresoTasaCero: '401.04',
  ingresoExento: '401.07',
};

/** Nombre oficial que debe tener cada código (prueba anti-regresión). */
export const NOMBRES_IVA = {
  '118.01': 'IVA acreditable pagado',
  '119.01': 'IVA pendiente de pago',
  '208.01': 'IVA trasladado cobrado',
  '209.01': 'IVA trasladado no cobrado',
  '216.10': 'Impuestos retenidos de IVA',
  '216.03': 'Impuestos retenidos de ISR por arrendamiento',
  '216.04': 'Impuestos retenidos de ISR por servicios profesionales',
  '216.12': 'Otras impuestos retenidos',
  '113.08': 'Otros impuestos a favor',
  '113.02': 'ISR a favor',
  '105.01': 'Clientes nacionales',
  '201.01': 'Proveedores nacionales',
  '102.01': 'Bancos nacionales',
  '601.84': 'Otros gastos generales',
  '401.01': 'Ventas y/o servicios gravados a la tasa general',
  '401.04': 'Ventas y/o servicios gravados al 0%',
  '401.07': 'Ventas y/o servicios exentos',
  '601.01': 'Sueldos y salarios',
};

const r2 = (n) => Math.round(Number(n) / 100) * 100;

/** Busca las cuentas por agrupador; si falta alguna, lo dice y no calcula. */
export async function cuentasFlujo(db, companyId) {
  const faltan = [];
  const map = {};
  // Tipo con el que se puede sustituir una cuenta que no está en el catálogo
  // (sólo para gasto, ingreso y banco, que no tienen un código único).
  const porTipo = { banco: 'activo', ingresos: 'ingresos', gastos: 'gastos' };
  const mapaEmpresa = await (async () => {
    const c = await db.get('SELECT settings FROM companies WHERE id = ?', [companyId]);
    try { return (c?.settings ? JSON.parse(c.settings) : {}).accountMap || {}; } catch { return {}; }
  })();
  for (const [clave, agrup] of Object.entries(CUENTAS_IVA)) {
    if (mapaEmpresa[clave]) {
      const porId = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, Number(mapaEmpresa[clave])]);
      if (porId) { map[clave] = porId; continue; }
    }
    const row = await db.get(
      'SELECT * FROM accounts WHERE company_id = ? AND sat_code = ? AND is_postable = 1 ORDER BY id LIMIT 1',
      [companyId, agrup],
    );
    if (row) { map[clave] = row; continue; }
    if (porTipo[clave]) {
      const alt = await db.get(
        'SELECT * FROM accounts WHERE company_id = ? AND type = ? AND is_postable = 1 ORDER BY code LIMIT 1',
        [companyId, porTipo[clave]],
      );
      if (alt) { map[clave] = alt; continue; }
    }
    faltan.push(`${agrup} (${clave})`);
  }
  if (faltan.length) {
    const e = new Error(`Faltan cuentas del flujo de efectivo en el catálogo: ${faltan.join(', ')}. Sin ellas no se calcula el IVA.`);
    e.status = 422;
    throw e;
  }
  return map;
}

/** IVA que corresponde a un pago: proporción del total de la factura. */
export function ivaDelPago({ ivaTotal, total, monto }) {
  if (!total) return 0;
  return r2((Number(ivaTotal) * Number(monto)) / Number(total));
}

/** Cuenta de ISR retenido según el tipo; si no se sabe, avisa. */
export function cuentaIsr(acc, tipo) {
  const t = String(tipo || '').toLowerCase();
  if (/servicio|honorario|profesional/.test(t)) return { cuenta: acc.isrServicios, aviso: null };
  if (/arrendamiento/.test(t)) return { cuenta: acc.isrArrendamiento, aviso: null };
  if (/otro|otra/.test(t)) return { cuenta: acc.isrOtros, aviso: null };
  return {
    cuenta: acc.isrOtros,
    aviso: 'No se determinó el tipo de retención de ISR: se usó 216.12 (otras). Elija el tipo en el proveedor o cambie la cuenta en el borrador.',
  };
}

const linea = (acc, debit, credit, concept) => ({ account_id: acc.id, debit, credit, concept, reference: null });

/** Cuenta de ingreso según la tasa del CFDI (tasa general, 0% o exento). */
export function claveIngresoPorTasa(cfdi) {
  if (Number(cfdi.iva_trasladado || 0) > 0) return 'ingresoTasaGeneral';
  // objeto_imp 02 = sí objeto y no exento: tasa 0%. Si no, exento.
  const objeto = String(cfdi.objeto_imp || '');
  if (objeto === '02') return 'ingresoTasaCero';
  if (objeto === '01' || objeto === '03' || objeto === '04') return 'ingresoExento';
  return Number(cfdi.exento || 0) > 0 ? 'ingresoExento' : 'ingresoTasaCero';
}

/**
 * Auxiliar del tercero: subcuenta de clientes (105.01) o proveedores (201.01)
 * con el RFC en el nombre. Si no existe se crea; si el catálogo no la permite,
 * se usa la cuenta general y se avisa.
 */
export async function cuentaTercero(db, companyId, { kind, rfc, nombre }) {
  const general = kind === 'proveedor' ? '201.01' : '105.01';
  // La cuenta madre es la de menor código (nivel 1), no un auxiliar ya creado.
  const padre = await db.get(
    'SELECT * FROM accounts WHERE company_id = ? AND sat_code = ? AND is_postable = 1 ORDER BY LENGTH(code), id LIMIT 1',
    [companyId, general],
  );
  if (!padre) {
    const e = new Error(`Falta la cuenta ${general} para el auxiliar del tercero.`);
    e.status = 422;
    throw e;
  }
  const existente = await db.get(
    "SELECT * FROM accounts WHERE company_id = ? AND parent_id = ? AND name LIKE ? ORDER BY id LIMIT 1",
    [companyId, padre.id, `%${rfc}%`],
  );
  if (existente) return { cuenta: existente, aviso: null };
  // La máscara manda: el auxiliar se crea al segundo nivel (bajo la cuenta de
  // nivel 1), que es donde el código admite hijos en todas las máscaras.
  const comp = await db.get('SELECT account_mask FROM companies WHERE id = ?', [companyId]);
  const partes = String(comp?.account_mask || '').split('-').filter(Boolean).map(Number);
  const len1 = partes[0] || padre.code.length;
  const len2 = partes[1] || 3; // «4-3-3» son dígitos por nivel, no acumulados
  const raiz = await db.get('SELECT * FROM accounts WHERE company_id = ? AND code = ?', [companyId, padre.code.slice(0, len1)]);
  if (!raiz) {
    return { cuenta: padre, aviso: `No se pudo crear el auxiliar de ${rfc}: falta la cuenta ${padre.code.slice(0, len1)}. Se usó ${padre.code}.` };
  }
  const hijos = await db.get('SELECT COUNT(*) AS n FROM accounts WHERE company_id = ? AND parent_id = ?', [companyId, raiz.id]);
  let n = Number(hijos?.n || 0) + 1;
  let code = `${raiz.code}${String(n).padStart(len2, '0')}`;
  while (await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [companyId, code])) {
    n += 1;
    code = `${raiz.code}${String(n).padStart(len2, '0')}`;
  }
  try {
    const nuevoId = await createAccount(db, {
      companyId,
      code,
      name: `${nombre || 'TERCERO'} (${rfc})`,
      type: raiz.type,
      nature: raiz.nature,
      satCode: general,
    });
    const nueva = await db.get('SELECT * FROM accounts WHERE id = ?', [nuevoId]);
    return { cuenta: nueva, aviso: null };
  } catch (e) {
    return {
      cuenta: padre,
      aviso: `No se pudo crear el auxiliar de ${rfc} (${e.message}). Se usó la cuenta general ${padre.code}.`,
    };
  }
}

/**
 * Provisión de una factura según su método de pago.
 * PPD: IVA a 119.01 / 209.01. PUE: IVA a 118.01 / 208.01.
 */
export async function lineasFactura(db, companyId, cfdi, tipoRetencionIsr = null) {
  const acc = await cuentasFlujo(db, companyId);
  const avisos = [];
  const emitida = Number(cfdi.is_issued) === 1;
  const base = Number(cfdi.subtotal || 0) - Number(cfdi.descuento || 0);
  const iva = Number(cfdi.iva_trasladado || 0);
  const ivaRet = Number(cfdi.iva_retenido || 0);
  const isrRet = Number(cfdi.isr_retenido || 0);
  const total = Number(cfdi.total || 0);
  const ppd = String(cfdi.metodo_pago || 'PUE').toUpperCase() === 'PPD';
  const ivaCta = emitida
    ? (ppd ? acc.trasladadoPorCobrar : acc.trasladadoCobrado)
    : (ppd ? acc.acreditablePendiente : acc.acreditablePagado);

  const lines = [];
  const tercero = emitida
    ? await cuentaTercero(db, companyId, { kind: 'cliente', rfc: cfdi.rfc_receptor, nombre: cfdi.nombre_receptor })
    : await cuentaTercero(db, companyId, { kind: 'proveedor', rfc: cfdi.rfc_emisor, nombre: cfdi.nombre_emisor });
  if (tercero.aviso) avisos.push(tercero.aviso);
  if (emitida) {
    lines.push(linea(tercero.cuenta, total, 0, 'Cliente'));
    if (ivaRet) lines.push(linea(acc.retencionesClientesIva, ivaRet, 0, 'IVA retenido por clientes'));
    if (isrRet) lines.push(linea(acc.retencionesClientesIsr, isrRet, 0, 'ISR retenido por clientes'));
    const ctaIngreso = acc[claveIngresoPorTasa(cfdi)];
    lines.push(linea(ctaIngreso, 0, base, `Ingreso (${ctaIngreso.sat_code})`));
    lines.push(linea(ivaCta, 0, iva, ppd ? 'IVA trasladado por cobrar (PPD)' : 'IVA trasladado'));
  } else {
    // El gasto lo decide el Contabilizador (regla del proveedor); nunca se
    // supone una cuenta: si no hay regla se sugiere 601.84 y se avisa.
    const elegida = await providerAccount(db, companyId, cfdi, acc);
    let ctaGasto = elegida.account;
    if (!ctaGasto || elegida.source === 'omision' || elegida.source === 'faltante') {
      ctaGasto = acc.gastoSugerido;
      avisos.push(`Sin regla para el proveedor ${cfdi.rfc_emisor}: se usó ${acc.gastoSugerido.sat_code} ${acc.gastoSugerido.name}. Asígnela al proveedor para que no se repita.`);
    }
    lines.push(linea(ctaGasto, base, 0, 'Gasto / costo / activo'));
    lines.push(linea(ivaCta, iva, 0, ppd ? 'IVA acreditable pendiente de pago (PPD)' : 'IVA acreditable'));
    lines.push(linea(tercero.cuenta, 0, total, 'Proveedor'));
    if (ivaRet) lines.push(linea(acc.retencionesTercerosIva, 0, ivaRet, 'IVA retenido por pagar (216.10)'));
    if (isrRet) {
      const { cuenta, aviso } = cuentaIsr(acc, cfdi.tipo_retencion_isr || tipoRetencionIsr);
      lines.push(linea(cuenta, 0, isrRet, `ISR retenido por pagar (${cuenta.sat_code})`));
      if (aviso) avisos.push(aviso);
    }
  }
  return { lines, ppd, ivaCta, iva, ivaRet, isrRet, total, base, avisos };
}

/** Póliza (borrador) de la provisión de una factura. */
export async function provisionarFactura(db, { companyId, userId, cfdi, fecha = null, tipoRetencionIsr = null, ip = null }) {
  const { lines, ppd, avisos } = await lineasFactura(db, companyId, cfdi, tipoRetencionIsr);
  const emitida = Number(cfdi.is_issued) === 1;
  const poliza = await createPoliza(db, {
    companyId,
    userId,
    type: emitida ? 'I' : 'E',
    date: fecha || String(cfdi.fecha || '').slice(0, 10) || nowISO().slice(0, 10),
    concept: `${emitida ? 'Ingreso' : 'Gasto'} factura ${cfdi.uuid || ''}${ppd ? ' (PPD, IVA en flujo de efectivo)' : ' (PUE)'}`,
    lines,
    source: 'iva_flujo',
    originRef: `cfdi:${cfdi.id}`,
    ip,
  });
  return { ...poliza, warnings: avisos };
}

/**
 * Pago (total o parcial) de una factura recibida. Traspasa el IVA de 119.01 a
 * 118.01 por la parte pagada y registra retenciones si las hay.
 */
export async function pagarFactura(db, { companyId, userId, cfdi, monto, fecha, retencionIva = 0, retencionIsr = 0, tipoRetencionIsr = null, ip = null }) {
  const acc = await cuentasFlujo(db, companyId);
  const montoN = toCents(monto);
  const total = Number(cfdi.total || 0);
  if (montoN <= 0) throw new Error('El monto del pago debe ser mayor a cero.');
  if (montoN > total) throw new Error('El pago no puede exceder el total de la factura.');
  const ivaProp = ivaDelPago({ ivaTotal: Number(cfdi.iva_trasladado || 0), total, monto: montoN });
  const retIva = toCents(retencionIva);
  const retIsr = toCents(retencionIsr);
  const banco = montoN - retIva - retIsr;
  if (banco < 0) throw new Error('Las retenciones no pueden exceder el monto del pago.');
  const avisos = [];

  const prov = await cuentaTercero(db, companyId, { kind: 'proveedor', rfc: cfdi.rfc_emisor, nombre: cfdi.nombre_emisor });
  if (prov.aviso) avisos.push(prov.aviso);
  const lines = [linea(prov.cuenta, montoN, 0, 'Pago a proveedor')];
  if (retIva) lines.push(linea(acc.retencionesTercerosIva, 0, retIva, 'IVA retenido por pagar (216.10)'));
  if (retIsr) {
    const { cuenta, aviso } = cuentaIsr(acc, cfdi.tipo_retencion_isr || tipoRetencionIsr);
    lines.push(linea(cuenta, 0, retIsr, `ISR retenido por pagar (${cuenta.sat_code})`));
    if (aviso) avisos.push(aviso);
  }
  lines.push(linea(acc.banco || acc.proveedores, 0, banco, 'Banco'));
  // En una PUE el IVA ya se causó al provisionar: no hay nada que traspasar.
  const esPpd = String(cfdi.metodo_pago || 'PUE').toUpperCase() === 'PPD';
  if (esPpd && ivaProp > 0) {
    lines.push(linea(acc.acreditablePagado, ivaProp, 0, 'IVA acreditable del pago'));
    lines.push(linea(acc.acreditablePendiente, 0, ivaProp, 'IVA pendiente que pasa a acreditable'));
  }
  return {
    lines,
    ivaAplicado: ivaProp,
    banco,
    poliza: await createPoliza(db, {
      companyId,
      userId,
      type: 'E',
      date: fecha,
      concept: `Pago factura ${cfdi.uuid || ''} por ${(montoN / 100).toFixed(2)}`,
      lines,
      source: 'iva_flujo',
      originRef: `pago:${cfdi.id}`,
      ip,
    }),
  };
}

/**
 * Cobro (total o parcial) de una factura emitida. Traspasa el IVA de 209.01
 * (por cobrar) a 208.01 (cobrado).
 */
export async function cobrarFactura(db, { companyId, userId, cfdi, monto, fecha, retencionIva = 0, retencionIsr = 0, ip = null }) {
  const acc = await cuentasFlujo(db, companyId);
  const montoN = toCents(monto);
  const total = Number(cfdi.total || 0);
  if (montoN <= 0) throw new Error('El monto del cobro debe ser mayor a cero.');
  if (montoN > total) throw new Error('El cobro no puede exceder el total de la factura.');
  const ivaProp = ivaDelPago({ ivaTotal: Number(cfdi.iva_trasladado || 0), total, monto: montoN });
  const retIva = toCents(retencionIva);
  const retIsr = toCents(retencionIsr);
  const banco = montoN - retIva - retIsr;
  const avisos = [];

  const cli = await cuentaTercero(db, companyId, { kind: 'cliente', rfc: cfdi.rfc_receptor, nombre: cfdi.nombre_receptor });
  const lines = [linea(acc.banco || acc.clientes, banco, 0, 'Banco')];
  if (retIva) lines.push(linea(acc.retencionesClientesIva, retIva, 0, 'IVA retenido por clientes'));
  if (retIsr) lines.push(linea(acc.retencionesClientesIsr, retIsr, 0, 'ISR retenido por clientes'));
  lines.push(linea(cli.cuenta, 0, montoN, 'Cobro a cliente'));
  const esPpd = String(cfdi.metodo_pago || 'PUE').toUpperCase() === 'PPD';
  if (esPpd && ivaProp > 0) {
    lines.push(linea(acc.trasladadoPorCobrar, ivaProp, 0, 'IVA trasladado que pasa a cobrado'));
    lines.push(linea(acc.trasladadoCobrado, 0, ivaProp, 'IVA trasladado cobrado'));
  }
  return {
    lines,
    ivaAplicado: ivaProp,
    banco,
    poliza: await createPoliza(db, {
      companyId,
      userId,
      type: 'I',
      date: fecha,
      concept: `Cobro factura ${cfdi.uuid || ''} por ${(montoN / 100).toFixed(2)}`,
      lines,
      source: 'iva_flujo',
      originRef: `cobro:${cfdi.id}`,
      ip,
    }),
  };
}

/**
 * Reporte de IVA del mes: trasladado cobrado (208.01), acreditable pagado
 * (118.01), retenido a terceros (216.10) y el resultado a cargo o a favor.
 * los mismos movimientos contabilizados que la balanza, así que cuadra con ella.
 */
export async function reporteIvaMes(db, companyId, { year, month }) {
  const mm = String(month).padStart(2, '0');
  const from = `${year}-${mm}-01`;
  const to = `${year}-${mm}-31`;
  const suma = async (agrup) => {
    const r = await db.get(
      `SELECT COALESCE(SUM(l.debit), 0) AS d, COALESCE(SUM(l.credit), 0) AS c
         FROM poliza_lines l
         JOIN polizas p ON p.id = l.poliza_id
         JOIN accounts a ON a.id = l.account_id
        WHERE l.company_id = ? AND a.sat_code = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?`,
      [companyId, agrup, from, to],
    );
    return { d: Number(r.d || 0), c: Number(r.c || 0) };
  };
  const trasladado = await suma(CUENTAS_IVA.trasladadoCobrado);
  const acreditable = await suma(CUENTAS_IVA.acreditablePagado);
  const retenidoTerceros = await suma(CUENTAS_IVA.retencionesTercerosIva);
  const retenidoClientesIva = await suma(CUENTAS_IVA.retencionesClientesIva);
  const retenidoClientesIsr = await suma(CUENTAS_IVA.retencionesClientesIsr);
  const pendientePago = await suma(CUENTAS_IVA.acreditablePendiente);
  const porCobrar = await suma(CUENTAS_IVA.trasladadoPorCobrar);

  const ivaTrasladado = trasladado.c;
  const ivaAcreditable = acreditable.d;
  const ivaRetenidoPorClientes = retenidoClientesIva.d - retenidoClientesIva.c;
  // El retenido a terceros se entera aparte: no reduce el IVA del periodo.
  const ivaRetenidoATerceros = retenidoTerceros.c - retenidoTerceros.d;
  const neto = ivaTrasladado - ivaRetenidoPorClientes - ivaAcreditable;
  return {
    year, month,
    ivaTrasladado,
    ivaAcreditable,
    ivaRetenidoPorClientes,
    ivaRetenidoATerceros,
    isrRetenidoPorClientes: retenidoClientesIsr.d - retenidoClientesIsr.c,
    aCargo: neto > 0 ? neto : 0,
    aFavor: neto < 0 ? -neto : 0,
    // Informativo: lo que sigue en 119.01 / 209.01 (IVA que aún no causa efecto).
    ivaPendienteDePago: pendientePago.d - pendientePago.c,
    ivaPorCobrar: porCobrar.c - porCobrar.d,
    cuadre: {
      trasladadoCobrado: trasladado,
      acreditablePagado: acreditable,
      retenidoATerceros: retenidoTerceros,
      retenidoPorClientes: retenidoClientesIva,
    },
  };
}
