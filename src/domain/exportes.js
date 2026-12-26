/**
 * Bloque 2 · exportaciones a Excel.
 *  - CFDI completo en seis hojas, armado por lotes para que 5,000 comprobantes
 *    no carguen todo en memoria ni pasen de 30 s.
 *  - Pólizas con sus partidas, incluidas las que no tienen ninguna.
 */

import { writeXlsx } from '../export/xlsx.js';

const LOTE = 500;
const trozos = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const marcadores = (n) => Array(n).fill('?').join(',');

export async function exportarCfdiCompleto(db, companyId, { from = null, to = null } = {}) {
  const where = ['company_id = ?'];
  const params = [companyId];
  if (from) { where.push('substr(fecha,1,10) >= ?'); params.push(from); }
  if (to) { where.push('substr(fecha,1,10) <= ?'); params.push(to); }
  const ids = (await db.all(`SELECT id FROM cfdi WHERE ${where.join(' AND ')} ORDER BY fecha, id`, params)).map((r) => Number(r.id));

  const comprobantes = []; const conceptos = []; const impuestos = []; const pagos = []; const nomina = []; const relacionados = [];
  for (const lote of trozos(ids, LOTE)) {
    const m = marcadores(lote.length);
    const cf = await db.all(
      `SELECT id, uuid, version, type, fecha, serie, folio, metodo_pago, forma_pago, moneda, fx_rate_e4,
              rfc_emisor, nombre_emisor, rfc_receptor, nombre_receptor, subtotal, descuento, iva_trasladado,
              iva_retenido, isr_retenido, total, estado_sat, estado_contable, is_issued
         FROM cfdi WHERE id IN (${m}) ORDER BY fecha, id`, lote);
    for (const c of cf) comprobantes.push([
      c.uuid, c.version, c.type, String(c.fecha || '').slice(0, 10), c.serie || '', c.folio || '',
      c.metodo_pago || '', c.forma_pago || '', c.moneda || '', (c.fx_rate_e4 || 0) / 10000,
      c.rfc_emisor, c.nombre_emisor || '', c.rfc_receptor, c.nombre_receptor || '',
      c.subtotal / 100, (c.descuento || 0) / 100, (c.iva_trasladado || 0) / 100,
      (c.iva_retenido || 0) / 100, (c.isr_retenido || 0) / 100, c.total / 100,
      c.estado_sat || '', c.estado_contable || '', Number(c.is_issued) ? 'Emitido' : 'Recibido',
    ]);
    for (const it of await db.all(
      `SELECT cfdi_id, line_no, clave_prod_serv, descripcion, cantidad, unidad, valor_unitario, importe, descuento, objeto_imp
         FROM cfdi_items WHERE cfdi_id IN (${m}) ORDER BY cfdi_id, line_no`, lote)) {
      conceptos.push([it.cfdi_id, it.line_no, it.clave_prod_serv || '', it.descripcion || '', it.cantidad ?? '',
        it.unidad || '', (it.valor_unitario || 0) / 100, (it.importe || 0) / 100, (it.descuento || 0) / 100, it.objeto_imp || '']);
    }
    for (const t of await db.all(
      `SELECT cfdi_id, scope, tax, factor, rate_e4, base, amount FROM cfdi_taxes WHERE cfdi_id IN (${m}) ORDER BY cfdi_id, id`, lote)) {
      impuestos.push([t.cfdi_id, t.scope, t.tax, t.factor || '', (t.rate_e4 || 0) / 10000, (t.base || 0) / 100, (t.amount || 0) / 100]);
    }
    for (const p of await db.all(
      `SELECT cfdi_id, related_uuid, fecha_pago, monto FROM cfdi_payments WHERE cfdi_id IN (${m}) ORDER BY cfdi_id, id`, lote)) {
      pagos.push([p.cfdi_id, p.related_uuid || '', String(p.fecha_pago || '').slice(0, 10), (p.monto || 0) / 100]);
    }
    for (const r of await db.all(
      `SELECT cfdi_id, relation_type, related_uuid FROM cfdi_relations WHERE cfdi_id IN (${m}) ORDER BY cfdi_id, id`, lote)) {
      relacionados.push([r.cfdi_id, r.relation_type || '', r.related_uuid || '']);
    }
    for (const c of cf) {
      if (c.type === 'N') nomina.push([c.uuid, c.rfc_receptor, c.total / 100]);
    }
  }

  return writeXlsx({
    sheets: [
      { name: 'Comprobantes', freezeHeader: true, autoFilter: true,
        columns: ['UUID', 'Versión', 'Tipo', 'Fecha', 'Serie', 'Folio', 'Método', 'Forma', 'Moneda', 'Tipo de cambio', 'RFC emisor', 'Emisor', 'RFC receptor', 'Receptor', 'Subtotal', 'Descuento', 'IVA trasladado', 'IVA retenido', 'ISR retenido', 'Total', 'Estado SAT', 'Estado contable', 'Sentido'],
        rows: comprobantes },
      { name: 'Conceptos', freezeHeader: true, columns: ['CFDI', 'Renglón', 'Clave', 'Descripción', 'Cantidad', 'Unidad', 'Valor unitario', 'Importe', 'Descuento', 'Objeto'], rows: conceptos },
      { name: 'Impuestos', freezeHeader: true, columns: ['CFDI', 'Ámbito', 'Impuesto', 'Factor', 'Tasa', 'Base', 'Importe'], rows: impuestos },
      { name: 'Pagos', freezeHeader: true, columns: ['CFDI', 'UUID relacionado', 'Fecha de pago', 'Monto'], rows: pagos },
      { name: 'Nómina', freezeHeader: true, columns: ['UUID', 'RFC receptor', 'Total'], rows: nomina },
      { name: 'Relacionados', freezeHeader: true, columns: ['CFDI', 'Tipo', 'UUID relacionado'], rows: relacionados },
    ],
  });
}

export async function exportarEfos(db, companyId) {
  const { cruzar } = await import('./efos.js');
  const r = await cruzar(db, companyId);
  return writeXlsx({
    sheets: [{
      name: 'EFOS 69-69B', freezeHeader: true, autoFilter: true,
      columns: ['UUID', 'Fecha', 'Sentido', 'RFC contraparte', 'Nombre', 'Situación', 'Lista', 'Publicado', 'Total'],
      rows: r.afectados.map((a) => [a.uuid, a.fecha, a.sentido, a.rfc, a.nombre || '', a.situacion, a.lista, a.publicado || '', Number(a.total) / 100]),
    }],
  });
}

export async function exportarPolizas(db, companyId, { year = null, month = null } = {}) {
  const where = ['p.company_id = ?']; const params = [companyId];
  if (year && month) {
    const desde = `${year}-${String(month).padStart(2, '0')}-01`;
    const hasta = new Date(Date.UTC(Number(year), Number(month), 0)).toISOString().slice(0, 10);
    where.push('p.date BETWEEN ? AND ?'); params.push(desde, hasta);
  } else if (year) {
    where.push('p.date BETWEEN ? AND ?'); params.push(`${year}-01-01`, `${year}-12-31`);
  }
  const polizas = await db.all(
    `SELECT p.*, (SELECT COUNT(*) FROM poliza_lines l WHERE l.poliza_id = p.id) AS partidas
       FROM polizas p WHERE ${where.join(' AND ')} ORDER BY p.date, p.id`, params);
  const cabeceras = polizas.map((p) => [
    p.id, `${p.type}-${p.number}`, String(p.date || '').slice(0, 10), p.type, p.number, p.status,
    p.concept || '', p.total_debit / 100, p.total_credit / 100, Number(p.partidas),
  ]);
  const partidas = [];
  if (polizas.length) {
    const ids = polizas.map((p) => Number(p.id));
    for (const lote of trozos(ids, LOTE)) {
      for (const l of await db.all(
        `SELECT l.poliza_id, l.line_no, a.code, a.name, l.concept, l.debit, l.credit
           FROM poliza_lines l JOIN accounts a ON a.id = l.account_id
          WHERE l.poliza_id IN (${marcadores(lote.length)}) ORDER BY l.poliza_id, l.line_no`, lote)) {
        partidas.push([l.poliza_id, l.line_no, l.code, l.name, l.concept || '', l.debit / 100, l.credit / 100]);
      }
    }
  }
  return writeXlsx({
    sheets: [
      { name: 'Pólizas', freezeHeader: true, autoFilter: true, columns: ['ID', 'Póliza', 'Fecha', 'Tipo', 'Número', 'Estado', 'Concepto', 'Debe', 'Haber', 'Partidas'], rows: cabeceras },
      { name: 'Partidas', freezeHeader: true, columns: ['Póliza', 'Renglón', 'Cuenta', 'Nombre', 'Concepto', 'Debe', 'Haber'], rows: partidas },
    ],
  });
}
