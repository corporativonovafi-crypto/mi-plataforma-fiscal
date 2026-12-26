/**
 * Resultado de validación de un CFDI: revisión estructural, no es la validación
 * del XSD del SAT (esa requiere el XSD y se hace en Contabilidad Electrónica).
 *
 * Reglas, cada una con su explicación:
 *  1. UUID con formato 8-4-4-4-12.
 *  2. RFC de emisor y receptor con formato y uno de ellos es el RFC de la empresa.
 *  3. Fecha legible y no posterior a hoy.
 *  4. subtotal − descuento + traslados − retenciones = total (tolerancia 1 centavo).
 *  5. Los conceptos suman el subtotal.
 *  6. Moneda distinta de MXN exige tipo de cambio (si viene en el XML, se revisa aquí).
 *  7. Método de pago PUE exige forma de pago.
 *  8. Estado ante el SAT: vigente o cancelado.
 */

import { cfdiDetail } from './cfdi.js';

const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function validarCfdi(db, companyId, cfdiId, { hoy = new Date().toISOString().slice(0, 10) } = {}) {
  const d = await cfdiDetail(db, companyId, cfdiId);
  if (!d) throw new Error('CFDI no encontrado');
  const empresa = await db.get('SELECT rfc FROM companies WHERE id = ?', [companyId]);
  const revisiones = [];
  const push = (regla, ok, detalle) => revisiones.push({ regla, ok: !!ok, detalle });

  push('UUID', UUID.test(String(d.uuid || '')), String(d.uuid || 'sin UUID'));
  const rfcOk = RFC.test(String(d.rfc_emisor || '')) && RFC.test(String(d.rfc_receptor || ''));
  const esPropio = d.rfc_emisor === empresa.rfc || d.rfc_receptor === empresa.rfc;
  push('RFC', rfcOk && esPropio, rfcOk ? (esPropio ? 'emisor y receptor con formato; uno es de la empresa' : 'ningún RFC es el de la empresa') : 'RFC con formato inválido');
  const fecha = String(d.fecha || '').slice(0, 10);
  const fechaOk = /^\d{4}-\d{2}-\d{2}$/.test(fecha) && fecha <= hoy;
  push('Fecha', fechaOk, fechaOk ? fecha : `fecha inválida o futura: ${d.fecha}`);

  // subtotal − descuento + trasladados − retenidos = total
  const traslados = Number(d.iva_trasladado || 0) + Number(d.ieps_trasladado || 0);
  const retenidos = Number(d.iva_retenido || 0) + Number(d.isr_retenido || 0);
  const esperado = Number(d.subtotal || 0) - Number(d.descuento || 0) + traslados - retenidos;
  const dif = Number(d.total || 0) - esperado;
  push('Importes', Math.abs(dif) <= 1, Math.abs(dif) <= 1
    ? `${(Number(d.subtotal) / 100).toFixed(2)} − ${(Number(d.descuento || 0) / 100).toFixed(2)} + ${(traslados / 100).toFixed(2)} − ${(retenidos / 100).toFixed(2)} = ${(esperado / 100).toFixed(2)}`
    : `el total (${(Number(d.total) / 100).toFixed(2)}) no cuadra con los importes: diferencia ${(dif / 100).toFixed(2)}`);

  if (['I', 'E', 'N', 'T'].includes(d.type)) {
    const suma = d.items.reduce((s, it) => s + Number(it.importe || 0), 0);
    const subtotalOk = d.items.length > 0 && Math.abs(suma - Number(d.subtotal || 0)) <= 1;
    push('Conceptos', subtotalOk, d.items.length === 0 ? 'sin conceptos' : `${d.items.length} conceptos suman ${(suma / 100).toFixed(2)} contra subtotal ${(Number(d.subtotal) / 100).toFixed(2)}`);
  }
  if (String(d.moneda || 'MXN') !== 'MXN') {
    push('Moneda', Number(d.tipo_cambio || 0) > 0, String(d.moneda) + ((Number(d.tipo_cambio || 0) > 0) ? ` con tipo de cambio ${d.tipo_cambio}` : ' sin tipo de cambio'));
  }
  if (d.metodo_pago === 'PUE') push('Método de pago', !!d.forma_pago, d.forma_pago ? `PUE · forma ${d.forma_pago}` : 'PUE sin forma de pago');
  push('Estado SAT', ['vigente', 'cancelado'].includes(String(d.estado_sat || 'vigente')), String(d.estado_sat || 'vigente'));
  if (d.version && String(d.version) !== '4.0') revisiones.push({ regla: 'Versión', ok: true, detalle: `versión ${d.version} (la vigente es 4.0)`, aviso: true });

  const errores = revisiones.filter((r) => !r.ok);
  return { cfdi_id: d.id, uuid: d.uuid, total: d.total, ok: errores.length === 0, errores: errores.length, revisiones };
}
