/**
 * E1-e · Expediente Fonacot: créditos por trabajador, descuento y saldo.
 * Lo que se descuenta por nómina se compara contra el saldo para no seguir
 * descontando un crédito ya liquidado.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export async function registrar(db, { companyId, trabajador, curp, numero, institucion = 'FONACOT', descuento, saldo, inicio, estatus = 'activo', notas }) {
  if (!trabajador) throw new Error('Indique el trabajador');
  if (Number(descuento) < 0 || Number(saldo) < 0) throw new Error('Importes no pueden ser negativos');
  const id = await insert(db, 'fonacot_creditos', { company_id: companyId, trabajador, curp: curp || null, numero_credito: numero || null,
    institucion, descuento_mensual: Math.round(Number(descuento) || 0), saldo: Math.round(Number(saldo) || 0), inicio: inicio || null,
    estatus, notas: notas || null, created_at: nowISO(), updated_at: nowISO() });
  return { id };
}

export async function listar(db, companyId) {
  const rows = await db.all('SELECT * FROM fonacot_creditos WHERE company_id = ? ORDER BY estatus, trabajador', [companyId]);
  const activos = rows.filter((r) => r.estatus === 'activo');
  const totalDescuento = activos.reduce((s, r) => s + Number(r.descuento_mensual), 0);
  const totalSaldo = activos.reduce((s, r) => s + Number(r.saldo), 0);
  const avisos = [];
  for (const r of activos) {
    if (Number(r.saldo) === 0) avisos.push(`${r.trabajador}: saldo en cero con estatus activo`);
    else if (Number(r.descuento_mensual) > Number(r.saldo)) avisos.push(`${r.trabajador}: el descuento (${Number(r.descuento_mensual)}) supera el saldo (${Number(r.saldo)}), es su último descuento`);
  }
  return { creditos: rows, totales: { activos: activos.length, descuento_mensual: totalDescuento, saldo: totalSaldo }, avisos };
}

/** Cambia el estatus del crédito: liquidado, suspendido o de nuevo activo. */
export async function cambiarEstatus(db, { companyId, creditoId, estatus }) {
  if (!['activo', 'liquidado', 'suspendido'].includes(estatus)) throw new Error('Estatus no válido');
  const row = await db.get('SELECT * FROM fonacot_creditos WHERE company_id = ? AND id = ?', [companyId, Number(creditoId)]);
  if (!row) throw new Error('Crédito no encontrado');
  const patch = estatus === 'liquidado' ? { estatus, saldo: 0 } : { estatus };
  await db.run('UPDATE fonacot_creditos SET estatus = ?, saldo = ?, updated_at = ? WHERE id = ? AND company_id = ?',
    [patch.estatus, patch.saldo !== undefined ? patch.saldo : Number(row.saldo), nowISO(), row.id, companyId]);
  return { id: row.id, estatus: patch.estatus, saldo: patch.saldo !== undefined ? patch.saldo : Number(row.saldo) };
}
