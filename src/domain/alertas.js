/**
 * Alertas que se muestran al iniciar sesión, por RFC: sellos por vencer,
 * opinión negativa, buzón con plazo, PLD por vencer, conciliación pendiente y
 * expediente del mes anterior incompleto. Cada una dice qué hacer y a qué
 * pantalla ir.
 */

import { revisarMes } from './expediente.js';
import { calendario } from './pld.js';

const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

export async function alertasEmpresa(db, companyId, { hoy = new Date().toISOString().slice(0, 10) } = {}) {
  const out = [];
  const limite = (d) => new Date(new Date(hoy).getTime() + d * 86400000).toISOString().slice(0, 10);

  // Sellos por vencer o vencidos
  const sellos = await db.all('SELECT nombre, tipo, fin FROM certificados WHERE company_id = ? AND (fin IS NULL OR fin <= ?)', [companyId, limite(60)]);
  for (const s of sellos) {
    const d = s.fin ? dias(hoy, s.fin) : 0;
    out.push({ tipo: s.fin && d < 0 ? 'error' : 'aviso', texto: `Sello ${s.tipo} ${s.fin && d < 0 ? 'vencido' : `por vencer en ${d} días`}`, detalle: s.nombre || '', vista: 'cumplimiento' });
  }
  // Opiniones negativas del expediente
  const neg = await db.all("SELECT tipo, periodo FROM expediente_docs WHERE company_id = ? AND resultado = 'negativa'", [companyId]);
  for (const n of neg) out.push({ tipo: 'error', texto: `Opinión negativa (${n.tipo}) en ${n.periodo}`, vista: 'expediente' });
  // Buzón con plazo vencido o por vencer
  const bz = await db.all("SELECT folio, autoridad, vencimiento FROM buzon_notificaciones WHERE company_id = ? AND estado <> 'atendida' AND vencimiento <= ?", [companyId, limite(7)]);
  for (const b of bz) {
    const d = b.vencimiento ? dias(hoy, b.vencimiento) : null;
    out.push({ tipo: d !== null && d < 0 ? 'error' : 'aviso', texto: d !== null && d < 0 ? `Notificación del ${b.autoridad} vencida hace ${-d} días` : `Notificación del ${b.autoridad} vence en ${d} días`, detalle: b.folio || '', vista: 'cumplimiento' });
  }
  // Conciliación pendiente
  const conc = await db.get("SELECT COUNT(*) AS n FROM bank_transactions WHERE company_id = ? AND status = 'propuesta'", [companyId]);
  if (Number(conc.n)) out.push({ tipo: 'aviso', texto: `${conc.n} movimientos bancarios con propuesta sin aceptar`, vista: 'bancos' });
  // PLD: aviso del mes anterior sin presentar
  const cfg = await db.get('SELECT actividad FROM pld_config WHERE company_id = ?', [companyId]);
  if (cfg) {
    const [a, m] = String(hoy).slice(0, 7).split('-').map(Number);
    const periodo = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
    try {
      const c = await calendario(db, companyId, periodo);
      if (c.requiere_aviso && !c.presentado) out.push({ tipo: 'aviso', texto: `Aviso PLD de ${periodo} sin presentar (vence ${c.fecha_limite})`, vista: 'pld' });
    } catch { /* sin umbral cargado: no se reclama */ }
  }
  // Expediente del mes anterior incompleto
  const [a2, m2] = String(hoy).slice(0, 7).split('-').map(Number);
  const mes = m2 === 1 ? `${a2 - 1}-12` : `${a2}-${String(m2 - 1).padStart(2, '0')}`;
  const rev = await revisarMes(db, companyId, mes);
  if (!rev.completo && rev.documentos.length) out.push({ tipo: 'aviso', texto: `Expediente de ${mes} incompleto`, detalle: rev.alertas.map((x) => x.detalle).join(' · '), vista: 'expediente' });
  return out;
}
