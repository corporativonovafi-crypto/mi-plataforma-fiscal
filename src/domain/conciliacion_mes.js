/**
 * 1.1 · Reporte de conciliación del mes: saldo según banco vs. saldo según
 * libros, partidas en tránsito y cierre del mes. Importes en centavos.
 */

import { resolveAccounts } from './catalogo.js';

const finDeMes = (year, month) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

export async function resumenMes(db, companyId, { bankAccountId, year, month }) {
  const st = await db.get(
    `SELECT * FROM bank_statements WHERE company_id = ? AND bank_account_id = ? AND year = ? AND month = ?
      ORDER BY id DESC LIMIT 1`,
    [companyId, bankAccountId, year, month],
  );
  if (!st) {
    const e = new Error('No hay estado de cuenta importado para ese mes.');
    e.status = 422;
    throw e;
  }
  const hasta = finDeMes(year, month);
  const { accounts } = await resolveAccounts(db, companyId, bankAccountId);
  if (!accounts.banco) {
    const e = new Error('El banco no tiene cuenta contable configurada.');
    e.status = 422;
    throw e;
  }
  const libros = await db.get(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS s FROM poliza_lines l
       JOIN polizas p ON p.id = l.poliza_id
      WHERE l.company_id = ? AND l.account_id = ? AND p.status = 'contabilizada' AND p.date <= ?`,
    [companyId, accounts.banco.id, hasta],
  );
  const movs = await db.all(
    'SELECT * FROM bank_transactions WHERE company_id = ? AND statement_id = ? ORDER BY date, id',
    [companyId, st.id],
  );
  const suma = movs.reduce((s, t) => s + Number(t.amount), 0);
  const saldoBanco = st.closing_balance !== null && st.closing_balance !== undefined
    ? Number(st.closing_balance)
    : Number(st.opening_balance || 0) + suma;
  const transito = movs.filter((t) => !t.poliza_id);
  const montoTransito = transito.reduce((s, t) => s + Number(t.amount), 0);
  return {
    year, month, statementId: st.id, estado: st.status, cerrado: st.status === 'conciliado',
    cerradoAt: st.closed_at || null,
    saldoBanco, saldoLibros: Number(libros.s),
    partidasTransito: transito.map((t) => ({ id: t.id, date: String(t.date).slice(0, 10), description: t.description, amount: Number(t.amount) })),
    montoTransito,
    diferencia: saldoBanco - Number(libros.s),
    movimientos: movs.length,
  };
}

export async function cerrarMes(db, { companyId, userId, bankAccountId, year, month }) {
  const r = await resumenMes(db, companyId, { bankAccountId, year, month });
  if (r.diferencia !== 0) {
    const e = new Error(`No cuadra: la diferencia es de ${(r.diferencia / 100).toFixed(2)}. Registre o asocie las partidas en tránsito antes de cerrar.`);
    e.status = 422;
    throw e;
  }
  await db.run(
    "UPDATE bank_statements SET status = 'conciliado', closed_at = ?, closed_by = ? WHERE company_id = ? AND id = ?",
    [new Date().toISOString(), userId, companyId, r.statementId],
  );
  return { ...r, cerrado: true };
}
