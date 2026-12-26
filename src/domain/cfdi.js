/**
 * CFDI: lectura de XML, importación individual y por lotes (ZIP),
 * deduplicación por UUID y consulta para el visor.
 *
 * Soporta CFDI 4.0 y 3.3, complemento de pago 2.0 y complemento de nómina 1.2.
 * El parseo ignora los prefijos de espacio de nombres (cfdi:, pago20:, nomina12:)
 * porque cambian entre emisores; se compara por nombre local.
 */

import { parseXml, readZip } from '../export/xlsx.js';
import { insert, update } from '../db/index.js';
import { nowISO, normalizeUuid, safeJsonParse, toCents, isValidUuid } from '../core/util.js';
import { saveFile } from '../core/storage.js';

const local = (n) => (n && n.includes(':') ? n.slice(n.indexOf(':') + 1) : n);
const kids = (node, name) => (node ? node.children.filter((c) => local(c.name) === name) : []);
const kid = (node, name) => kids(node, name)[0] || null;
const textOf = (node) => (node && node.text ? node.text.trim() : '');

function attr(node, name) {
  if (!node || !node.attrs) return undefined;
  if (node.attrs[name] !== undefined) return node.attrs[name];
  for (const k of Object.keys(node.attrs)) if (local(k) === name) return node.attrs[k];
  return undefined;
}

/** Busca el primer descendiente con ese nombre local (recursivo). */
function findDeep(node, name) {
  if (!node) return null;
  if (local(node.name) === name) return node;
  for (const c of node.children) {
    const hit = findDeep(c, name);
    if (hit) return hit;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Parseo                                                              */
/* ------------------------------------------------------------------ */

function parseTaxes(impuestosNode, itemId = null) {
  const out = [];
  if (!impuestosNode) return out;
  for (const scopeNode of kids(impuestosNode, 'Traslados')) {
    for (const t of kids(scopeNode, 'Traslado')) {
      out.push({
        scope: 'traslado',
        tax: attr(t, 'Impuesto') || '',
        factor: attr(t, 'TipoFactor') || null,
        rateE4: attr(t, 'TasaOCuota') ? Math.round(Number(attr(t, 'TasaOCuota')) * 10000) : 0,
        base: toCents(attr(t, 'Base')),
        amount: toCents(attr(t, 'Importe')),
        item_id: itemId,
      });
    }
  }
  for (const scopeNode of kids(impuestosNode, 'Retenciones')) {
    for (const t of kids(scopeNode, 'Retencion')) {
      out.push({
        scope: 'retencion',
        tax: attr(t, 'Impuesto') || '',
        factor: null,
        rateE4: attr(t, 'TasaOCuota') ? Math.round(Number(attr(t, 'TasaOCuota')) * 10000) : 0,
        base: toCents(attr(t, 'Base')),
        amount: toCents(attr(t, 'Importe')),
        item_id: itemId,
      });
    }
  }
  return out;
}

function parseNomina(nominaNode) {
  if (!nominaNode) return null;
  const percepcionesNode = kid(nominaNode, 'Percepciones');
  const deduccionesNode = kid(nominaNode, 'Deducciones');
  const otrosNode = kid(nominaNode, 'OtrosPagos');
  const receptor = kid(nominaNode, 'Receptor');
  const emisor = kid(nominaNode, 'Emisor');

  const percepciones = kids(percepcionesNode, 'Percepcion').map((p) => ({
    clave: attr(p, 'TipoPercepcion'),
    concepto: attr(p, 'Concepto'),
    gravado: toCents(attr(p, 'ImporteGravado')),
    exento: toCents(attr(p, 'ImporteExento')),
  }));
  const deducciones = kids(deduccionesNode, 'Deduccion').map((d) => ({
    clave: attr(d, 'TipoDeduccion'),
    concepto: attr(d, 'Concepto'),
    importe: toCents(attr(d, 'Importe')),
  }));
  const otrosPagos = kids(otrosNode, 'OtroPago').map((o) => ({
    clave: attr(o, 'TipoOtroPago'),
    concepto: attr(o, 'Concepto'),
    importe: toCents(attr(o, 'Importe')),
  }));

  return {
    tipoNomina: attr(nominaNode, 'TipoNomina'),
    fechaPago: attr(nominaNode, 'FechaPago'),
    fechaInicialPago: attr(nominaNode, 'FechaInicialPago'),
    fechaFinalPago: attr(nominaNode, 'FechaFinalPago'),
    numDiasPagados: Number(attr(nominaNode, 'NumDiasPagados') || 0),
    totalPercepciones: toCents(attr(nominaNode, 'TotalPercepciones')),
    totalDeducciones: toCents(attr(nominaNode, 'TotalDeducciones')),
    totalOtrosPagos: toCents(attr(nominaNode, 'TotalOtrosPagos')),
    receptor: receptor
      ? {
          curp: attr(receptor, 'Curp'),
          numEmpleado: attr(receptor, 'NumEmpleado'),
          departamento: attr(receptor, 'Departamento'),
          puesto: attr(receptor, 'Puesto'),
          tipoContrato: attr(receptor, 'TipoContrato'),
          tipoRegimen: attr(receptor, 'TipoRegimen'),
          periodicidad: attr(receptor, 'PeriodicidadPago'),
          salarioDiarioIntegrado: toCents(attr(receptor, 'SalarioDiarioIntegrado')),
        }
      : null,
    emisor: emisor ? { registroPatronal: attr(emisor, 'RegistroPatronal'), rfcPatron: attr(emisor, 'RfcPatronOrigen') } : null,
    percepciones,
    deducciones,
    otrosPagos,
  };
}

/**
 * Convierte un XML en un objeto normalizado.
 * Lanza Error con mensaje claro si no es un CFDI.
 */
export function parseCfdiXml(xmlString) {
  const doc = parseXml(String(xmlString));
  const comprobante = findDeep(doc, 'Comprobante');
  if (!comprobante) throw new Error('El XML no contiene un nodo Comprobante (¿es un CFDI?)');

  const timbre = findDeep(doc, 'TimbreFiscalDigital');
  const uuid = normalizeUuid(attr(timbre, 'UUID') || attr(comprobante, 'UUID'));
  if (!isValidUuid(uuid)) throw new Error('El CFDI no tiene UUID válido (falta TimbreFiscalDigital)');

  const emisorNode = kid(comprobante, 'Emisor');
  const receptorNode = kid(comprobante, 'Receptor');
  const conceptosNode = kid(comprobante, 'Conceptos');
  const impuestosNode = kid(comprobante, 'Impuestos');

  const items = kids(conceptosNode, 'Concepto').map((c, idx) => ({
    line_no: idx + 1,
    clave_prod_serv: attr(c, 'ClaveProdServ'),
    descripcion: attr(c, 'Descripcion'),
    cantidad: Number(attr(c, 'Cantidad') || 0),
    unidad: attr(c, 'Unidad') || attr(c, 'ClaveUnidad'),
    valor_unitario: toCents(attr(c, 'ValorUnitario')),
    importe: toCents(attr(c, 'Importe')),
    descuento: toCents(attr(c, 'Descuento')),
    objeto_imp: attr(c, 'ObjetoImp'),
    taxes: parseTaxes(kid(c, 'Impuestos')),
  }));

  // Impuestos a nivel comprobante (totales). Si no vienen, se suman los conceptos.
  const compTaxes = parseTaxes(impuestosNode);
  const taxes = compTaxes.length ? compTaxes : items.flatMap((i) => i.taxes.map((t) => ({ ...t, item_id: i.line_no })));

  const sum = (scope, tax) => taxes.filter((t) => t.scope === scope && t.tax === tax).reduce((a, b) => a + b.amount, 0);
  const hasCompLevel = compTaxes.length > 0;

  const relations = kids(kid(comprobante, 'CfdiRelacionados'), 'CfdiRelacionado').map((r) => ({
    related_uuid: normalizeUuid(attr(r, 'UUID')),
    relation_type: attr(kid(comprobante, 'CfdiRelacionados'), 'TipoRelacion'),
  }));

  // Complemento de pago 2.0
  const pagosNode = findDeep(doc, 'Pagos');
  const payments = [];
  if (pagosNode) {
    for (const pago of kids(pagosNode, 'Pago')) {
      const fecha = attr(pago, 'FechaPago');
      const forma = attr(pago, 'FormaDePagoP');
      for (const d of kids(pago, 'DoctoRelacionado')) {
        payments.push({
          related_uuid: normalizeUuid(attr(d, 'IdDocumento')),
          fecha_pago: String(fecha || '').slice(0, 10),
          forma_pago: forma,
          monto: toCents(attr(d, 'ImpPagado')),
          num_parcialidad: attr(d, 'NumParcialidad') ? Number(attr(d, 'NumParcialidad')) : null,
          saldo_insoluto: attr(d, 'ImpSaldoInsoluto') !== undefined ? toCents(attr(d, 'ImpSaldoInsoluto')) : null,
          moneda: attr(pago, 'MonedaP') || 'MXN',
        });
      }
    }
  }

  const nomina = parseNomina(findDeep(doc, 'Nomina'));

  return {
    uuid,
    version: attr(comprobante, 'Version') || '4.0',
    type: attr(comprobante, 'TipoDeComprobante') || 'I',
    rfc_emisor: String(attr(emisorNode, 'Rfc') || '').toUpperCase(),
    nombre_emisor: attr(emisorNode, 'Nombre'),
    regimen_emisor: attr(emisorNode, 'RegimenFiscal'),
    rfc_receptor: String(attr(receptorNode, 'Rfc') || '').toUpperCase(),
    nombre_receptor: attr(receptorNode, 'Nombre'),
    uso_cfdi: attr(receptorNode, 'UsoCFDI'),
    fecha: attr(comprobante, 'Fecha'),
    serie: attr(comprobante, 'Serie'),
    folio: attr(comprobante, 'Folio'),
    subtotal: toCents(attr(comprobante, 'SubTotal')),
    descuento: toCents(attr(comprobante, 'Descuento')),
    total: toCents(attr(comprobante, 'Total')),
    moneda: attr(comprobante, 'Moneda') || 'MXN',
    fx_rate_e4: attr(comprobante, 'TipoCambio') ? Math.round(Number(attr(comprobante, 'TipoCambio')) * 10000) : 10000,
    forma_pago: attr(comprobante, 'FormaPago') || null,
    metodo_pago: attr(comprobante, 'MetodoPago') || null,
    tipo_comprobante: attr(comprobante, 'TipoDeComprobante') || null,
    lugar_expedicion: attr(comprobante, 'LugarExpedicion'),
    exportacion: attr(comprobante, 'Exportacion'),
    estado_sat: String(attr(comprobante, 'EstadoComprobante') || '').toLowerCase() === 'cancelado' ? 'cancelado' : 'vigente',
    iva_trasladado: sum('traslado', '002'),
    ieps_trasladado: sum('traslado', '003'),
    isr_retenido: sum('retencion', '001'),
    iva_retenido: sum('retencion', '002'),
    otros_impuestos: 0,
    taxes: hasCompLevel ? taxes : [],
    items,
    relations,
    payments,
    nomina,
    timbre: timbre
      ? {
          fecha_timbrado: attr(timbre, 'FechaTimbrado'),
          rfc_prov_certif: attr(timbre, 'RfcProvCertif'),
          sello_cfd: attr(timbre, 'SelloCFD'),
          no_certificado_sat: attr(timbre, 'NoCertificadoSAT'),
          version: attr(timbre, 'Version'),
        }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Importación                                                         */
/* ------------------------------------------------------------------ */

/** Tipo de retención que sugiere la clave de producto (sólo la primera vez). */
export function retencionSugerida(clave) {
  return /^801315/.test(String(clave || '')) ? 'arrendamiento' : 'servicios';
}

/** Crea o actualiza el tercero asociado al CFDI. */
async function upsertThirdParty(db, companyId, { rfc, name, kind, clave, isrRetenido }) {
  if (!rfc || rfc.length < 12) return null;
  const row = await db.get('SELECT * FROM third_parties WHERE company_id = ? AND rfc = ? AND kind = ?', [companyId, rfc, kind]);
  if (row) {
    const cambios = {};
    if (!row.name && name) cambios.name = name;
    // La heurística sólo propone: nunca sobrescribe lo que el usuario definió.
    if (!row.isr_retention_type && Number(isrRetenido) > 0) {
      cambios.isr_retention_type = retencionSugerida(clave);
      cambios.isr_retention_origin = 'propuesta';
    }
    if (Object.keys(cambios).length) await update(db, 'third_parties', row.id, { ...cambios, updated_at: nowISO() });
    return row.id;
  }
  return insert(db, 'third_parties', {
    company_id: companyId,
    rfc,
    name: name || rfc,
    kind,
    diot_type: '04',
    is_foreign: 0,
    isr_retention_type: Number(isrRetenido) > 0 ? retencionSugerida(clave) : null,
    isr_retention_origin: Number(isrRetenido) > 0 ? 'propuesta' : null,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
}

/** Recalcula el estado de pago de una factura a partir de sus complementos. */
export async function recalcPaymentStatus(db, companyId, facturaUuid) {
  const factura = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND uuid = ?', [companyId, normalizeUuid(facturaUuid)]);
  if (!factura) return null;
  const rows = await db.all(
    `SELECT p.monto AS monto FROM cfdi_payments p
       JOIN cfdi c ON c.id = p.cfdi_id
      WHERE p.company_id = ? AND p.related_uuid = ? AND c.estado_sat = 'vigente'`,
    [companyId, normalizeUuid(facturaUuid)],
  );
  const paid = rows.reduce((a, r) => a + Number(r.monto || 0), 0);
  const total = Number(factura.total || 0);
  const status = paid <= 0 ? 'pendiente' : paid >= total ? 'pagada' : 'parcial';
  await update(db, 'cfdi', factura.id, { paid_amount: paid, payment_status: status, updated_at: nowISO() });
  return { paid, status };
}

/**
 * Importa un XML. Devuelve { status: 'nuevo'|'duplicado'|'error', cfdiId, uuid, message }.
 * Nunca crea dos registros con el mismo UUID: el segundo se reporta como duplicado.
 */
export async function ingestXml(db, { companyId, company, userId, buffer, filename = 'cfdi.xml', source = 'manual', jobId = null }) {
  let parsed;
  try {
    parsed = parseCfdiXml(buffer.toString('utf8'));
  } catch (e) {
    return { status: 'error', uuid: null, message: `${filename}: ${e.message}` };
  }

  // A · Sólo se carga lo que es de la empresa: emisor o receptor (en nómina el
  // patrón es el emisor, así que también queda cubierto).
  const rfcEmpresa = String(company?.rfc || '').toUpperCase();
  const emisor = String(parsed.rfc_emisor || '').toUpperCase();
  const receptor = String(parsed.rfc_receptor || '').toUpperCase();
  if (rfcEmpresa && emisor !== rfcEmpresa && receptor !== rfcEmpresa) {
    return {
      status: 'error',
      uuid: parsed.uuid,
      message: `El CFDI ${String(parsed.uuid).slice(0, 8)} no es de ${rfcEmpresa}: emisor ${emisor}, receptor ${receptor}`,
    };
  }

  const existing = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND uuid = ?', [companyId, parsed.uuid]);
  if (existing) {
    // Se conserva un único registro; se completan documentos faltantes.
    const patch = { updated_at: nowISO() };
    if (!existing.file_id) {
      patch.file_id = await saveFile(db, { companyId, kind: 'xml', name: `${parsed.uuid}.xml`, mime: 'application/xml', data: buffer, userId });
    }
    if (parsed.estado_sat === 'cancelado' && existing.estado_sat !== 'cancelado') patch.estado_sat = 'cancelado';
    await update(db, 'cfdi', existing.id, patch);
    const quien = await db.get(
      `SELECT f.uploaded_by, us.name AS usuario, f.created_at
         FROM files f LEFT JOIN users us ON us.id = f.uploaded_by
        WHERE f.id = ?`,
      [existing.file_id],
    );
    const fecha = quien?.created_at || existing.created_at;
    const usuario = quien?.usuario || 'sin registrar';
    return {
      status: 'duplicado',
      cfdiId: existing.id,
      uuid: parsed.uuid,
      cargado: { fecha, usuario },
      message: `${filename}: el UUID ya existe (cargado el ${String(fecha || '').slice(0, 10)} por ${usuario})`,
    };
  }

  const isIssued = String(company?.rfc || '').toUpperCase() === parsed.rfc_emisor;
  const fileId = await saveFile(db, { companyId, kind: 'xml', name: `${parsed.uuid}.xml`, mime: 'application/xml', data: buffer, userId });

  const cfdiId = await db.tx(async (tx) => {
    const id = await insert(tx, 'cfdi', {
      company_id: companyId,
      uuid: parsed.uuid,
      version: parsed.version,
      type: parsed.type,
      rfc_emisor: parsed.rfc_emisor,
      nombre_emisor: parsed.nombre_emisor,
      rfc_receptor: parsed.rfc_receptor,
      nombre_receptor: parsed.nombre_receptor,
      fecha: parsed.fecha,
      serie: parsed.serie,
      folio: parsed.folio,
      subtotal: parsed.subtotal,
      descuento: parsed.descuento,
      total: parsed.total,
      iva_trasladado: parsed.iva_trasladado,
      isr_retenido: parsed.isr_retenido,
      iva_retenido: parsed.iva_retenido,
      ieps_trasladado: parsed.ieps_trasladado,
      otros_impuestos: parsed.otros_impuestos,
      moneda: parsed.moneda,
      fx_rate_e4: parsed.fx_rate_e4,
      forma_pago: parsed.forma_pago,
      metodo_pago: parsed.metodo_pago,
      uso_cfdi: parsed.uso_cfdi,
      tipo_comprobante: parsed.tipo_comprobante,
      lugar_expedicion: parsed.lugar_expedicion,
      estado_sat: parsed.estado_sat,
      estado_contable: parsed.estado_sat === 'cancelado' ? 'cancelada' : 'sin_contabilizar',
      payment_status: 'pendiente',
      paid_amount: 0,
      file_id: fileId,
      source,
      sat_job_id: jobId,
      is_issued: isIssued ? 1 : 0,
      nomina: parsed.nomina ? JSON.stringify(parsed.nomina) : null,
      created_by: userId || null,
      created_at: nowISO(),
      updated_at: nowISO(),
    });

    let impuestosPorConcepto = 0;
    for (const item of parsed.items) {
      const itemId = await insert(tx, 'cfdi_items', {
        company_id: companyId,
        cfdi_id: id,
        line_no: item.line_no,
        clave_prod_serv: item.clave_prod_serv,
        descripcion: item.descripcion,
        cantidad: item.cantidad,
        unidad: item.unidad,
        valor_unitario: item.valor_unitario,
        importe: item.importe,
        descuento: item.descuento,
        objeto_imp: item.objeto_imp,
        created_at: nowISO(),
      });
      for (const t of item.taxes) {
        impuestosPorConcepto += 1;
        await insert(tx, 'cfdi_taxes', {
          company_id: companyId,
          cfdi_id: id,
          item_id: itemId,
          scope: t.scope,
          tax: t.tax,
          factor: t.factor,
          rate_e4: t.rateE4,
          base: t.base,
          amount: t.amount,
          created_at: nowISO(),
        });
      }
    }
    // Los impuestos a nivel comprobante sólo se guardan si el CFDI no trae el
    // desglose por concepto. Guardar ambos duplicaría las bases y los importes
    // en cualquier suma posterior (DIOT, reportes, contabilidad electrónica).
    for (const t of impuestosPorConcepto ? [] : parsed.taxes) {
      await insert(tx, 'cfdi_taxes', {
        company_id: companyId,
        cfdi_id: id,
        item_id: null,
        scope: t.scope,
        tax: t.tax,
        factor: t.factor,
        rate_e4: t.rateE4,
        base: t.base,
        amount: t.amount,
        created_at: nowISO(),
      });
    }
    for (const r of parsed.relations) {
      await insert(tx, 'cfdi_relations', {
        company_id: companyId,
        cfdi_id: id,
        related_uuid: r.related_uuid,
        relation_type: r.relation_type,
        created_at: nowISO(),
      });
    }
    for (const p of parsed.payments) {
      await insert(tx, 'cfdi_payments', {
        company_id: companyId,
        cfdi_id: id,
        related_uuid: p.related_uuid,
        fecha_pago: p.fecha_pago,
        forma_pago: p.forma_pago,
        monto: p.monto,
        num_parcialidad: p.num_parcialidad,
        saldo_insoluto: p.saldo_insoluto,
        moneda: p.moneda,
        created_at: nowISO(),
      });
    }

    // Terceros: para emitidas el cliente es el receptor; para recibidas el proveedor es el emisor.
    if (isIssued) await upsertThirdParty(tx, companyId, { rfc: parsed.rfc_receptor, name: parsed.nombre_receptor, kind: 'cliente' });
    else await upsertThirdParty(tx, companyId, { rfc: parsed.rfc_emisor, name: parsed.nombre_emisor, kind: 'proveedor', clave: parsed.items?.[0]?.clave_prod_serv, isrRetenido: parsed.isr_retenido });

    return id;
  });

  // Los complementos de pago actualizan a las facturas relacionadas.
  for (const p of parsed.payments) {
    await recalcPaymentStatus(db, companyId, p.related_uuid);
  }

  return { status: 'nuevo', cfdiId, uuid: parsed.uuid, message: `${filename}: importado`, type: parsed.type };
}

/** Importa todos los XML de un ZIP. Devuelve el resumen del lote. */
export async function ingestZip(db, { companyId, company, userId, buffer, filename = 'paquete.zip', source = 'zip' }) {
  let entries;
  try {
    entries = readZip(buffer);
  } catch (e) {
    throw new Error(`No se pudo leer el ZIP: ${e.message}`);
  }
  const summary = { total: 0, nuevos: 0, duplicados: 0, errores: 0, detalles: [] };
  for (const [name, data] of entries) {
    if (!/\.xml$/i.test(name)) continue;
    if (name.startsWith('__MACOSX') || name.includes('/._')) continue;
    if (!data || !data.length) continue;
    summary.total += 1;
    const res = await ingestXml(db, { companyId, company, userId, buffer: data, filename: name, source });
    if (res.status === 'nuevo') summary.nuevos += 1;
    else if (res.status === 'duplicado') summary.duplicados += 1;
    else {
      summary.errores += 1;
      summary.detalles.push(res.message);
    }
  }
  return summary;
}

/** Importa un PDF y lo deja disponible para asociarlo a un CFDI. */
export async function ingestPdf(db, { companyId, userId, buffer, filename }) {
  const fileId = await saveFile(db, { companyId, kind: 'pdf', name: filename, mime: 'application/pdf', data: buffer, userId });
  // Intento de detección del UUID en el texto plano del PDF (no siempre es posible).
  const raw = buffer.toString('latin1');
  const m = /[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i.exec(raw);
  const uuid = m ? normalizeUuid(m[0]) : null;
  return { fileId, uuid, associated: false };
}

/* ------------------------------------------------------------------ */
/* Consulta                                                            */
/* ------------------------------------------------------------------ */

/** Ficha completa de un CFDI para el visor. */
export async function cfdiDetail(db, companyId, cfdiId) {
  const cfdi = await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [companyId, cfdiId]);
  if (!cfdi) return null;
  const items = await db.all('SELECT * FROM cfdi_items WHERE cfdi_id = ? ORDER BY line_no', [cfdiId]);
  const taxes = await db.all('SELECT * FROM cfdi_taxes WHERE cfdi_id = ? ORDER BY scope, tax', [cfdiId]);
  const relations = await db.all('SELECT * FROM cfdi_relations WHERE cfdi_id = ?', [cfdiId]);
  const payments = await db.all('SELECT * FROM cfdi_payments WHERE cfdi_id = ?', [cfdiId]);
  const polizas = await db.all(
    `SELECT p.id, p.type, p.number, p.date, p.concept, p.status, pc.amount, pc.relation
       FROM poliza_cfdi pc JOIN polizas p ON p.id = pc.poliza_id
      WHERE pc.cfdi_id = ? ORDER BY p.date, p.number`,
    [cfdiId],
  );
  const matchedTransactions = await db.all(
    `SELECT t.id, t.date, t.description, t.amount, m.match_type, m.status
       FROM transaction_matches m JOIN bank_transactions t ON t.id = m.transaction_id
      WHERE m.cfdi_id = ?`,
    [cfdiId],
  );
  return {
    ...cfdi,
    nomina: safeJsonParse(cfdi.nomina, null),
    items,
    taxes,
    relations,
    payments,
    polizas,
    transactions: matchedTransactions,
  };
}

/** Lista paginada con filtros para el visor de facturas. */
const ORDEN = {
  fecha: 'c.fecha', uuid: 'c.uuid', total: 'c.total', subtotal: 'c.subtotal', rfc_emisor: 'c.rfc_emisor',
  nombre_emisor: 'c.nombre_emisor', rfc_receptor: 'c.rfc_receptor', nombre_receptor: 'c.nombre_receptor',
  serie: 'c.serie', folio: 'c.folio', metodo_pago: 'c.metodo_pago', forma_pago: 'c.forma_pago', estado_sat: 'c.estado_sat',
};

const COLUMNAS_FILTRO = {
  fecha: 'substr(c.fecha,1,10)', uuid: 'c.uuid', serie: 'c.serie', folio: 'c.folio',
  rfc_emisor: 'c.rfc_emisor', nombre_emisor: 'c.nombre_emisor', rfc_receptor: 'c.rfc_receptor',
  nombre_receptor: 'c.nombre_receptor', total: 'c.total', subtotal: 'c.subtotal',
  tipo_comprobante: 'c.tipo_comprobante', metodo_pago: 'c.metodo_pago', forma_pago: 'c.forma_pago',
  estado_sat: 'c.estado_sat', referencia: 'c.referencia', notas: 'c.notas', responsable: 'c.responsable',
  proceso: 'c.proceso', descripcion: "(SELECT i.descripcion FROM cfdi_items i WHERE i.cfdi_id = c.id ORDER BY i.importe DESC, i.id LIMIT 1)",
};

export async function listCfdi(db, companyId, filters = {}) {
  const where = ['c.company_id = ?'];
  const params = [companyId];
  if (filters.type) {
    where.push('c.type = ?');
    params.push(filters.type);
  }
  if (filters.lado === 'emitidos') where.push('c.is_issued = 1');
  if (filters.lado === 'recibidos') where.push('c.is_issued = 0');
  if (filters.categoria) {
    const mapa = {
      ingresos: "c.type = 'I' AND c.is_issued = 1",
      egresos: "c.type = 'I' AND c.is_issued = 0",
      notas: "c.type = 'E'",
      pagosEmitidos: "c.type = 'P' AND c.is_issued = 1",
      pagosRecibidos: "c.type = 'P' AND c.is_issued = 0",
      nomina: "c.type = 'N'",
      traslado: "c.type = 'T'",
    };
    if (mapa[filters.categoria]) where.push(`(${mapa[filters.categoria]})`);
  }
  if (filters.ref) {
    where.push('(c.referencia LIKE ? OR c.notas LIKE ? OR c.tags LIKE ?)');
    params.push(`%${filters.ref}%`, `%${filters.ref}%`, `%${filters.ref}%`);
  }
  if (filters.asociados === 'si' || filters.asociados === 'no') {
    const existe = `EXISTS (SELECT 1 FROM poliza_cfdi pc WHERE pc.cfdi_id = c.id)
                    OR EXISTS (SELECT 1 FROM poliza_lines pl WHERE pl.company_id = c.company_id AND upper(pl.cfdi_uuid) = upper(c.uuid))`;
    where.push(filters.asociados === 'si' ? `(${existe})` : `NOT (${existe})`);
  }
  if (filters.estado_contable) {
    where.push('c.estado_contable = ?');
    params.push(filters.estado_contable);
  }
  if (filters.estado_sat) {
    where.push('c.estado_sat = ?');
    params.push(filters.estado_sat);
  }
  // Filtro por renglón de encabezado (texto o valor exacto si viene de la lista).
  if (filters.cols) {
    const cols = typeof filters.cols === 'string' ? (() => { try { return JSON.parse(filters.cols); } catch { return {}; } })() : filters.cols;
    for (const [col, val] of Object.entries(cols)) {
      const expr = COLUMNAS_FILTRO[col];
      if (!expr || val === '' || val === null || val === undefined) continue;
      where.push(`CAST(${expr} AS TEXT) LIKE ?`);
      params.push(`%${String(val)}%`);
    }
  }
  const campoFecha = filters.dateField === 'cancelacion' ? 'c.cancel_date' : "substr(c.fecha,1,10)";
  if (filters.from) {
    where.push(`${campoFecha} >= ?`);
    params.push(filters.from);
  }
  if (filters.to) {
    where.push(`${campoFecha} <= ?`);
    params.push(filters.to);
  }
  if (filters.rfc) {
    where.push('(c.rfc_emisor = ? OR c.rfc_receptor = ?)');
    params.push(String(filters.rfc).toUpperCase(), String(filters.rfc).toUpperCase());
  }
  if (filters.text) {
    where.push('(c.nombre_emisor LIKE ? OR c.nombre_receptor LIKE ? OR c.uuid LIKE ? OR c.folio LIKE ? OR c.serie LIKE ?)');
    const t = `%${filters.text}%`;
    params.push(t, t, `%${String(filters.text).toUpperCase()}%`, t, t);
  }
  if (filters.method) {
    where.push('c.metodo_pago = ?');
    params.push(filters.method);
  }
  if (filters.currency) {
    where.push('c.moneda = ?');
    params.push(filters.currency);
  }
  const limit = Math.min(Number(filters.limit) || 50, 500);
  const offset = Number(filters.offset) || 0;
  const sqlWhere = where.join(' AND ');
  const total = await db.get(`SELECT COUNT(*) AS n FROM cfdi c WHERE ${sqlWhere}`, params);
  const rows = await db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM poliza_cfdi pc WHERE pc.cfdi_id = c.id) AS polizas_count,
            (SELECT i.descripcion FROM cfdi_items i WHERE i.cfdi_id = c.id ORDER BY i.importe DESC, i.id LIMIT 1) AS descripcion,
            (SELECT COALESCE(SUM(p.monto), 0) FROM cfdi_payments p WHERE p.cfdi_id = c.id) AS pagos_total
       FROM cfdi c WHERE ${sqlWhere}
      ORDER BY ${ORDEN[filters.orderBy] || 'c.fecha'} ${String(filters.orderDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, c.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  // Pólizas ligadas a cada CFDI, como «T-12» para enlazar desde el visor.
  if (rows.length) {
    const ids = rows.map((r) => Number(r.id));
    const marcas = ids.map(() => '?').join(',');
    const refs = await db.all(
      `SELECT pc.cfdi_id, p.id, p.type, p.number FROM poliza_cfdi pc
         JOIN polizas p ON p.id = pc.poliza_id
        WHERE pc.cfdi_id IN (${marcas}) AND p.status <> 'cancelada' ORDER BY p.id`, ids);
    const porCfdi = new Map();
    for (const r of refs) {
      const k = Number(r.cfdi_id);
      if (!porCfdi.has(k)) porCfdi.set(k, []);
      porCfdi.get(k).push({ id: Number(r.id), ref: `${r.type}-${r.number}` });
    }
    for (const r of rows) r.polizas = porCfdi.get(Number(r.id)) || [];
  }
  return { rows, total: Number(total?.n || 0), limit, offset };
}

export default { parseCfdiXml, ingestXml, ingestZip, ingestPdf, cfdiDetail, listCfdi, recalcPaymentStatus };


/**
 * Contadores por categoría del visor. La clasificación emitido/recibido se hace
 * por el RFC de la empresa activa, no por una bandera de la carga.
 */
export async function contadoresCfdi(db, companyId, rfcEmpresa = null) {
  const rfc = String(rfcEmpresa || '').toUpperCase();
  const filas = await db.all('SELECT type, is_issued, rfc_emisor FROM cfdi WHERE company_id = ?', [companyId]);
  const cuenta = { ingresos: 0, egresos: 0, notas: 0, pagosEmitidos: 0, pagosRecibidos: 0, nomina: 0, traslado: 0 };
  for (const f of filas) {
    const emitido = rfc ? String(f.rfc_emisor || '').toUpperCase() === rfc : Number(f.is_issued) === 1;
    if (f.type === 'I') emitido ? (cuenta.ingresos += 1) : (cuenta.egresos += 1);
    else if (f.type === 'E') cuenta.notas += 1;
    else if (f.type === 'P') emitido ? (cuenta.pagosEmitidos += 1) : (cuenta.pagosRecibidos += 1);
    else if (f.type === 'N') cuenta.nomina += 1;
    else if (f.type === 'T') cuenta.traslado += 1;
  }
  return cuenta;
}

/** B · Conteos del árbol de navegación (recibidos / emitidos por rama). */
export async function arbolCfdi(db, companyId) {
  const filas = await db.all(
    `SELECT CASE WHEN is_issued = 1 THEN 'emitidos' ELSE 'recibidos' END AS lado, type, COUNT(*) AS n
       FROM cfdi WHERE company_id = ? AND estado_sat = 'vigente' GROUP BY 1, 2`, [companyId]);
  const out = { recibidos: { facturas: 0, pagos: 0, nominas: 0, retenciones: 0 },
                emitidos: { facturas: 0, pagos: 0, nominas: 0, retenciones: 0 } };
  for (const f of filas) {
    const rama = f.type === 'I' ? 'facturas' : f.type === 'P' ? 'pagos' : f.type === 'N' ? 'nominas' : f.type === 'R' ? 'retenciones' : null;
    if (rama) out[f.lado][rama] += Number(f.n);
  }
  return out;
}
