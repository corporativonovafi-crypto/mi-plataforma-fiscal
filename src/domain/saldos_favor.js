/**
 * Bloque 4 · Saldos a favor y pagos de lo indebido.
 *
 * El saldo se guarda con su origen (declaración o pago de lo indebido) y su
 * remanente. Cada compensación o devolución lo disminuye; la actualización por
 * inflación lo multiplica por el factor del INPC capturado.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

const IMPUESTOS = ['ISR', 'IVA'];

export async function registrar(db, { companyId, impuesto, ejercicio, monto, origen = 'declaracion', notas }) {
  if (!IMPUESTOS.includes(String(impuesto).toUpperCase())) throw new Error('Impuesto no válido (ISR o IVA)');
  const n = Math.round(Number(monto) || 0);
  if (!(n > 0)) throw new Error('El monto del saldo a favor debe ser mayor a cero');
  const id = await insert(db, 'saldos_favor', { company_id: companyId, impuesto: String(impuesto).toUpperCase(), ejercicio: Number(ejercicio),
    origen, monto: n, remanente: n, notas: notas || null, created_at: nowISO(), updated_at: nowISO() });
  return { id, impuesto: String(impuesto).toUpperCase(), monto: n, remanente: n };
}

export async function aplicar(db, { companyId, saldoId, tipo = 'compensacion', monto, fecha, contra }) {
  const row = await db.get('SELECT * FROM saldos_favor WHERE company_id = ? AND id = ?', [companyId, Number(saldoId)]);
  if (!row) throw new Error('Saldo a favor no encontrado');
  const n = Math.round(Number(monto) || 0);
  if (!(n > 0)) throw new Error('El monto debe ser mayor a cero');
  if (n > Number(row.remanente)) throw new Error(`El monto (${(n / 100).toFixed(2)}) supera el remanente (${(Number(row.remanente) / 100).toFixed(2)})`);
  const nuevo = Number(row.remanente) - n;
  await db.run('UPDATE saldos_favor SET remanente = ?, updated_at = ? WHERE id = ? AND company_id = ?', [nuevo, nowISO(), row.id, companyId]);
  await insert(db, 'saldos_movimientos', { company_id: companyId, saldo_id: row.id, fecha: fecha || nowISO().slice(0, 10), tipo, monto: n, contra: contra || null, created_at: nowISO() });
  return { saldo_id: row.id, tipo, aplicado: n, remanente: nuevo };
}

export async function actualizar(db, { companyId, saldoId, factor, fecha }) {
  const row = await db.get('SELECT * FROM saldos_favor WHERE company_id = ? AND id = ?', [companyId, Number(saldoId)]);
  if (!row) throw new Error('Saldo a favor no encontrado');
  const f = Number(factor);
  if (!(f > 0)) throw new Error('Factor de actualización inválido');
  const nuevo = Math.round(Number(row.remanente) * f);
  const delta = nuevo - Number(row.remanente);
  await db.run('UPDATE saldos_favor SET remanente = ?, updated_at = ? WHERE id = ? AND company_id = ?', [nuevo, nowISO(), row.id, companyId]);
  await insert(db, 'saldos_movimientos', { company_id: companyId, saldo_id: row.id, fecha: fecha || nowISO().slice(0, 10), tipo: 'actualizacion', monto: delta, contra: `factor ${f}`, created_at: nowISO() });
  return { saldo_id: row.id, factor: f, actualizacion: delta, remanente: nuevo };
}

export async function listar(db, companyId) {
  const saldos = await db.all('SELECT * FROM saldos_favor WHERE company_id = ? ORDER BY impuesto, ejercicio, id', [companyId]);
  const movimientos = await db.all('SELECT * FROM saldos_movimientos WHERE company_id = ? ORDER BY id DESC LIMIT 200', [companyId]);
  return { saldos, movimientos, total: saldos.reduce((s, r) => s + Number(r.remanente), 0) };
}

/**
 * Constancia de trabajo con el saldo a favor de un ejercicio, para anexarla a la
 * solicitud de devolución o a la compensación que el contribuyente presenta en
 * su portal. No sustituye el formato oficial ni firma nada.
 */
export async function constanciaSaldo(db, companyId, saldoId) {
  const { renderPdf } = await import('../export/pdf.js');
  const s = await db.get('SELECT * FROM saldos_favor WHERE company_id = ? AND id = ?', [companyId, Number(saldoId)]);
  if (!s) throw new Error('Saldo a favor no encontrado');
  const empresa = await db.get('SELECT legal_name, rfc FROM companies WHERE id = ?', [companyId]);
  const movs = await db.all('SELECT fecha, tipo, monto, contra FROM saldos_movimientos WHERE company_id = ? AND saldo_id = ? ORDER BY id', [companyId, s.id]);
  return renderPdf({
    title: 'Saldo a favor · constancia de trabajo',
    subtitle: `${s.impuesto} ${s.ejercicio} · origen: ${s.origen === 'pago_indebido' ? 'pago de lo indebido' : 'declaración'}`,
    company: empresa.legal_name, rfc: empresa.rfc, period: String(s.ejercicio),
    columns: [{ header: 'Concepto', key: 'c' }, { header: 'Importe', key: 'i', align: 'right' }],
    rows: [['Saldo a favor original', `$${(Number(s.monto) / 100).toFixed(2)}`],
      ...movs.map((m) => [`${m.fecha} · ${m.tipo}${m.contra ? ` (${m.contra})` : ''}`, `$${(Number(m.monto) / 100).toFixed(2)}`]),
      ['Remanente a la fecha', `$${(Number(s.remanente) / 100).toFixed(2)}`]],
    summary: [`Impuesto: ${s.impuesto}`, `Ejercicio: ${s.ejercicio}`, `Remanente: $${(Number(s.remanente) / 100).toFixed(2)}`,
      'La solicitud de devolución o la compensación se presenta por el contribuyente en el portal del SAT; esta constancia es de apoyo.'],
    footerNote: 'Documento de trabajo generado por la plataforma.',
    generatedAt: new Date(),
  });
}
