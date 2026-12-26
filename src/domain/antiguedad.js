/**
 * Punto 7 · Saldos por tercero y antigüedad de saldos.
 *
 * Toma los CFDI vigentes tipo ingreso, descuenta lo pagado o cobrado (pagos
 * registrados, complementos y asociaciones confirmadas) y reparte el saldo en
 * los tramos 0-30, 31-60, 61-90 y más de 90 días contra una fecha de corte.
 * Los importes están en centavos.
 */

import { paymentState } from './contabilizador.js';

const dias = (desde, hasta) => Math.round((new Date(hasta) - new Date(String(desde).slice(0, 10))) / 86400000);

function tramo(d) {
  if (d <= 30) return 'd0_30';
  if (d <= 60) return 'd31_60';
  if (d <= 90) return 'd61_90';
  return 'mas90';
}

export const TRAMOS = ['d0_30', 'd31_60', 'd61_90', 'mas90'];

export async function saldosPorTercero(db, companyId, { al } = {}) {
  const corte = al || new Date().toISOString().slice(0, 10);
  const cfdis = await db.all(
    `SELECT id, uuid, fecha, total, is_issued, type, rfc_emisor, nombre_emisor, rfc_receptor, nombre_receptor
       FROM cfdi WHERE company_id = ? AND estado_sat = 'vigente' AND type = 'I' ORDER BY fecha, id`,
    [companyId],
  );
  const estado = await paymentState(db, companyId, cfdis.map((c) => c.id));
  const terceros = new Map();
  for (const c of cfdis) {
    const st = estado.get(Number(c.id)) || { total: Number(c.total || 0), paid: 0, pending: 0 };
    if (st.pending <= 0) continue;
    const emitida = Number(c.is_issued) === 1;
    const rfc = String(emitida ? c.rfc_receptor : c.rfc_emisor);
    const nombre = emitida ? c.nombre_receptor : c.nombre_emisor;
    const clave = `${emitida ? 'cliente' : 'proveedor'}|${rfc}`;
    const d = dias(c.fecha, corte);
    const b = tramo(d);
    if (!terceros.has(clave)) {
      terceros.set(clave, {
        rfc, nombre, tipo: emitida ? 'cliente' : 'proveedor', documentos: [],
        buckets: { d0_30: 0, d31_60: 0, d61_90: 0, mas90: 0 }, total: 0,
      });
    }
    const t = terceros.get(clave);
    t.documentos.push({ cfdiId: c.id, uuid: c.uuid, fecha: String(c.fecha).slice(0, 10), total: st.total, pagado: st.paid, saldo: st.pending, dias: d, tramo: b });
    t.buckets[b] += st.pending;
    t.total += st.pending;
  }
  const lista = [...terceros.values()].sort((a, b) => b.total - a.total);
  const totales = { d0_30: 0, d31_60: 0, d61_90: 0, mas90: 0, total: 0 };
  for (const t of lista) {
    for (const k of TRAMOS) totales[k] += t.buckets[k];
    totales.total += t.total;
  }
  return { al: corte, terceros: lista, totales };
}

/** Estado de cuenta de un tercero: sus documentos y su saldo a la fecha. */
export async function estadoDeCuenta(db, companyId, { rfc, al } = {}) {
  const r = await saldosPorTercero(db, companyId, { al });
  const docs = r.terceros.filter((t) => t.rfc === rfc);
  return { al: r.al, rfc, documentos: docs.flatMap((t) => t.documentos), total: docs.reduce((s, t) => s + t.total, 0) };
}
