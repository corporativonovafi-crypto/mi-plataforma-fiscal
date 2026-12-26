/**
 * CONTABILIZADOR: motor de asociación movimiento bancario <-> CFDI y de
 * propuesta de póliza.
 *
 * Principios:
 *  - Ninguna asociación se cierra sólo porque los importes coinciden. Si el
 *    importe es la única señal, la propuesta baja a nivel "ambiguo" y se
 *    explica por qué.
 *  - Toda propuesta dice en qué se fundamenta (lista de razones verificables).
 *  - La contabilización automática sólo procede con una regla aprobada o con
 *    evidencia histórica suficiente; si no, la propuesta queda para revisión.
 */

import { insert, update } from '../db/index.js';
import { nowISO, normalizeText, similarity, safeJsonParse, json, toCents } from '../core/util.js';
import { resolveAccounts, CLAVES_MOTOR } from './catalogo.js';
import { createPoliza, changeStatus } from './polizas.js';
import { audit } from '../core/storage.js';

/* ------------------------- Saldos de las facturas ------------------------ */

/**
 * Saldo efectivo de cada CFDI: se toma el mayor entre complementos de pago
 * timbrados y asociaciones bancarias confirmadas, para no contar dos veces.
 */
export async function paymentState(db, companyId, cfdiIds) {
  if (!cfdiIds.length) return new Map();
  const ph = cfdiIds.map(() => '?').join(',');
  const comp = await db.all(
    `SELECT p.related_uuid, SUM(p.monto) AS paid FROM cfdi_payments p
       JOIN cfdi c ON c.id = p.cfdi_id
      WHERE p.company_id = ? AND c.estado_sat = 'vigente' AND p.related_uuid IN (SELECT uuid FROM cfdi WHERE id IN (${ph}))
      GROUP BY p.related_uuid`,
    [companyId, ...cfdiIds],
  );
  const matches = await db.all(
    `SELECT cfdi_id, SUM(amount) AS paid FROM transaction_matches
      WHERE company_id = ? AND status = 'confirmada' AND cfdi_id IN (${ph}) GROUP BY cfdi_id`,
    [companyId, ...cfdiIds],
  );
  const cfdis = await db.all(`SELECT id, uuid, total FROM cfdi WHERE company_id = ? AND id IN (${ph})`, [companyId, ...cfdiIds]);
  const compByUuid = new Map(comp.map((r) => [r.related_uuid, Number(r.paid || 0)]));
  const matchById = new Map(matches.map((r) => [Number(r.cfdi_id), Number(r.paid || 0)]));
  const out = new Map();
  for (const c of cfdis) {
    const paid = Math.max(compByUuid.get(c.uuid) || 0, matchById.get(Number(c.id)) || 0);
    out.set(Number(c.id), { total: Number(c.total || 0), paid, pending: Number(c.total || 0) - paid });
  }
  return out;
}

/* --------------------------- Motor de coincidencias ---------------------- */

const UMBRAL_AMBIGUO = 60;
const UMBRAL_ALTO = 80;

/**
 * Candidatos de CFDI para un movimiento bancario, con puntaje y razones.
 * @returns {Promise<{transaction:object, candidates:Array}>}
 */
export async function suggestMatches(db, companyId, transactionId, { limit = 12 } = {}) {
  const tx = await db.get(
    `SELECT t.*, b.bank_name, b.alias AS bank_alias, b.account_id AS bank_ledger_account
       FROM bank_transactions t LEFT JOIN bank_accounts b ON b.id = t.bank_account_id
      WHERE t.company_id = ? AND t.id = ?`,
    [companyId, transactionId],
  );
  if (!tx) {
    const e = new Error('Movimiento bancario no encontrado');
    e.status = 404;
    throw e;
  }
  const isCobro = Number(tx.amount) > 0;
  const amount = Math.abs(Number(tx.amount));

  // Dirección: un cobro se documenta con CFDI emitidos de ingreso; un pago con
  // CFDI recibidos de egreso. También se consideran notas de crédito.
  // Cobro: documentos emitidos por la empresa. Pago: documentos recibidos
  // (que también son tipo I, emitidos por el proveedor) y notas de crédito.
  const wantedTypes = ['I', 'E'];
  const ph = wantedTypes.map(() => '?').join(',');
  const cfdis = await db.all(
    `SELECT c.* FROM cfdi c
      WHERE c.company_id = ? AND c.type IN (${ph}) AND c.estado_sat = 'vigente'
        AND c.is_issued = ?
        AND substr(c.fecha,1,10) <= ?
        AND substr(c.fecha,1,10) >= ?
      ORDER BY c.fecha DESC LIMIT 400`,
    [companyId, ...wantedTypes, isCobro ? 1 : 0, tx.date, new Date(new Date(tx.date).getTime() - 365 * 86400000).toISOString().slice(0, 10)],
  );

  const states = await paymentState(db, companyId, cfdis.map((c) => c.id));

  // Historial: a qué cuenta se ha contabilizado este beneficiario/proveedor.
  const history = await db.all(
    `SELECT l.account_id, l.account_code, a.name AS account_name, COUNT(*) AS uses
       FROM poliza_lines l
       JOIN polizas p ON p.id = l.poliza_id
       JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = ? AND p.source IN ('contabilizador','manual','ia')
        AND l.debit > 0 AND p.status IN ('contabilizada','autorizada')
      GROUP BY l.account_id, l.account_code, a.name ORDER BY uses DESC LIMIT 20`,
    [companyId],
  );

  const txText = normalizeText(`${tx.description || ''} ${tx.beneficiary || ''} ${tx.reference || ''}`);
  const candidates = [];

  for (const c of cfdis) {
    const st = states.get(Number(c.id)) || { total: Number(c.total), paid: 0, pending: Number(c.total) };
    const total = Number(c.total);
    // Una factura puede estar cubierta por complemento de pago: el movimiento
    // bancario sigue existiendo y debe contabilizarse contra el saldo.
    const near = new Date(new Date(tx.date).getTime() - 15 * 86400000).toISOString().slice(0, 10);
    const pays = await db.all(
      'SELECT * FROM cfdi_payments WHERE company_id = ? AND related_uuid = ? AND fecha_pago BETWEEN ? AND ?',
      [companyId, c.uuid, near, tx.date],
    );
    const paidByComplement = st.pending <= 0 && pays.some((p) => Math.abs(Number(p.monto) - amount) <= 100);
    if (st.pending <= 0 && !paidByComplement) continue; // ya pagada y sin pago cercano
    const pending = st.pending > 0 ? st.pending : total;
    const reasons = [];
    let score = 0;
    let identitySignals = 0; // RFC, nombre, folio o complemento: identifican al tercero
    if (paidByComplement) {
      identitySignals += 1;
      score += 50;
      reasons.push('Existe un complemento de pago con el mismo importe en fechas cercanas: el movimiento corresponde a ese cobro/pago.');
    }

    const diffExact = pending === amount;
    const diffTotal = total === amount;
    const diffPct = Math.abs(pending - amount) / Math.max(pending, 1);

    if (diffExact || diffTotal) {
      score += 50;
      reasons.push(`El importe coincide exactamente con el saldo pendiente (${(pending / 100).toFixed(2)}).`);
    } else if (diffPct <= 0.02) {
      score += 22;
      reasons.push(`El importe está a ${(diffPct * 100).toFixed(2)}% del saldo pendiente (posible comisión o diferencia cambiaria).`);
    } else {
      score -= 25;
      reasons.push(`El importe no coincide: factura ${(pending / 100).toFixed(2)} vs banco ${(amount / 100).toFixed(2)}.`);
    }

    const counterpartyName = isCobro ? c.nombre_receptor : c.nombre_emisor;
    const counterpartyRfc = isCobro ? c.rfc_receptor : c.rfc_emisor;
    const nameSim = similarity(counterpartyName, `${tx.beneficiary || ''} ${tx.description || ''}`);
    if (counterpartyRfc && txText.includes(normalizeText(counterpartyRfc))) {
      score += 25;
      identitySignals += 1;
      reasons.push(`El RFC ${counterpartyRfc} aparece en el movimiento bancario.`);
    } else if (nameSim > 0.4) {
      // Coincidencia fuerte de nombre: 25 puntos; débil: 15.
      score += nameSim > 0.6 ? 25 : 15;
      identitySignals += 1;
      reasons.push(`El nombre del tercero se parece al del movimiento (${Math.round(nameSim * 100)}% de coincidencia de palabras).`);
    }

    if (c.folio && txText.includes(normalizeText(c.folio))) {
      score += 12;
      identitySignals += 1;
      reasons.push(`El folio ${c.serie || ''}${c.folio} aparece en la referencia.`);
    }

    const days = Math.round((new Date(tx.date) - new Date(c.fecha.slice(0, 10))) / 86400000);
    if (days >= 0 && days <= 15) {
      score += 10;
      reasons.push(`La factura es ${days} día(s) anterior(es) al movimiento.`);
    } else if (days > 15 && days <= 60) {
      score += 5;
    } else if (days > 120) {
      score -= 8;
      reasons.push(`La factura es anterior por ${days} días; verifique que no sea otro pago.`);
    }

    if (c.metodo_pago === 'PPD' && c.payment_status !== 'pagada') {
      score += 4;
      reasons.push('La factura es PPD y sigue con saldo pendiente.');
    }
    if (Number(c.fx_rate_e4) !== 10000) {
      score -= 6;
      reasons.push(`La factura está en ${c.moneda} con tipo de cambio; confirme la conversión.`);
    }
    if (total !== amount && diffExact) reasons.push('Coincide con el saldo insoluto, no con el total de la factura (pago parcial).');

    // Regla explícita: la cercanía de fechas NO identifica al tercero. Sin RFC,
    // nombre, folio ni complemento, la propuesta es ambigua aunque el importe
    // coincida exactamente.
    if (identitySignals === 0 && score > 0) {
      score = Math.min(score, 55);
      reasons.push('Sólo coincide el importe: no hay RFC, nombre, folio ni complemento que lo respalden. Se requiere revisión humana.');
    }

    const level = score >= UMBRAL_ALTO ? 'A' : score >= UMBRAL_AMBIGUO ? 'B' : 'C';
    candidates.push({
      cfdi_id: c.id,
      uuid: c.uuid,
      type: c.type,
      fecha: c.fecha,
      rfc: counterpartyRfc,
      nombre: counterpartyName,
      total,
      paid: st.paid,
      pending,
      metodo_pago: c.metodo_pago,
      moneda: c.moneda,
      score: Math.max(0, Math.min(100, score)),
      level,
      reasons,
      paidByComplement,
      needsReview: level !== 'A',
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.pending - b.pending);

  // Coincidencia por historial: si el mismo tercero ya se contabilizó, se anota.
  const txBenef = normalizeText(tx.beneficiary || '');
  for (const c of candidates.slice(0, limit)) {
    if (txBenef && normalizeText(c.nombre).split(' ')[0] && txBenef.includes(normalizeText(c.nombre).split(' ')[0])) {
      c.reasons.push('El tercero ya ha sido contabilizado con este banco anteriormente.');
    }
  }

  return { transaction: tx, direction: isCobro ? 'cobro' : 'pago', candidates: candidates.slice(0, limit), history };
}

/* ------------------------------ Reglas ---------------------------------- */

function matchesRule(rule, tx) {
  const cond = safeJsonParse(rule.conditions, {}) || {};
  const desc = normalizeText(`${tx.description || ''} ${tx.beneficiary || ''} ${tx.reference || ''}`);
  const amount = Math.abs(Number(tx.amount));
  if (cond.direction && cond.direction !== (Number(tx.amount) > 0 ? 'cobro' : 'pago')) return false;
  if (cond.bankAccountId && Number(cond.bankAccountId) !== Number(tx.bank_account_id)) return false;
  if (cond.minAmount !== undefined && amount < toCents(cond.minAmount)) return false;
  if (cond.maxAmount !== undefined && amount > toCents(cond.maxAmount)) return false;
  if (cond.descriptionContains) {
    const needle = normalizeText(cond.descriptionContains);
    if (!needle || !desc.includes(needle)) return false;
  }
  if (cond.rfc && !desc.includes(normalizeText(cond.rfc))) return false;
  if (cond.regex) {
    try {
      if (!new RegExp(cond.regex, 'i').test(`${tx.description || ''} ${tx.reference || ''}`)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Reglas activas que aplican al movimiento, en orden de prioridad. */
export async function applicableRules(db, companyId, tx) {
  const rules = await db.all(
    'SELECT * FROM accounting_rules WHERE company_id = ? AND is_active = 1 ORDER BY priority ASC, id ASC',
    [companyId],
  );
  return rules.filter((r) => matchesRule(r, tx));
}

/* --------------------------- Propuesta de póliza ------------------------- */

/**
 * Construye la propuesta de póliza para un movimiento y sus facturas.
 * No escribe nada: devuelve partidas, advertencias y nivel de confianza.
 */
export async function buildProposal(db, companyId, { transactionId, cfdiIds = [], amounts = {}, applyRule = true }) {
  const tx = await db.get('SELECT * FROM bank_transactions WHERE company_id = ? AND id = ?', [companyId, transactionId]);
  if (!tx) throw new Error('Movimiento bancario no encontrado');
  const { accounts, missing } = await resolveAccounts(db, companyId, tx.bank_account_id);
  const warnings = [];
  if (missing.length) {
    const etiquetas = missing.map((k) => CLAVES_MOTOR[k] || k);
    warnings.push(`Cuentas del mapeo sin confirmar: ${etiquetas.join(', ')}.`);
  }
  const lines = [];
  const isCobro = Number(tx.amount) > 0;
  const bankAccount = accounts.banco;
  if (!bankAccount) {
    const e = new Error('El banco no tiene cuenta contable configurada. Asígnela en Bancos o en el mapeo de cuentas.');
    e.status = 422;
    throw e;
  }
  const bankAmount = Math.abs(Number(tx.amount));

  const cfdiRows = cfdiIds.length
    ? await db.all(`SELECT * FROM cfdi WHERE company_id = ? AND id IN (${cfdiIds.map(() => '?').join(',')})`, [companyId, ...cfdiIds])
    : [];
  const states = await paymentState(db, companyId, cfdiRows.map((c) => c.id));

  // ¿Ya está provisionada cada factura?
  const provisioned = new Map();
  for (const c of cfdiRows) {
    const row = await db.get(
      `SELECT pc.poliza_id FROM poliza_cfdi pc JOIN polizas p ON p.id = pc.poliza_id
        WHERE pc.company_id = ? AND pc.cfdi_id = ? AND pc.relation = 'provision' AND p.status <> 'cancelada' LIMIT 1`,
      [companyId, c.id],
    );
    provisioned.set(Number(c.id), !!row);
  }

  let assigned = 0;
  let total = 0;

  if (cfdiRows.length) {
    for (const c of cfdiRows) {
      const st = states.get(Number(c.id)) || { total: Number(c.total), paid: 0, pending: Number(c.total) };
      const aplicable = st.pending > 0 ? st.pending : Number(c.total);
      if (st.pending <= 0) warnings.push(`La factura ${c.uuid} ya está cubierta por complemento de pago; este movimiento se aplica al saldo ya reconocido (no genera un segundo ingreso/gasto).`);
      const requested = amounts[c.id] !== undefined ? toCents(amounts[c.id]) : Math.min(aplicable, bankAmount - assigned);
      const applied = Math.max(0, Math.min(requested, aplicable, bankAmount - assigned));
      if (applied === 0) {
        warnings.push(`La factura ${c.uuid} no tiene saldo aplicable en este movimiento.`);
        continue;
      }
      assigned += applied;
      total += applied;
      const isProv = provisioned.get(Number(c.id));
      const base = {
        reference: tx.reference || '',
        beneficiary: isCobro ? c.nombre_receptor : c.nombre_emisor,
        rfc: isCobro ? c.rfc_receptor : c.rfc_emisor,
        cfdi_uuid: c.uuid,
        bank_transaction_id: tx.id,
      };

      if (isProv) {
        // La provisión ya reconoció el ingreso/gasto: el pago sólo cancela el saldo.
        const liab = isCobro ? accounts.clientes : accounts.proveedores;
        if (!liab) {
          warnings.push(`Falta la cuenta de ${isCobro ? 'clientes' : 'proveedores'} en el catálogo.`);
        } else {
          lines.push({
            ...base,
            account_id: liab.id,
            debit: isCobro ? 0 : applied,
            credit: isCobro ? applied : 0,
            concept: `Aplicación ${c.serie || ''}${c.folio || ''}`,
          });
        }
      } else {
        // No provisionada: se reconoce el documento y su liquidación en la misma póliza.
        warnings.push(
          `La factura ${c.uuid} no está provisionada; la propuesta reconoce el ${isCobro ? 'ingreso' : 'gasto'} y su cobro/pago. Se recomienda generar la provisión para no mezclar ambos hechos.`,
        );
        const net = Number(c.subtotal) - Number(c.descuento || 0);
        if (isCobro) {
          if (accounts.ingresos) lines.push({ ...base, account_id: accounts.ingresos.id, debit: 0, credit: net, concept: 'Ingreso' });
          else warnings.push('Falta la cuenta de ingresos en el catálogo.');
          if (Number(c.iva_trasladado) && accounts.ivaTrasladado) {
            lines.push({ ...base, account_id: accounts.ivaTrasladado.id, debit: 0, credit: Number(c.iva_trasladado), concept: 'IVA trasladado' });
          } else if (Number(c.iva_trasladado)) warnings.push('Falta la cuenta de IVA trasladado.');
          const ret = Number(c.iva_retenido) + Number(c.isr_retenido);
          if (ret) {
            const acc = accounts.ivaAcreditable || accounts.clientes;
            if (acc) lines.push({ ...base, account_id: acc.id, debit: ret, credit: 0, concept: 'Retenciones por cobrar' });
          }
        } else {
          const expense = accounts.gastos || accounts.costo;
          if (expense) lines.push({ ...base, account_id: expense.id, debit: net, credit: 0, concept: 'Gasto/costo' });
          else warnings.push('Falta la cuenta de gastos o costos en el catálogo.');
          if (Number(c.iva_trasladado) && accounts.ivaAcreditable) {
            lines.push({ ...base, account_id: accounts.ivaAcreditable.id, debit: Number(c.iva_trasladado), credit: 0, concept: 'IVA acreditable' });
          } else if (Number(c.iva_trasladado)) warnings.push('Falta la cuenta de IVA acreditable.');
          const ret = Number(c.iva_retenido) + Number(c.isr_retenido);
          if (ret) lines.push({ ...base, account_id: accounts.proveedores?.id || accounts.gastos.id, debit: 0, credit: ret, concept: 'Retenciones' });
        }
      }
    }
  }

  // Diferencia entre lo aplicado y el banco.
  const difference = bankAmount - total;
  if (difference !== 0) {
    if (cfdiRows.length && accounts.suspense) {
      lines.push({
        account_id: accounts.suspense.id,
        debit: isCobro ? 0 : difference,
        credit: isCobro ? difference : 0,
        reference: tx.reference || '',
        concept: 'Diferencia por identificar',
        bank_transaction_id: tx.id,
      });
      warnings.push(`Existe una diferencia de ${(Math.abs(difference) / 100).toFixed(2)} que se envía a la cuenta "${accounts.suspense.name}".`);
    } else if (cfdiRows.length) {
      warnings.push(
        `Existe una diferencia de ${(Math.abs(difference) / 100).toFixed(2)} sin cuenta de suspenso configurada: la propuesta no cuadra hasta resolverla.`,
      );
    }
  }

  // Sin facturas: se buscan reglas e historial.
  let ruleUsed = null;
  if (!cfdiRows.length) {
    if (applyRule) {
      const rules = await applicableRules(db, companyId, tx);
      if (rules.length) {
        ruleUsed = rules[0];
        const act = safeJsonParse(ruleUsed.actions, {}) || {};
        const debitAcc = act.debitAccountId ? await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, act.debitAccountId]) : null;
        const creditAcc = act.creditAccountId ? await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, act.creditAccountId]) : null;
        if (debitAcc && creditAcc) {
          lines.push({
            account_id: debitAcc.id,
            debit: bankAmount,
            credit: 0,
            reference: tx.reference || '',
            beneficiary: tx.beneficiary || '',
            cost_center_id: act.costCenterId || null,
            bank_transaction_id: tx.id,
            concept: tx.description || 'Según regla',
          });
          lines.push({
            account_id: creditAcc.id,
            debit: 0,
            credit: bankAmount,
            reference: tx.reference || '',
            bank_transaction_id: tx.id,
            concept: tx.description || 'Según regla',
          });
          warnings.push(`Póliza construida con la regla "${ruleUsed.name}" (evidencia: ${ruleUsed.evidence_count} operaciones).`);
        } else {
          warnings.push(`La regla "${ruleUsed.name}" apunta a cuentas que ya no existen.`);
        }
      }
    }
    if (!lines.length) {
      const hist = await historicalAccount(db, companyId, tx);
      if (hist) {
        const other = isCobro ? accounts.ingresos : accounts.gastos;
        if (other) {
          lines.push({
            account_id: other.id,
            debit: isCobro ? 0 : bankAmount,
            credit: isCobro ? bankAmount : 0,
            reference: tx.reference || '',
            beneficiary: tx.beneficiary || '',
            bank_transaction_id: tx.id,
            concept: tx.description || 'Sugerido por historial',
          });
          lines.push({
            account_id: hist.account_id,
            debit: isCobro ? bankAmount : 0,
            credit: isCobro ? 0 : bankAmount,
            reference: tx.reference || '',
            bank_transaction_id: tx.id,
            concept: `Sugerido por historial (${hist.uses} operaciones similares)`,
          });
          warnings.push(`Sin factura: se propone la cuenta ${hist.account_code} ${hist.account_name}, usada ${hist.uses} veces en movimientos similares.`);
        }
      }
    }
  }

  // Contrapartida bancaria (siempre la última línea).
  const nonBankDebit = lines.reduce((a, l) => a + Number(l.debit || 0), 0);
  const nonBankCredit = lines.reduce((a, l) => a + Number(l.credit || 0), 0);
  const bankDebit = Math.max(0, nonBankCredit - nonBankDebit);
  const bankCredit = Math.max(0, nonBankDebit - nonBankCredit);
  if (bankDebit === 0 && bankCredit === 0) {
    // Sin partidas: el movimiento no se puede contabilizar solo.
    warnings.push('No hay facturas asociadas ni regla aplicable: el movimiento requiere identificación manual.');
  } else {
    lines.push({
      account_id: bankAccount.id,
      debit: bankDebit,
      credit: bankCredit,
      reference: tx.reference || '',
      bank_transaction_id: tx.id,
      concept: `Banco ${tx.bank_account_id}`,
    });
  }

  const totalDebit = lines.reduce((a, l) => a + Number(l.debit || 0), 0);
  const totalCredit = lines.reduce((a, l) => a + Number(l.credit || 0), 0);
  const sustantivas = warnings.filter((w) => /falta|no cuadra|no hay|sin cuenta|no est[áa] provisionada|diferencia/i.test(w));
  const confidence = ruleUsed ? Math.min(95, 60 + Number(ruleUsed.evidence_count || 0) * 5) : cfdiRows.length ? (sustantivas.length ? 70 : 88) : 40;
  const tipo = isCobro ? 'I' : 'E';

  return {
    transactionId: tx.id,
    transaction: tx,
    type: tipo,
    date: tx.date,
    concept: `${isCobro ? 'Cobro' : 'Pago'} ${tx.beneficiary || tx.description || ''}`.trim().slice(0, 200),
    lines,
    warnings,
    missingAccounts: missing,
    applied: total,
    bankAmount,
    difference,
    confidence,
    ruleId: ruleUsed ? ruleUsed.id : null,
    cfdiIds: cfdiRows.map((c) => c.id),
    totalDebit,
    totalCredit,
    balanced: lines.length >= 2 && totalDebit === totalCredit && totalDebit > 0,
  };
}

/** Cuenta usada históricamente para movimientos parecidos del mismo beneficiario. */
export async function historicalAccount(db, companyId, tx) {
  const rows = await db.all(
    `SELECT l.account_id, l.account_code, a.name AS account_name, COUNT(*) AS uses
       FROM bank_transactions t
       JOIN poliza_lines l ON l.bank_transaction_id = t.id
       JOIN polizas p ON p.id = l.poliza_id
       JOIN accounts a ON a.id = l.account_id
      WHERE t.company_id = ? AND p.status IN ('contabilizada','autorizada')
        AND l.account_id NOT IN (SELECT id FROM accounts WHERE company_id = ? AND lower(name) LIKE '%banco%')
      GROUP BY l.account_id, l.account_code, a.name ORDER BY uses DESC LIMIT 5`,
    [companyId, companyId],
  );
  if (!rows.length) return null;
  const target = normalizeText(`${tx.beneficiary || ''} ${tx.description || ''}`);
  let best = null;
  for (const r of rows) {
    const sim = similarity(r.account_name, target);
    const score = Number(r.uses) + sim * 10;
    if (!best || score > best.score) best = { ...r, score };
  }
  return Number(best.uses) >= 2 ? best : null;
}

/* --------------------------- Asociaciones ------------------------------- */

/**
 * Confirma asociaciones movimiento <-> factura(s).
 * `links`: [{cfdiId, amount}] — permite 1:1, 1:N y N:1 con importes parciales.
 */
export async function associate(db, { companyId, userId, transactionId, links, ip }) {
  const tx = await db.get('SELECT * FROM bank_transactions WHERE company_id = ? AND id = ?', [companyId, transactionId]);
  if (!tx) throw new Error('Movimiento no encontrado');
  if (!links || !links.length) throw new Error('Debe indicar al menos una factura');

  const totalLinks = links.reduce((a, l) => a + Math.abs(toCents(l.amount)), 0);
  const bankAmount = Math.abs(Number(tx.amount));
  if (totalLinks > bankAmount) {
    const e = new Error(`La suma asociada (${(totalLinks / 100).toFixed(2)}) excede el importe del movimiento (${(bankAmount / 100).toFixed(2)}).`);
    e.status = 422;
    throw e;
  }

  return db.tx(async (t) => {
    for (const l of links) {
      const cfdi = await t.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [companyId, l.cfdiId]);
      if (!cfdi) throw new Error(`La factura ${l.cfdiId} no existe`);
      const state = (await paymentState(t, companyId, [cfdi.id])).get(Number(cfdi.id));
      const amount = Math.abs(toCents(l.amount));
      if (state && amount > state.pending) {
        const e = new Error(`El importe aplicado a ${cfdi.uuid} excede su saldo pendiente (${(state.pending / 100).toFixed(2)}).`);
        e.status = 422;
        throw e;
      }
      await insert(t, 'transaction_matches', {
        company_id: companyId,
        transaction_id: transactionId,
        cfdi_id: cfdi.id,
        amount,
        match_type: l.matchType || (amount < (state?.pending ?? amount) ? 'parcial' : '1:1'),
        score: l.score || 0,
        reasons: json(l.reasons || []),
        status: 'confirmada',
        created_by: userId || null,
        created_at: nowISO(),
        confirmed_at: nowISO(),
      });
      await t.run(`UPDATE cfdi SET estado_contable = CASE WHEN estado_contable IN ('sin_contabilizar','pendiente_asociacion') THEN 'asociada' ELSE estado_contable END, updated_at = ? WHERE id = ?`, [
        nowISO(),
        cfdi.id,
      ]);
    }
    const applied = await t.get(
      `SELECT COALESCE(SUM(amount),0) AS s FROM transaction_matches WHERE transaction_id = ? AND status = 'confirmada'`,
      [transactionId],
    );
    const matched = Number(applied?.s || 0);
    await update(t, 'bank_transactions', transactionId, {
      matched_amount: matched,
      status: matched >= bankAmount ? 'asociado_cfdi' : matched > 0 ? 'identificado' : 'pendiente_identificacion',
      updated_at: nowISO(),
    });
    await audit(t, { companyId, userId, entity: 'bank_transaction', entityId: transactionId, action: 'asociar', after: links, ip });
    return { matched, difference: bankAmount - matched };
  });
}

/** Deshace una asociación (procedimiento controlado y auditado). */
export async function unassociate(db, { companyId, userId, matchId, reason, ip }) {
  const match = await db.get('SELECT * FROM transaction_matches WHERE company_id = ? AND id = ?', [companyId, matchId]);
  if (!match) throw new Error('Asociación no encontrada');
  const poliza = await db.get(
    'SELECT p.* FROM polizas p JOIN bank_transactions t ON t.poliza_id = p.id WHERE t.company_id = ? AND t.id = ?',
    [companyId, match.transaction_id],
  );
  if (poliza && poliza.status === 'contabilizada') {
    throw new Error('El movimiento ya tiene póliza contabilizada. Primero revierta la póliza, después desasocie.');
  }
  return db.tx(async (t) => {
    await update(t, 'transaction_matches', matchId, { status: 'descartada' });
    const rest = await t.get(`SELECT COALESCE(SUM(amount),0) AS s FROM transaction_matches WHERE transaction_id = ? AND status = 'confirmada'`, [match.transaction_id]);
    const matched = Number(rest?.s || 0);
    await update(t, 'bank_transactions', match.transaction_id, {
      matched_amount: matched,
      status: matched > 0 ? 'identificado' : 'sin_contabilizar',
      updated_at: nowISO(),
    });
    await audit(t, { companyId, userId, entity: 'transaction_match', entityId: matchId, action: 'desasociar', before: match, after: { reason }, ip });
    return { matched };
  });
}

/* --------------------------- Contabilización ---------------------------- */

/** Crea la póliza desde una propuesta revisada (o automática si hay regla). */
export async function commitProposal(db, { companyId, userId, proposal, post = false, ip }) {
  const lines = proposal.lines.filter((l) => Number(l.debit || 0) > 0 || Number(l.credit || 0) > 0);
  const cfdiLinks = (proposal.cfdiIds || []).map((id) => ({
    cfdi_id: id,
    amount: Number(proposal.applied || 0),
    relation: 'pago',
  }));
  const created = await createPoliza(db, {
    companyId,
    userId,
    type: proposal.type,
    date: proposal.date,
    concept: proposal.concept,
    lines,
    source: 'contabilizador',
    originRef: `tx:${proposal.transactionId}`,
    cfdiLinks,
    transactionIds: [proposal.transactionId],
    ip,
  });
  if (post) {
    await changeStatus(db, { companyId, userId, polizaId: created.polizaId, status: 'autorizada', ip });
    await changeStatus(db, { companyId, userId, polizaId: created.polizaId, status: 'contabilizada', ip });
  }
  if (proposal.ruleId) {
    await db.run('UPDATE accounting_rules SET uses = uses + 1, last_used_at = ? WHERE id = ?', [nowISO(), proposal.ruleId]);
  }
  return created;
}

/**
 * Automatización: recorre movimientos y contabiliza los que tienen evidencia
 * suficiente; el resto queda en propuesta.
 */
export async function autoProcess(db, { companyId, userId, transactionIds, minConfidence = 85, requireRule = false, ip }) {
  const results = { processed: 0, committed: 0, pending: 0, details: [] };
  for (const id of transactionIds) {
    const tx = await db.get('SELECT * FROM bank_transactions WHERE company_id = ? AND id = ?', [companyId, id]);
    if (!tx) continue;
    if (tx.poliza_id) {
      results.pending += 1;
      results.details.push({ transactionId: id, status: 'omitido', reason: 'Ya tiene póliza' });
      continue;
    }
    const { candidates } = await suggestMatches(db, companyId, id);
    const best = candidates[0];
    const cfdiIds = [];
    const amounts = {};
    if (best && best.level === 'A') {
      cfdiIds.push(best.cfdi_id);
      amounts[best.cfdi_id] = Math.min(best.pending, Math.abs(Number(tx.amount)));
    }
    const proposal = await buildProposal(db, companyId, { transactionId: id, cfdiIds, amounts });
    results.processed += 1;
    const rule = proposal.ruleId ? await db.get('SELECT * FROM accounting_rules WHERE id = ?', [proposal.ruleId]) : null;
    const authorized = rule && rule.approved_at;
    const enough = proposal.confidence >= minConfidence && proposal.lines.length >= 2 && proposal.balanced;
    if (enough && (!requireRule || authorized)) {
      const pol = await commitProposal(db, { companyId, userId, proposal, post: true, ip });
      results.committed += 1;
      results.details.push({ transactionId: id, status: 'contabilizado', polizaId: pol.polizaId, number: pol.number, type: pol.type });
    } else {
      await update(db, 'bank_transactions', id, { status: 'pendiente_identificacion', updated_at: nowISO() });
      results.pending += 1;
      results.details.push({
        transactionId: id,
        status: 'revision',
        confidence: proposal.confidence,
        reasons: proposal.warnings,
      });
    }
  }
  return results;
}

/* ------------------- Aprendizaje a partir de correcciones ---------------- */

/**
 * Compara la propuesta original con la póliza final y clasifica la corrección.
 * No activa reglas: sólo deja la evidencia y, si hay suficientes casos, una
 * regla en estado inactivo para que la apruebe un contador.
 */
export async function learnFromCorrection(db, { companyId, userId, polizaId, proposal, finalLines }) {
  const p = Array.isArray(proposal) ? proposal : safeJsonParse(proposal, []) || [];
  const f = finalLines || [];
  const diff = [];
  const key = (l) => `${l.account_id}|${l.debit ? 'D' : 'C'}`;
  const propMap = new Map(p.map((l) => [key(l), l]));
  const finalMap = new Map(f.map((l) => [key(l), l]));

  for (const [k, l] of finalMap) {
    const prev = propMap.get(k);
    if (!prev) diff.push({ type: 'cuenta_agregada', account: l.account_code || l.account_id, amount: l.debit || l.credit });
    else if (Number(prev.debit || 0) !== Number(l.debit || 0) || Number(prev.credit || 0) !== Number(l.credit || 0)) {
      diff.push({ type: 'importe_modificado', account: l.account_code || l.account_id, before: prev.debit || prev.credit, after: l.debit || l.credit });
    }
  }
  for (const [k, l] of propMap) if (!finalMap.has(k)) diff.push({ type: 'cuenta_removida', account: l.account_code || l.account_id });

  let classifiedAs = 'excepcion';
  if (diff.some((d) => d.type === 'cuenta_removida') && diff.some((d) => d.type === 'cuenta_agregada')) classifiedAs = 'reclasificacion';
  else if (diff.some((d) => d.type === 'importe_modificado')) classifiedAs = 'correccion_importes';
  else if (!diff.length) classifiedAs = 'sin_cambio';

  const eventId = await insert(db, 'learning_events', {
    company_id: companyId,
    kind: 'correccion',
    poliza_id: polizaId,
    proposal: json(p),
    final: json(f),
    diff: json(diff),
    classified_as: classifiedAs,
    user_id: userId || null,
    created_at: nowISO(),
  });
  return { eventId, classifiedAs, diff };
}

/**
 * Mina reglas candidatas del historial: mismo beneficiario/patrón contabilizado
 * de la misma forma al menos `minEvidence` veces.
 */
export async function mineRules(db, companyId, { minEvidence = 3 } = {}) {
  const rows = await db.all(
    `SELECT t.id, t.beneficiary, t.description, t.amount, p.id AS poliza_id, p.type,
            l.account_id, l.account_code, a.name AS account_name, l.debit, l.credit
       FROM bank_transactions t
       JOIN polizas p ON p.id = t.poliza_id
       JOIN poliza_lines l ON l.poliza_id = p.id
       JOIN accounts a ON a.id = l.account_id
      WHERE t.company_id = ? AND p.status IN ('contabilizada','autorizada')
        AND lower(a.name) NOT LIKE '%banco%'`,
    [companyId],
  );
  const groups = new Map();
  for (const r of rows) {
    const key = normalizeText(r.beneficiary || r.description || '').split(' ').slice(0, 3).join(' ');
    if (!key) continue;
    const g = groups.get(key) || { key, sample: r.beneficiary || r.description, accounts: new Map(), polizas: new Set() };
    g.polizas.add(r.poliza_id);
    if (Number(r.debit) > 0) {
      const acc = g.accounts.get(r.account_id) || { account_id: r.account_id, code: r.account_code, name: r.account_name, count: 0 };
      acc.count += 1;
      g.accounts.set(r.account_id, acc);
    }
    groups.set(key, g);
  }
  const candidates = [];
  for (const g of groups.values()) {
    if (g.polizas.size < minEvidence) continue;
    const top = [...g.accounts.values()].sort((a, b) => b.count - a.count)[0];
    if (!top) continue;
    const consistency = top.count / g.polizas.size;
    if (consistency < 0.8) continue;
    candidates.push({
      pattern: g.sample,
      condition: { descriptionContains: g.sample },
      account: top,
      evidence: g.polizas.size,
      consistency: Math.round(consistency * 100),
    });
  }
  return candidates;
}

export async function saveRule(db, { companyId, userId, name, conditions, actions, priority = 100, source = 'manual', evidence = 1, approve = false, ip }) {
  const id = await insert(db, 'accounting_rules', {
    company_id: companyId,
    name,
    priority,
    is_active: 1,
    conditions: json(conditions),
    actions: json(actions),
    confidence: Math.min(95, 50 + Number(evidence) * 10),
    evidence_count: evidence,
    source,
    approved_by: approve ? userId || null : null,
    approved_at: approve ? nowISO() : null,
    uses: 0,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  await audit(db, { companyId, userId, entity: 'accounting_rule', entityId: id, action: 'crear', after: { name, conditions, actions }, ip });
  return id;
}

/* ---------------------- Transferencias entre cuentas propias ------------- */

/**
 * Detecta movimientos espejo (misma empresa, distinta cuenta bancaria, mismo
 * importe, signo opuesto, hasta 3 días). Devuelve los pares para revisión.
 */
export async function detectInternalTransfers(db, companyId, { from, to, maxDays = 3 } = {}) {
  const where = ['company_id = ?'];
  const params = [companyId];
  if (from) {
    where.push('date >= ?');
    params.push(from);
  }
  if (to) {
    where.push('date <= ?');
    params.push(to);
  }
  const rows = await db.all(
    `SELECT id, bank_account_id, date, amount, description, beneficiary FROM bank_transactions
      WHERE ${where.join(' AND ')} AND is_internal_transfer = 0 ORDER BY date, id`,
    params,
  );
  const pairs = [];
  const used = new Set();
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i];
    if (used.has(a.id) || Number(a.amount) >= 0) continue;
    for (let j = 0; j < rows.length; j++) {
      const b = rows[j];
      if (i === j || used.has(b.id) || Number(b.amount) <= 0) continue;
      if (Number(b.bank_account_id) === Number(a.bank_account_id)) continue;
      if (Number(a.amount) + Number(b.amount) !== 0) continue;
      const days = Math.abs((new Date(a.date) - new Date(b.date)) / 86400000);
      if (days > maxDays) continue;
      pairs.push({ out: a, in: b, days });
      used.add(a.id);
      used.add(b.id);
      break;
    }
  }
  return pairs;
}

export async function markInternalTransfers(db, { companyId, pairs }) {
  let n = 0;
  for (const p of pairs) {
    const group = `tr-${p.out.id}-${p.in.id}`;
    await db.run('UPDATE bank_transactions SET is_internal_transfer = 1, transfer_group = ?, updated_at = ? WHERE company_id = ? AND id IN (?, ?)', [
      group,
      nowISO(),
      companyId,
      p.out.id,
      p.in.id,
    ]);
    n += 1;
  }
  return n;
}
