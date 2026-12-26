/**
 * E1-d · Buzón Tributario (SAT) y Buzón IMSS: bitácora manual de notificaciones
 * con su plazo en días hábiles.
 *
 * Los días inhábiles (fines de semana y el calendario que configura el
 * superadministrador) se descuentan. El plazo corre a partir del día siguiente
 * a la notificación.
 */

import { nowISO } from '../core/util.js';

const ISO = (d) => d.toISOString().slice(0, 10);
const sumarDias = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ISO(d); };

export function diasHabiles(fecha, n, inhabiles = []) {
  const set = new Set(inhabiles.map(String));
  let cursor = fecha;
  let contados = 0;
  let guarda = 0;
  while (contados < n && guarda < 400) {
    cursor = sumarDias(cursor, 1);
    const dow = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (set.has(cursor)) continue;
    contados += 1;
    guarda += 1;
  }
  return cursor;
}

export async function inhabiles(db, companyId) {
  return (await db.all('SELECT fecha FROM dias_inhabiles WHERE company_id = ?', [companyId])).map((r) => r.fecha);
}

export async function registrar(db, { companyId, buzon = 'SAT', fecha, autoridad, tipo, folio, plazoDias = 10, responsable, notas }) {
  if (!fecha) throw new Error('Indique la fecha de la notificación');
  const dias = await inhabiles(db, companyId);
  const vencimiento = diasHabiles(String(fecha).slice(0, 10), Number(plazoDias) || 10, dias);
  const { insert } = await import('../db/index.js');
  const id = await insert(db, 'buzon_notificaciones', { company_id: companyId, buzon, fecha: String(fecha).slice(0, 10), autoridad: autoridad || null,
    tipo: tipo || null, folio: folio || null, plazo_dias: Number(plazoDias) || 10, vencimiento, responsable: responsable || null,
    estado: 'pendiente', notas: notas || null, created_at: nowISO(), updated_at: nowISO() });
  return { id, vencimiento };
}

export async function listar(db, companyId, hoy) {
  const rows = await db.all('SELECT * FROM buzon_notificaciones WHERE company_id = ? ORDER BY vencimiento', [companyId]);
  return rows.map((r) => {
    const dias = Math.floor((new Date(r.vencimiento) - new Date(hoy)) / 86400000);
    const estado = r.estado === 'atendida' ? 'atendida' : dias < 0 ? 'vencida' : dias <= 3 ? 'por_vencer' : 'pendiente';
    return { ...r, dias_restantes: dias, situacion: estado };
  });
}

/** Marca la notificación como atendida, con su acuse o evidencia si la hay. */
export async function atender(db, { companyId, id, userId = null, acuse = null, nota = null, fileId = null }) {
  const row = await db.get('SELECT * FROM buzon_notificaciones WHERE company_id = ? AND id = ?', [companyId, Number(id)]);
  if (!row) throw new Error('Notificación no encontrada');
  const texto = [row.notas, nota ? `Atendida: ${nota}` : null, acuse ? `Acuse: ${acuse}` : null].filter(Boolean).join(' · ');
  await db.run('UPDATE buzon_notificaciones SET estado = ?, notas = ?, evidencia_file_id = COALESCE(?, evidencia_file_id), atendida_at = ?, updated_at = ? WHERE id = ? AND company_id = ?',
    ['atendida', texto, fileId || null, nowISO(), nowISO(), row.id, companyId]);
  return { id: row.id, estado: 'atendida' };
}
