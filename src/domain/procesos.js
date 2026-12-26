/**
 * PROCESAR CONTABILIDAD DEL MES.
 *
 * Ejecuta la secuencia completa a partir del estado de cuenta ya importado y
 * devuelve un informe con lo hecho, lo pendiente y lo que falta capturar.
 * Nada se inventa: si falta un CFDI, una cuenta o un dato, el paso se marca
 * como pendiente y se explica qué se requiere.
 */

import { insert, update } from '../db/index.js';
import { nowISO, monthRange, money } from '../core/util.js';
import { previewProvisions, applyProvisions } from './provisiones.js';
import { suggestMatches, buildProposal, commitProposal, detectInternalTransfers, markInternalTransfers } from './contabilizador.js';
import { balanza as calcBalanza } from './reportes.js';
import { validateCatalogo } from './sat/ce.js';
import { audit } from '../core/storage.js';

const step = (n, name, status, detail) => ({ n, name, status, detail });

export async function procesarMes(db, { companyId, company, userId, year, month, ip, autoCommit = true, minConfidence = 85 }) {
  const y = Number(year);
  const m = Number(month);
  const { from, to } = monthRange(y, m);
  const steps = [];
  const pending = [];

  // 0. Periodo
  let period = await db.get('SELECT * FROM periods WHERE company_id = ? AND year = ? AND month = ?', [companyId, y, m]);
  if (!period) {
    const id = await insert(db, 'periods', { company_id: companyId, year: y, month: m, status: 'abierto', opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO() });
    period = { id, status: 'abierto' };
    steps.push(step(0, 'Apertura de periodo', 'ok', `Se abrió ${String(m).padStart(2, '0')}/${y}`));
  } else if (period.status !== 'abierto') {
    steps.push(step(0, 'Periodo', 'error', `El periodo está ${period.status}; no se procesa.`));
    return { ok: false, steps, pending, error: 'Periodo cerrado' };
  } else {
    steps.push(step(0, 'Periodo', 'ok', `Periodo abierto ${String(m).padStart(2, '0')}/${y}`));
  }

  // 1-2. Bancos del periodo
  const statements = await db.all('SELECT s.*, b.bank_name, b.alias FROM bank_statements s JOIN bank_accounts b ON b.id = s.bank_account_id WHERE s.company_id = ? AND s.year = ? AND s.month = ?', [companyId, y, m]);
  const txs = await db.all('SELECT * FROM bank_transactions WHERE company_id = ? AND date BETWEEN ? AND ?', [companyId, from, to]);
  steps.push(step(1, 'Identificar banco y cuenta', statements.length ? 'ok' : 'pendiente', statements.length ? statements.map((s) => `${s.bank_name} ${s.alias || ''} (${s.row_count} mov.)`).join(', ') : 'No hay estado de cuenta importado en el periodo.'));
  steps.push(step(2, 'Extraer movimientos', txs.length ? 'ok' : 'pendiente', `${txs.length} movimientos en el periodo`));
  if (!txs.length) pending.push({ tipo: 'estado_cuenta', mensaje: 'Importe el estado de cuenta del periodo en Bancos y estados de cuenta.' });

  // 3-7. Documentos
  const count = async (sql, params) => Number((await db.get(sql, params))?.n || 0);
  const emitidos = await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id=? AND is_issued=1 AND type='I' AND substr(fecha,1,10) BETWEEN ? AND ?`, [companyId, from, to]);
  const recibidos = await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id=? AND is_issued=0 AND type='I' AND substr(fecha,1,10) BETWEEN ? AND ?`, [companyId, from, to]);
  const pagos = await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id=? AND type='P' AND substr(fecha,1,10) BETWEEN ? AND ?`, [companyId, from, to]);
  const nomina = await count(`SELECT COUNT(*) n FROM cfdi WHERE company_id=? AND type='N' AND substr(fecha,1,10) BETWEEN ? AND ?`, [companyId, from, to]);
  steps.push(step(3, 'CFDI emitidos', emitidos ? 'ok' : 'aviso', `${emitidos} en el periodo`));
  steps.push(step(4, 'CFDI recibidos', recibidos ? 'ok' : 'aviso', `${recibidos} en el periodo`));
  steps.push(step(5, 'Complementos de pago', pagos ? 'ok' : 'aviso', `${pagos} en el periodo`));
  steps.push(step(6, 'CFDI de nómina', nomina ? 'ok' : 'aviso', `${nomina} en el periodo`));
  steps.push(step(7, 'Registros de nómina', nomina ? 'ok' : 'aviso', nomina ? 'Se usarán los CFDI de nómina' : 'Sin CFDI de nómina en el periodo'));
  if (!emitidos && !recibidos) pending.push({ tipo: 'cfdi', mensaje: 'No hay CFDI del periodo: descárguelos del SAT o impórtelos en el visor.' });

  // 8-9. Catálogo e histórico
  const cat = await validateCatalogo(db, companyId);
  steps.push(step(8, 'Catálogo de cuentas', cat.ok ? 'ok' : 'error', cat.ok ? `${cat.total} cuentas activas` : cat.errors.slice(0, 3).join('; ')));
  if (!cat.ok) pending.push({ tipo: 'catalogo', mensaje: 'Hay cuentas sin código agrupador o con jerarquía inconsistente.' });
  const historicas = await count(`SELECT COUNT(*) n FROM polizas WHERE company_id=? AND status='contabilizada'`, [companyId]);
  steps.push(step(9, 'Pólizas históricas', 'ok', `${historicas} pólizas contabilizadas disponibles para el motor de reglas`));

  // 10-13. Provisiones
  const preview = await previewProvisions(db, companyId, { year: y, month: m });
  const missing = preview.filter((p) => !p.provisionId).length;
  steps.push(step(10, 'Provisiones faltantes', missing ? 'aviso' : 'ok', `${missing} de ${preview.length} documentos sin provisión`));
  // Las provisiones se contabilizan para que la balanza refleje la realidad;
  // siguen siendo reversibles y auditadas. Las que traen advertencias quedan
  // en borrador para revisión.
  const provRes = await applyProvisions(db, { companyId, userId, year: y, month: m, ip, post: true });
  const byKind = (k) => preview.filter((p) => p.kind === k).length;
  steps.push(step(11, 'Provisiones de ingresos', byKind('ingreso') ? 'ok' : 'aviso', `${byKind('ingreso')} documentos; ${provRes.creadas} pólizas creadas en total`));
  steps.push(step(12, 'Provisiones de egresos', byKind('egreso') ? 'ok' : 'aviso', `${byKind('egreso')} documentos`));
  steps.push(step(13, 'Provisiones de nómina', byKind('nomina') ? 'ok' : 'aviso', `${byKind('nomina')} documentos de nómina`));
  if (provRes.errores.length) pending.push({ tipo: 'provisiones', mensaje: `${provRes.errores.length} provisiones no se pudieron crear: ${provRes.errores[0].reason}` });

  // 14-17. Clasificación de movimientos
  const cobros = txs.filter((t) => Number(t.amount) > 0);
  const pagosTx = txs.filter((t) => Number(t.amount) < 0);
  steps.push(step(14, 'Identificar cobros', cobros.length ? 'ok' : 'aviso', `${cobros.length} depósitos por ${money(cobros.reduce((a, t) => a + Number(t.amount), 0))}`));
  steps.push(step(15, 'Identificar pagos', pagosTx.length ? 'ok' : 'aviso', `${pagosTx.length} retiros por ${money(Math.abs(pagosTx.reduce((a, t) => a + Number(t.amount), 0)))}`));

  const pairs = await detectInternalTransfers(db, companyId, { from, to });
  let marked = 0;
  if (pairs.length) marked = await markInternalTransfers(db, { companyId, pairs });
  steps.push(step(16, 'Transferencias', pairs.length ? 'aviso' : 'ok', pairs.length ? `${pairs.length} transferencias entre cuentas propias detectadas (sin efecto contable si comparten cuenta de mayor)` : 'Sin transferencias internas detectadas'));
  steps.push(step(17, 'Movimientos entre cuentas propias', marked ? 'aviso' : 'ok', marked ? `${marked} pares marcados; revíselos antes de contabilizar` : 'Ninguno'));

  // 18-23. Asociación y pólizas
  const markedIds = new Set(pairs.flatMap((pr) => [pr.out.id, pr.in.id]));
  const sinPoliza = txs.filter((t) => !t.poliza_id && !markedIds.has(t.id));
  let asociados = 0;
  let contabilizados = 0;
  const detalle = [];
  for (const tx of sinPoliza) {
    const { candidates } = await suggestMatches(db, companyId, tx.id);
    const best = candidates.find((c) => c.level === 'A');
    const cfdiIds = best ? [best.cfdi_id] : [];
    const amounts = best ? { [best.cfdi_id]: Math.min(best.pending, Math.abs(Number(tx.amount))) } : {};
    if (best) asociados += 1;
    const proposal = await buildProposal(db, companyId, { transactionId: tx.id, cfdiIds, amounts });
    if (autoCommit && proposal.confidence >= minConfidence && proposal.balanced && proposal.lines.length >= 2) {
      try {
        await commitProposal(db, { companyId, userId, proposal, post: true, ip });
        contabilizados += 1;
      } catch (e) {
        detalle.push({ transactionId: tx.id, reason: e.message });
      }
    } else {
      detalle.push({
        transactionId: tx.id,
        date: tx.date,
        description: tx.description,
        amount: tx.amount,
        reason: proposal.lines.length >= 2 ? proposal.warnings[0] || 'Requiere revisión' : 'Sin factura, regla ni historial aplicable',
        confidence: proposal.confidence,
      });
    }
  }
  steps.push(step(18, 'Buscar facturas relacionadas', 'ok', `${asociados} movimientos con coincidencia de nivel A (importe + RFC/nombre/fecha)`));
  const reglas = await count(`SELECT COUNT(*) n FROM accounting_rules WHERE company_id=? AND is_active=1`, [companyId]);
  steps.push(step(19, 'Aplicar reglas contables', reglas ? 'ok' : 'aviso', `${reglas} reglas activas`));
  const cc = await count(`SELECT COUNT(*) n FROM cost_centers WHERE company_id=? AND is_active=1`, [companyId]);
  steps.push(step(20, 'Centros de costos', cc ? 'ok' : 'aviso', cc ? `${cc} centros/obras disponibles` : 'Sin centros de costos configurados; las pólizas se generan sin centro.'));

  const polizasTx = await db.all(
    `SELECT p.type, COUNT(*) n FROM polizas p WHERE p.company_id = ? AND p.date BETWEEN ? AND ? AND p.source='contabilizador' GROUP BY p.type`,
    [companyId, from, to],
  );
  const byType = Object.fromEntries(polizasTx.map((r) => [r.type, Number(r.n)]));
  steps.push(step(21, 'Pólizas de ingresos', byType.I ? 'ok' : 'aviso', `${byType.I || 0} generadas`));
  steps.push(step(22, 'Pólizas de egresos', byType.E ? 'ok' : 'aviso', `${byType.E || 0} generadas`));
  steps.push(step(23, 'Pólizas de diario', byType.D ? 'ok' : 'aviso', `${byType.D || 0} generadas`));

  // 24. Validaciones
  const descuadradas = await db.all(
    `SELECT id, type, number FROM polizas WHERE company_id = ? AND date BETWEEN ? AND ? AND total_debit <> total_credit`,
    [companyId, from, to],
  );
  const sinCuentaCode = await count(
    `SELECT COUNT(*) n FROM accounts WHERE company_id=? AND is_active=1 AND sat_code IS NULL`,
    [companyId],
  );
  steps.push(step(24, 'Validaciones contables', descuadradas.length ? 'error' : 'ok', descuadradas.length ? `${descuadradas.length} pólizas descuadradas` : `Cargos = abonos en todas las pólizas. ${sinCuentaCode} cuentas sin agrupador.`));

  // 25. Conciliación
  const conciliados = await count(`SELECT COUNT(*) n FROM bank_transactions WHERE company_id=? AND date BETWEEN ? AND ? AND status='conciliado'`, [companyId, from, to]);
  for (const s of statements) {
    const movs = await db.all('SELECT * FROM bank_transactions WHERE statement_id = ?', [s.id]);
    const ledger = movs.reduce((a, t) => a + Number(t.amount), 0);
    const conc = {
      bank_balance: Number(s.closing_balance || 0),
      ledger_balance: ledger,
      difference: Number(s.closing_balance || 0) - ledger - Number(s.opening_balance || 0),
      unmatched_count: movs.filter((t) => !t.poliza_id).length,
    };
    const existing = await db.get('SELECT id FROM bank_reconciliations WHERE company_id = ? AND bank_account_id = ? AND year = ? AND month = ?', [companyId, s.bank_account_id, y, m]);
    const data = {
      company_id: companyId,
      bank_account_id: s.bank_account_id,
      year: y,
      month: m,
      statement_id: s.id,
      ledger_balance: conc.ledger_balance,
      bank_balance: conc.bank_balance,
      difference: conc.difference,
      unmatched_count: conc.unmatched_count,
      status: conc.unmatched_count === 0 && conc.difference === 0 ? 'conciliado' : 'con_diferencias',
      updated_at: nowISO(),
      created_at: nowISO(),
    };
    if (existing) await update(db, 'bank_reconciliations', existing.id, data);
    else await insert(db, 'bank_reconciliations', data);
  }
  steps.push(step(25, 'Preparar conciliación bancaria', statements.length ? 'ok' : 'pendiente', statements.length ? `${statements.length} cuenta(s) preparadas; ${conciliados} movimientos ya conciliados` : 'Sin estados de cuenta'));

  // 26. Balanza preliminar
  const bal = await calcBalanza(db, companyId, { from, to });
  steps.push(step(26, 'Balanza preliminar', bal.balanced ? 'ok' : 'error', `Cargos ${money(bal.totals.debit)} / Abonos ${money(bal.totals.credit)}; ${bal.rows.length} cuentas con movimiento`));

  // 27. Pendientes
  const sinIdentificar = await count(
    `SELECT COUNT(*) n FROM bank_transactions WHERE company_id=? AND date BETWEEN ? AND ? AND poliza_id IS NULL AND is_internal_transfer = 0`,
    [companyId, from, to],
  );
  steps.push(step(27, 'Operaciones pendientes de revisión', sinIdentificar ? 'aviso' : 'ok', `${sinIdentificar} movimientos sin póliza`));
  if (sinIdentificar) pending.push({ tipo: 'movimientos', mensaje: `${sinIdentificar} movimientos bancarios requieren revisión en el Contabilizador.` });

  await audit(db, { companyId, userId, entity: 'proceso', entityId: `${y}-${m}`, action: 'procesar_mes', after: { contabilizados, pendientes: pending.length }, ip });

  return {
    ok: true,
    periodo: `${String(m).padStart(2, '0')}/${y}`,
    steps,
    pending,
    resumen: {
      movimientos: txs.length,
      cobros: cobros.length,
      pagos: pagosTx.length,
      asociados,
      contabilizados,
      provisiones: provRes.creadas,
      polizas: Object.values(byType).reduce((a, b) => a + b, 0),
      pendientes: sinIdentificar,
      balanza: { cargos: bal.totals.debit, abonos: bal.totals.credit, cuadra: bal.balanced },
    },
    detalle,
  };
}
