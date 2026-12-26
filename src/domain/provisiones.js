/**
 * Provisiones contables: ingresos, egresos y nómina.
 *
 * Regla central: una provisión reconoce el hecho económico del documento; el
 * pago bancario es otro hecho y se contabiliza aparte contra el pasivo o el
 * activo. Por eso el UUID de una factura puede aparecer en su provisión y en su
 * pago sin que eso sea un duplicado.
 *
 * Lo que NO se hace:
 *  - No se provisiona un complemento de pago (ya es un pago).
 *  - No se toma todo CFDI recibido como gasto: se busca la cuenta por
 *    configuración del proveedor, regla contable o cuenta por omisión, y cuando
 *    se usa la de omisión se advierte para que se revise.
 *  - No se inventan cuotas patronales: el CFDI de nómina no las trae.
 */

import { insert, update } from '../db/index.js';
import { nowISO, json, safeJsonParse, money } from '../core/util.js';
import { resolveAccounts } from './catalogo.js';
import { createPoliza } from './polizas.js';
import { audit } from '../core/storage.js';

const mxn = (cents, fxE4) => Math.round((Number(cents || 0) * Number(fxE4 || 10000)) / 10000);

/** Clasifica el CFDI para saber qué provisión le corresponde. */
export function classifyCfdi(cfdi) {
  const issued = Number(cfdi.is_issued) === 1;
  if (cfdi.estado_sat === 'cancelado') return { kind: 'omitida', reason: 'CFDI cancelado' };
  if (cfdi.type === 'P') return { kind: 'omitida', reason: 'Complemento de pago: es un pago, no una provisión' };
  if (cfdi.type === 'T') return { kind: 'omitida', reason: 'CFDI de traslado: no representa ingreso ni gasto' };
  if (cfdi.type === 'N') return { kind: 'nomina', reason: null };
  // En México una factura RECIBIDA es un CFDI de tipo I emitido por el
  // proveedor (is_issued = 0). El tipo E es una nota de crédito, no un gasto.
  if (issued && cfdi.type === 'I') return { kind: 'ingreso', reason: null };
  if (issued && cfdi.type === 'E') return { kind: 'nota_credito_emitida', reason: null };
  if (!issued && cfdi.type === 'I') return { kind: 'egreso', reason: null };
  if (!issued && cfdi.type === 'E') return { kind: 'nota_credito_recibida', reason: null };
  return { kind: 'omitida', reason: `Tipo ${cfdi.type} sin tratamiento automático` };
}

/** Cuenta de gasto/costo sugerida para un proveedor. */
export async function providerAccount(db, companyId, cfdi, accounts) {
  const tp = await db.get('SELECT * FROM third_parties WHERE company_id = ? AND rfc = ? ORDER BY id LIMIT 1', [companyId, cfdi.rfc_emisor]);
  if (tp?.default_account_id) {
    const acc = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ? AND is_active = 1', [companyId, tp.default_account_id]);
    if (acc) return { account: acc, source: 'proveedor' };
  }
  const rules = await db.all('SELECT * FROM accounting_rules WHERE company_id = ? AND is_active = 1 ORDER BY priority', [companyId]);
  for (const r of rules) {
    const cond = safeJsonParse(r.conditions, {}) || {};
    if (cond.rfc && String(cond.rfc).toUpperCase() === String(cfdi.rfc_emisor).toUpperCase()) {
      const act = safeJsonParse(r.actions, {}) || {};
      if (act.debitAccountId) {
        const acc = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, act.debitAccountId]);
        if (acc) return { account: acc, source: `regla: ${r.name}` };
      }
    }
  }
  const fallback = accounts.gastos || accounts.costo;
  return { account: fallback || null, source: fallback ? 'omision' : 'faltante' };
}

/**
 * Cuenta de ISR retenido. Primero manda el tipo declarado en el tercero; si no
 * está definido se usa la clave de producto como propuesta.
 */
export function cuentaIsrRetenido(cfdi, accounts, tercero = null) {
  const tipo = String(tercero?.isr_retention_type || '').toLowerCase();
  const porTipo = {
    sueldos: () => accounts.isrPorPagarSueldos,
    servicios: () => accounts.isrPorPagarServicios,
    arrendamiento: () => accounts.isrPorPagarArrendamiento,
    otro: () => accounts.isrPorPagarServicios,
  };
  if (porTipo[tipo]) {
    const cuenta = porTipo[tipo]();
    if (cuenta) return cuenta;
  }
  const clave = String(cfdi?.clave_prod_serv || '');
  // 801315xx = servicios de alquiler de inmuebles (arrendamiento).
  if (/^801315/.test(clave)) {
    return accounts.isrPorPagarArrendamiento || accounts.isrPorPagarServicios || accounts.isrPorPagar;
  }
  return accounts.isrPorPagarServicios || accounts.isrPorPagar || accounts.isrPorPagarSueldos;
}

/**
 * Construye la propuesta de póliza de provisión de un CFDI.
 * @returns {Promise<{kind, lines, warnings, confidence, total}>}
 */
export async function buildProvision(db, companyId, cfdi) {
  const { kind, reason } = classifyCfdi(cfdi);
  if (kind === 'omitida') return { kind, skip: true, reason, lines: [], warnings: [reason], confidence: 0, total: 0 };

  const { accounts, missing } = await resolveAccounts(db, companyId);
  // El tipo de retención declarado en el proveedor manda sobre la clave.
  const tercero = cfdi.rfc_emisor
    ? await db.get(
      "SELECT isr_retention_type FROM third_parties WHERE company_id = ? AND rfc = ? AND kind = 'proveedor'",
      [companyId, cfdi.rfc_emisor],
    )
    : null;
  // La clave de producto vive en las partidas del CFDI, no en la cabecera.
  const clave = cfdi.clave_prod_serv
    || (await db.get('SELECT clave_prod_serv FROM cfdi_items WHERE cfdi_id = ? ORDER BY line_no LIMIT 1', [cfdi.id]))?.clave_prod_serv;
  const cfdiConClave = { ...cfdi, clave_prod_serv: clave };
  const warnings = [];
  const lines = [];
  const fx = Number(cfdi.fx_rate_e4 || 10000);
  const base = mxn(Number(cfdi.subtotal) - Number(cfdi.descuento || 0), fx);
  const iva = mxn(cfdi.iva_trasladado, fx);
  const ivaRet = mxn(cfdi.iva_retenido, fx);
  const isrRet = mxn(cfdi.isr_retenido, fx);
  const total = mxn(cfdi.total, fx);
  const esIngreso = kind === 'ingreso' || kind === 'nota_credito_emitida';
  const common = { reference: cfdi.uuid, rfc: esIngreso ? cfdi.rfc_receptor : cfdi.rfc_emisor, cfdi_uuid: cfdi.uuid };
  const push = (account, debit, credit, concept) => {
    if (!account) return;
    if (!debit && !credit) return;
    lines.push({ ...common, account_id: account.id, debit, credit, concept });
  };

  if (kind === 'ingreso' || kind === 'nota_credito_recibida' || kind === 'nota_credito_emitida' || kind === 'egreso') {
    const isIncome = kind === 'ingreso';
    const isExpense = kind === 'egreso';
    let debitAccount = accounts.clientes;
    let creditAccount = accounts.ingresos;

    if (isExpense) {
      const pick = await providerAccount(db, companyId, cfdi, accounts);
      debitAccount = pick.account; // el gasto, costo o activo va al debe
      creditAccount = accounts.proveedores;
      if (pick.source === 'omision') warnings.push(`Se usó la cuenta de omisión ${pick.account?.code} ${pick.account?.name}. Si la factura es un activo o inventario, asígnela al proveedor para que no se repita.`);
      if (pick.source === 'faltante') warnings.push('No hay cuenta de gasto ni de costo configurada.');
    } else if (kind === 'nota_credito_emitida') {
      debitAccount = accounts.devoluciones;
      creditAccount = accounts.clientes;
      if (!accounts.devoluciones) warnings.push('Falta la cuenta de devoluciones y descuentos.');
    } else if (kind === 'nota_credito_recibida') {
      debitAccount = accounts.proveedores;
      creditAccount = accounts.gastos || accounts.costo;
    }

    if (isIncome) {
      push(debitAccount, total, 0, 'Cliente');
      if (ivaRet) push(accounts.retencionesPorCobrar || accounts.impuestosPorPagar, ivaRet, 0, 'IVA retenido por cobrar');
      if (isrRet) push(accounts.retencionesPorCobrar || accounts.impuestosPorPagar, isrRet, 0, 'ISR retenido por cobrar');
      push(accounts.ingresos, 0, base, 'Ingreso');
      push(accounts.ivaTrasladado, 0, iva, 'IVA trasladado');
    } else if (isExpense) {
      push(debitAccount, base, 0, 'Gasto / costo / activo');
      push(accounts.ivaAcreditable, iva, 0, 'IVA acreditable');
      push(accounts.proveedores, 0, total, 'Proveedor');
      if (ivaRet) push(accounts.ivaRetenidoPorPagar || accounts.impuestosPorPagar || accounts.proveedores, 0, ivaRet, 'IVA retenido por pagar');
      if (isrRet) push(cuentaIsrRetenido(cfdiConClave, accounts, tercero) || accounts.proveedores, 0, isrRet, 'ISR retenido por pagar');
    } else if (kind === 'nota_credito_emitida') {
      push(accounts.devoluciones, base, 0, 'Devolución / descuento');
      push(accounts.ivaTrasladado, iva, 0, 'IVA trasladado (devolución)');
      push(accounts.clientes, 0, total, 'Cliente');
    } else if (kind === 'nota_credito_recibida') {
      push(accounts.proveedores, total, 0, 'Proveedor');
      push(accounts.gastos || accounts.costo, 0, base, 'Gasto (devolución)');
      push(accounts.ivaAcreditable, 0, iva, 'IVA acreditable (devolución)');
    }
  }

  if (kind === 'nomina') {
    const nom = safeJsonParse(cfdi.nomina, null);
    if (!nom) {
      return {
        kind,
        skip: true,
        reason: 'El CFDI de nómina no contiene el complemento de nómina legible',
        lines: [],
        warnings: ['No se pudo leer el complemento de nómina del XML.'],
        confidence: 0,
        total: 0,
      };
    }
    const percepciones = Number(nom.totalPercepciones || 0);
    const deducciones = Number(nom.totalDeducciones || 0);
    const otros = Number(nom.totalOtrosPagos || 0);
    const neto = percepciones - deducciones + otros;
    const sumBy = (clave) => (nom.deducciones || []).filter((d) => String(d.clave) === clave).reduce((a, d) => a + Number(d.importe || 0), 0);
    const isr = sumBy('002');
    const imss = sumBy('001');

    push(accounts.sueldos || accounts.gastos, percepciones, 0, 'Sueldos y percepciones');
    push(accounts.isrPorPagarSueldos || accounts.isrPorPagar, 0, isr, 'ISR retenido por sueldos');
    push(accounts.imssPorPagar, 0, imss, 'IMSS (cuota obrera)');
    const otrasDed = deducciones - isr - imss;
    if (otrasDed > 0) push(accounts.impuestosPorPagar || accounts.sueldosPorPagar, 0, otrasDed, 'Otras deducciones');
    push(accounts.sueldosPorPagar || accounts.proveedores, 0, neto, 'Sueldos por pagar');
    if (otros > 0) push(accounts.sueldos || accounts.gastos, otros, 0, 'Otros pagos de nómina');
    warnings.push('Las cuotas patronales (IMSS/Infonavit/RCV) no vienen en el CFDI de nómina: si la empresa las provisiona, capture el importe en una póliza de diario.');
  }

  const debit = lines.reduce((a, l) => a + l.debit, 0);
  const credit = lines.reduce((a, l) => a + l.credit, 0);
  if (debit !== credit) {
    // Diferencia por redondeo de tipo de cambio o por retenciones no mapeadas.
    const diff = debit - credit;
    const tax = accounts.impuestosPorPagar || accounts.suspense;
    if (tax) {
      lines.push({ account_id: tax.id, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, cfdi_uuid: cfdi.uuid, concept: 'Ajuste de provisión' });
      warnings.push(`Se agregó un ajuste de ${money(Math.abs(diff))} para cuadrar la provisión (revise redondeos o retenciones).`);
    } else {
      warnings.push(`La provisión no cuadra por ${money(Math.abs(diff))} y no hay cuenta de impuestos para el ajuste.`);
    }
  }
  if (missing.length) warnings.push(`Cuentas no configuradas: ${missing.join(', ')}.`);

  return {
    kind,
    lines,
    warnings,
    confidence: warnings.length ? 65 : 90,
    total,
    balanced: debit === credit,
    missingAccounts: missing,
  };
}

/** CFDI del periodo con su estado de provisión. */
export async function previewProvisions(db, companyId, { year, month, kinds } = {}) {
  const y = Number(year);
  const m = Number(month);
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${y}-${String(m).padStart(2, '0')}-${last}`;

  const cfdis = await db.all(
    `SELECT * FROM cfdi WHERE company_id = ? AND substr(fecha,1,10) BETWEEN ? AND ? AND estado_sat = 'vigente' ORDER BY fecha`,
    [companyId, from, to],
  );
  const out = [];
  for (const c of cfdis) {
    const cls = classifyCfdi(c);
    if (cls.kind === 'omitida') continue;
    if (kinds && kinds.length && !kinds.includes(cls.kind)) continue;
    // La clave no depende de la clasificación: un CFDI tiene una sola provisión.
    const existing = await db.get('SELECT * FROM provisions WHERE company_id = ? AND dedupe_key = ?', [companyId, `provision:${c.uuid}`]);
    const proposal = await buildProvision(db, companyId, c);
    out.push({
      cfdi_id: c.id,
      uuid: c.uuid,
      fecha: c.fecha,
      kind: cls.kind,
      type: c.type,
      rfc: cls.kind.startsWith('ingreso') ? c.rfc_receptor : c.rfc_emisor,
      nombre: cls.kind.startsWith('ingreso') ? c.nombre_receptor : c.nombre_emisor,
      total: Number(c.total),
      status: existing ? existing.status : proposal.skip ? 'omitida' : proposal.balanced ? 'propuesta' : 'descuadrada',
      provisionId: existing ? existing.id : null,
      warnings: proposal.warnings,
      lines: proposal.lines,
      confidence: proposal.confidence,
    });
  }
  return out;
}

/**
 * Aplica las provisiones del periodo: crea pólizas y registros.
 * `only` limita a ciertos cfdi_id. No duplica: usa dedupe_key.
 */
export async function applyProvisions(db, { companyId, userId, year, month, only, kinds, authorize = false, post = false, ip }) {
  const preview = await previewProvisions(db, companyId, { year, month, kinds });
  const target = only && only.length ? preview.filter((p) => only.includes(Number(p.cfdi_id))) : preview;
  const result = { creadas: 0, omitidas: 0, errores: [], polizas: [] };

  for (const item of target) {
    if (item.provisionId) {
      result.omitidas += 1;
      continue;
    }
    if (!item.lines.length) {
      result.omitidas += 1;
      result.errores.push({ uuid: item.uuid, reason: 'Sin partidas utilizables' });
      continue;
    }
    try {
      const cfdi = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [companyId, item.cfdi_id]);
      const pol = await createPoliza(db, {
        companyId,
        userId,
        type: item.kind === 'ingreso' ? 'I' : 'E',
        date: cfdi.fecha.slice(0, 10),
        concept: `Provisión ${item.kind.replace(/_/g, ' ')} - ${item.nombre || item.rfc || ''} ${cfdi.serie || ''}${cfdi.folio || ''}`.trim().slice(0, 200),
        lines: item.lines,
        source: 'provision',
        originRef: `cfdi:${cfdi.id}`,
        cfdiLinks: [{ cfdi_id: cfdi.id, amount: Number(cfdi.total), relation: 'provision' }],
        ip,
      });
      if (authorize || post) {
        const { changeStatus } = await import('./polizas.js');
        await changeStatus(db, { companyId, userId, polizaId: pol.polizaId, status: 'autorizada', ip });
        if (post) await changeStatus(db, { companyId, userId, polizaId: pol.polizaId, status: 'contabilizada', ip });
      }
      await insert(db, 'provisions', {
        company_id: companyId,
        period_id: (await db.get('SELECT id FROM periods WHERE company_id = ? AND year = ? AND month = ?', [companyId, Number(year), Number(month)]))?.id || null,
        kind: item.kind,
        cfdi_id: cfdi.id,
        poliza_id: pol.polizaId,
        amount: Number(cfdi.total),
        status: 'aplicada',
        dedupe_key: `provision:${cfdi.uuid}`,
        created_by: userId || null,
        created_at: nowISO(),
        updated_at: nowISO(),
      });
      await update(db, 'cfdi', cfdi.id, { estado_contable: 'contabilizada', updated_at: nowISO() });
      result.creadas += 1;
      result.polizas.push({ polizaId: pol.polizaId, number: pol.number, type: pol.type, uuid: cfdi.uuid });
    } catch (e) {
      result.errores.push({ uuid: item.uuid, reason: e.message, details: e.details });
    }
  }
  await audit(db, { companyId, userId, entity: 'provision', entityId: null, action: 'aplicar', after: { creadas: result.creadas, periodo: `${month}/${year}` }, ip });
  return result;
}
