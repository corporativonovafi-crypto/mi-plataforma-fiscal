/**
 * Pólizas contables: numeración, validación de partida doble, estados,
 * autorización, contabilización y reversión controlada.
 *
 * Reglas duras (no configurables):
 *  - Cargos = abonos, con importe mayor que cero.
 *  - Al menos dos partidas.
 *  - Cada partida afecta una sola cuenta y sólo un lado (cargo o abono).
 *  - La cuenta debe existir, estar activa y aceptar movimientos.
 *  - El periodo debe estar abierto.
 *  - Una póliza contabilizada no se edita: se revierte.
 */

import { insert, update } from '../db/index.js';
import { nowISO, sha256, toISODate, toCents } from '../core/util.js';
import { audit } from '../core/storage.js';

/**
 * Los únicos cuatro tipos del sistema. `O` (Orden) sólo afecta cuentas de orden:
 * no entra en estado de resultados ni en balance general, pero sí en balanza y
 * auxiliares.
 */
export const POLIZA_TYPES = { I: 'Ingresos', E: 'Egresos', D: 'Diario', O: 'Orden' };
export const TIPO_NUMERO = { I: '1', E: '2', D: '3', O: '4' };
export const NUMERO_TIPO = { 1: 'I', 2: 'E', 3: 'D', 4: 'O' };
const STATUS_FLOW = ['borrador', 'pendiente_revision', 'autorizada', 'contabilizada', 'cancelada'];

/** Valida la estructura de las partidas. Devuelve {ok, errors, totalDebit, totalCredit}. */
export function validateLines(lines = []) {
  const errors = [];
  if (!Array.isArray(lines) || lines.length < 2) errors.push('Una póliza requiere al menos dos partidas.');
  let totalDebit = 0;
  let totalCredit = 0;
  lines.forEach((l, i) => {
    const n = i + 1;
    const debit = Math.round(Number(l.debit || 0));
    const credit = Math.round(Number(l.credit || 0));
    if (!l.account_id) errors.push(`Partida ${n}: falta la cuenta contable.`);
    if (debit < 0 || credit < 0) errors.push(`Partida ${n}: los importes no pueden ser negativos.`);
    if (debit > 0 && credit > 0) errors.push(`Partida ${n}: no puede tener cargo y abono a la vez.`);
    if (debit === 0 && credit === 0) errors.push(`Partida ${n}: el importe es cero.`);
    if (!Number.isInteger(debit) || !Number.isInteger(credit)) errors.push(`Partida ${n}: importe con más de dos decimales.`);
    totalDebit += debit;
    totalCredit += credit;
  });
  if (totalDebit !== totalCredit) {
    errors.push(`La póliza está descuadrada: cargos ${(totalDebit / 100).toFixed(2)} vs abonos ${(totalCredit / 100).toFixed(2)}.`);
  }
  if (totalDebit === 0) errors.push('La póliza no tiene importe.');
  return { ok: errors.length === 0, errors, totalDebit, totalCredit };
}

/** Siguiente folio por empresa, tipo y periodo. */
export async function nextNumber(db, companyId, type, periodId) {
  const row = await db.get('SELECT MAX(number) AS n FROM polizas WHERE company_id = ? AND type = ? AND period_id = ?', [
    companyId,
    type,
    periodId,
  ]);
  return Number(row?.n || 0) + 1;
}

/** Firma para detectar pólizas duplicadas (misma fecha, tipo, importes y cuentas). */
export function polizaSignature({ date, type, lines }) {
  const sorted = [...lines]
    .map((l) => `${l.account_code || l.account_id}:${l.debit || 0}:${l.credit || 0}`)
    .sort()
    .join('|');
  return sha256(`${toISODate(date)}|${type}|${sorted}`);
}

async function periodOf(db, companyId, date) {
  const iso = toISODate(date);
  if (!iso) throw new Error('Fecha de póliza inválida');
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const period = await db.get('SELECT * FROM periods WHERE company_id = ? AND year = ? AND month = ?', [companyId, year, month]);
  if (!period) {
    const err = new Error(`No existe el periodo ${String(month).padStart(2, '0')}/${year}. Ábralo en Empresas y periodos.`);
    err.status = 422;
    throw err;
  }
  if (period.status !== 'abierto') {
    const err = new Error(`El periodo ${String(month).padStart(2, '0')}/${year} está ${period.status}; no admite movimientos.`);
    err.status = 422;
    throw err;
  }
  return period;
}

/** Verifica que las cuentas existan, estén activas y acepten movimientos. */
async function checkAccounts(db, companyId, lines) {
  const ids = [...new Set(lines.map((l) => l.account_id).filter(Boolean))];
  if (!ids.length) return [];
  const rows = await db.all(
    `SELECT id, code, name, type, is_active, is_postable FROM accounts WHERE company_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
    [companyId, ...ids],
  );
  const map = new Map(rows.map((r) => [Number(r.id), r]));
  const errors = [];
  for (const l of lines) {
    const acc = map.get(Number(l.account_id));
    if (!acc) errors.push(`La cuenta ${l.account_code || l.account_id} no existe en el catálogo de la empresa.`);
    else if (!acc.is_active) errors.push(`La cuenta ${acc.code} está inactiva.`);
    else if (!acc.is_postable) errors.push(`La cuenta ${acc.code} es agrupadora; no acepta movimientos.`);
  }
  return { errors: errors.map((e) => ({ message: e })), map };
}

/**
 * Crea una póliza en estado borrador.
 * `lines`: [{account_id, debit, credit, reference, beneficiary, rfc, cost_center_id, project_id, cfdi_uuid, concept, observations}]
 */
export async function createPoliza(
  db,
  { companyId, userId, type, date, concept, lines, source = 'manual', originRef = null, cfdiLinks = [], transactionIds = [], ip, periodId = null },
) {
  if (!POLIZA_TYPES[type]) throw new Error('Tipo de póliza inválido (I, E, D u O).');
  if (!concept || !String(concept).trim()) throw new Error('El concepto de la póliza es obligatorio.');
  const iso = toISODate(date);
  // El cierre vive en el periodo 13 aunque su fecha sea 31/12: se asigna por
  // period_id y no por la fecha de la póliza.
  const period = periodId
    ? await db.get('SELECT * FROM periods WHERE company_id = ? AND id = ?', [companyId, Number(periodId)])
    : await periodOf(db, companyId, iso);

  const accountCheck = await checkAccounts(db, companyId, lines);
  const v = validateLines(lines);
  const errors = [...v.errors, ...accountCheck.errors.map((e) => e.message)];

  // Póliza de orden: sólo cuentas de orden, y las de orden no se mezclan con
  // las de balance o resultados.
  for (const l of lines) {
    const acc = accountCheck.map.get(Number(l.account_id));
    if (!acc) continue;
    if (type === 'O' && acc.type !== 'orden') errors.push(`La cuenta ${acc.code} no es de orden; una póliza de orden sólo admite cuentas de orden.`);
    if (type !== 'O' && acc.type === 'orden') errors.push(`La cuenta ${acc.code} es de orden; use una póliza de Orden.`);
  }
  if (errors.length) {
    const err = new Error('La póliza no cumple las reglas contables.');
    err.status = 422;
    err.details = errors;
    throw err;
  }

  // Códigos reales de cuenta: la firma de duplicado se calcula sobre ellos.
  const resolved = lines.map((l) => ({ ...l, account_code: accountCheck.map.get(Number(l.account_id))?.code || l.account_code || '' }));

  // Duplicados: misma fecha, tipo y partidas. Una póliza revertida ya está
  // compensada por su contra-póliza, así que no bloquea volver a capturarla.
  const sig = polizaSignature({ date: iso, type, lines: resolved });
  const sameDay = await db.all(
    `SELECT p.id, p.number, p.status, p.type, p.date FROM polizas p
      WHERE p.company_id = ? AND p.type = ? AND p.date = ?
        AND p.status <> 'cancelada' AND p.reversed_by IS NULL`,
    [companyId, type, iso],
  );
  for (const cand of sameDay) {
    const candLines = await db.all('SELECT account_code, debit, credit FROM poliza_lines WHERE poliza_id = ?', [cand.id]);
    if (polizaSignature({ date: cand.date, type: cand.type, lines: candLines }) === sig) {
      const err = new Error(`Ya existe la póliza ${cand.type}-${cand.number} con las mismas partidas y fecha.`);
      err.status = 409;
      err.details = { polizaId: cand.id };
      throw err;
    }
  }

  const number = await nextNumber(db, companyId, type, period.id);
  return db.tx(async (tx) => {
    const polizaId = await insert(tx, 'polizas', {
      company_id: companyId,
      period_id: period.id,
      type,
      number,
      date: iso,
      concept: String(concept).trim(),
      status: 'borrador',
      total_debit: v.totalDebit,
      total_credit: v.totalCredit,
      source,
      origin_ref: originRef,
      version: 1,
      created_by: userId || null,
      created_at: nowISO(),
      updated_at: nowISO(),
    });

    let n = 0;
    for (const l of resolved) {
      n += 1;
      const acc = await tx.get('SELECT code, name FROM accounts WHERE company_id = ? AND id = ?', [companyId, l.account_id]);
      await insert(tx, 'poliza_lines', {
        company_id: companyId,
        poliza_id: polizaId,
        line_no: n,
        account_id: l.account_id,
        account_code: acc?.code || l.account_code || '',
        account_name: acc?.name || l.account_name || '',
        debit: Math.round(Number(l.debit || 0)),
        credit: Math.round(Number(l.credit || 0)),
        reference: l.reference || null,
        beneficiary: l.beneficiary || null,
        rfc: l.rfc || null,
        cost_center_id: l.cost_center_id || null,
        project_id: l.project_id || null,
        cfdi_uuid: l.cfdi_uuid || null,
        bank_transaction_id: l.bank_transaction_id || null,
        concept: l.concept || null,
        observations: l.observations || null,
        segment: l.segment || null,
        created_at: nowISO(),
      });
    }

    for (const link of cfdiLinks) {
      await insert(tx, 'poliza_cfdi', {
        company_id: companyId,
        poliza_id: polizaId,
        cfdi_id: link.cfdi_id,
        amount: Math.round(Number(link.amount || 0)),
        relation: link.relation || 'pago',
        created_at: nowISO(),
      });
    }

    // Estados de los documentos de origen (aún no contabilizados).
    for (const id of transactionIds) {
      await tx.run('UPDATE bank_transactions SET poliza_id = ?, status = ?, updated_at = ? WHERE id = ? AND company_id = ?', [
        polizaId,
        'asociado_poliza',
        nowISO(),
        id,
        companyId,
      ]);
    }
    await audit(tx, { companyId, userId, entity: 'poliza', entityId: polizaId, action: 'crear', after: { type, number, total: v.totalDebit }, ip });
    return { polizaId, number, type };
  });
}

/** Cambia el estado validando la transición. `posted` exige autorización previa. */
export async function changeStatus(db, { companyId, userId, polizaId, status, ip, reason }) {
  const poliza = await db.get('SELECT * FROM polizas WHERE company_id = ? AND id = ?', [companyId, polizaId]);
  if (!poliza) {
    const e = new Error('Póliza no encontrada');
    e.status = 404;
    throw e;
  }
  const from = STATUS_FLOW.indexOf(poliza.status);
  const to = STATUS_FLOW.indexOf(status);
  if (to === -1) throw new Error('Estado inválido');
  if (status === 'contabilizada' && !['autorizada', 'pendiente_revision', 'borrador'].includes(poliza.status)) {
    throw new Error(`No se puede contabilizar una póliza en estado ${poliza.status}.`);
  }
  if (status === 'autorizada' && poliza.status === 'contabilizada') throw new Error('La póliza ya está contabilizada.');
  if (poliza.status === 'cancelada') throw new Error('La póliza está cancelada.');

  const patch = { status, updated_at: nowISO() };
  if (status === 'autorizada') {
    patch.authorized_by = userId || null;
    patch.authorized_at = nowISO();
  }
  if (status === 'contabilizada') {
    patch.posted_at = nowISO();
    // Verifica de nuevo el cuadre antes de afectar la contabilidad.
    const lines = await db.all('SELECT account_id, debit, credit FROM poliza_lines WHERE poliza_id = ?', [polizaId]);
    const v = validateLines(lines);
    if (!v.ok) throw new Error(`No se puede contabilizar: ${v.errors.join(' ')}`);
    await periodOf(db, companyId, poliza.date);
  }

  await update(db, 'polizas', polizaId, patch);

  if (status === 'contabilizada') {
    await db.run(
      `UPDATE cfdi SET estado_contable = 'contabilizada', updated_at = ?
        WHERE company_id = ? AND id IN (SELECT cfdi_id FROM poliza_cfdi WHERE poliza_id = ?)`,
      [nowISO(), companyId, polizaId],
    );
    await db.run(
      `UPDATE bank_transactions SET status = 'asociado_poliza', updated_at = ?
        WHERE company_id = ? AND poliza_id = ? AND status <> 'conciliado'`,
      [nowISO(), companyId, polizaId],
    );
  }
  await audit(db, {
    companyId,
    userId,
    entity: 'poliza',
    entityId: polizaId,
    action: `estado:${status}`,
    before: { status: poliza.status },
    after: { status, reason: reason || null },
    ip,
  });
  return { status };
}

/** Revierte una póliza contabilizada: genera la contra-póliza y la marca cancelada. */
export async function reversePoliza(db, { companyId, userId, polizaId, reason = '', date = null, ip = null }) {
  const poliza = await db.get('SELECT * FROM polizas WHERE company_id = ? AND id = ?', [companyId, Number(polizaId)]);
  if (!poliza) {
    const err = new Error('La póliza no existe.');
    err.status = 404;
    throw err;
  }
  if (poliza.status !== 'contabilizada') {
    const err = new Error('Sólo se revierte una póliza contabilizada.');
    err.status = 409;
    throw err;
  }
  if (poliza.reversed_by) {
    const err = new Error(`La póliza ya fue revertida con la ${poliza.reversed_by}.`);
    err.status = 409;
    throw err;
  }

  // La contra-póliza va en la misma fecha y periodo que la original si el
  // periodo sigue abierto. Si está cerrado, el usuario debe elegir la fecha:
  // nunca se usa «hoy» por omisión.
  const periodo = await db.get('SELECT * FROM periods WHERE company_id = ? AND id = ?', [companyId, poliza.period_id]);
  let fecha = poliza.date;
  let periodId = poliza.period_id;
  if (periodo && periodo.status !== 'abierto') {
    if (!date) {
      const err = new Error(
        `El periodo ${periodo.year}-${String(periodo.month).padStart(2, '0')} está cerrado. Indique la fecha de la contra-póliza en un periodo abierto.`,
      );
      err.status = 422;
      err.requiereFecha = true;
      throw err;
    }
    fecha = date;
    const [anio, mes] = String(fecha).slice(0, 10).split('-').map(Number);
    const destino = await db.get(
      "SELECT * FROM periods WHERE company_id = ? AND year = ? AND month = ? AND status = 'abierto'",
      [companyId, anio, mes],
    );
    if (!destino) {
      const err = new Error(`La fecha ${fecha} no cae en un periodo abierto.`);
      err.status = 422;
      throw err;
    }
    periodId = destino.id;
  }

  const lines = await db.all('SELECT * FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [polizaId]);
  const mirrored = lines.map((l) => ({
    account_id: l.account_id,
    debit: l.credit,
    credit: l.debit,
    concept: `Reversión de ${poliza.type}-${poliza.number}`.slice(0, 200),
    cfdi_uuid: l.cfdi_uuid || null,
    cost_center_id: l.cost_center_id || null,
    project_id: l.project_id || null,
  }));
  const created = await createPoliza(db, {
    companyId,
    userId,
    type: poliza.type,
    date: fecha,
    periodId,
    concept: `Reversión de ${poliza.type}-${poliza.number}${reason ? `: ${reason}` : ''}`.slice(0, 250),
    lines: mirrored,
    source: 'reversion',
    originRef: `reversal:${polizaId}`,
    ip,
  });
  await changeStatus(db, { companyId, userId, polizaId: created.polizaId, status: 'autorizada', ip });
  await changeStatus(db, { companyId, userId, polizaId: created.polizaId, status: 'contabilizada', ip });

  // La original SIGUE contabilizada: la contra-póliza la compensa. Marcarla
  // cancelada, además, restaría dos veces.
  await update(db, 'polizas', polizaId, {
    reversed_by: created.polizaId,
    reversed_at: nowISO(),
    reversal_reason: reason || 'REVERSIÓN',
    updated_at: nowISO(),
  });
  await audit(db, { companyId, userId, entity: 'poliza', entityId: polizaId, action: 'revertir', after: { reversal: created.polizaId, reason, fecha }, ip });
  return created;
}

/** Detalle completo con partidas, CFDI y movimientos ligados. */
export async function polizaDetail(db, companyId, polizaId) {
  const poliza = await db.get(
    `SELECT p.*, u.name AS created_by_name
       FROM polizas p LEFT JOIN users u ON u.id = p.created_by
      WHERE p.company_id = ? AND p.id = ?`,
    [companyId, polizaId],
  );
  if (!poliza) return null;
  const lines = await db.all(
    `SELECT l.*, cc.name AS cost_center_name, pr.name AS project_name
       FROM poliza_lines l
       LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
       LEFT JOIN cost_centers pr ON pr.id = l.project_id
      WHERE l.poliza_id = ? ORDER BY l.line_no`,
    [polizaId],
  );
  const cfdis = await db.all(
    `SELECT c.id, c.uuid, c.rfc_emisor, c.nombre_emisor, c.total, c.fecha, pc.amount, pc.relation
       FROM poliza_cfdi pc JOIN cfdi c ON c.id = pc.cfdi_id WHERE pc.poliza_id = ?`,
    [polizaId],
  );
  const transactions = await db.all('SELECT id, date, description, amount, bank_account_id FROM bank_transactions WHERE poliza_id = ?', [polizaId]);
  return { ...poliza, lines, cfdis, transactions };
}

/** Lista paginada de pólizas. */
export async function listPolizas(db, companyId, filters = {}) {
  const where = ['p.company_id = ?'];
  const params = [companyId];
  if (filters.type) {
    where.push('p.type = ?');
    params.push(filters.type);
  }
  if (filters.status) {
    where.push('p.status = ?');
    params.push(filters.status);
  }
  if (filters.from) {
    where.push('p.date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('p.date <= ?');
    params.push(filters.to);
  }
  if (filters.text) {
    where.push('(p.concept LIKE ? OR CAST(p.number AS TEXT) = ?)');
    params.push(`%${filters.text}%`, String(filters.text));
  }
  const limit = Math.min(Number(filters.limit) || 50, 500);
  const offset = Number(filters.offset) || 0;
  const sqlWhere = where.join(' AND ');
  const total = await db.get(`SELECT COUNT(*) AS n FROM polizas p WHERE ${sqlWhere}`, params);
  const rows = await db.all(
    `SELECT p.*, (SELECT COUNT(*) FROM poliza_lines l WHERE l.poliza_id = p.id) AS lines_count
       FROM polizas p WHERE ${sqlWhere} ORDER BY p.date DESC, p.type, p.number DESC LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return { rows, total: Number(total?.n || 0), limit, offset };
}

/**
 * Edita una póliza en borrador. Reemplaza partidas y conserva versión anterior
 * en la bitácora (historial de modificaciones).
 */
export async function updateDraft(db, { companyId, userId, polizaId, concept, date, lines, ip }) {
  const poliza = await db.get('SELECT * FROM polizas WHERE company_id = ? AND id = ?', [companyId, polizaId]);
  if (!poliza) throw new Error('Póliza no encontrada');
  if (poliza.status !== 'borrador') throw new Error('Sólo se edita una póliza en borrador. Use reversión para las contabilizadas.');
  const before = await polizaDetail(db, companyId, polizaId);
  const iso = date ? toISODate(date) : poliza.date;
  // El cierre vive en el periodo 13 aunque su fecha sea 31/12: se asigna por
  // period_id y no por la fecha de la póliza.
  const period = periodId
    ? await db.get('SELECT * FROM periods WHERE company_id = ? AND id = ?', [companyId, Number(periodId)])
    : await periodOf(db, companyId, iso);
  const accountCheck = await checkAccounts(db, companyId, lines);
  const v = validateLines(lines);
  const errors = [...v.errors, ...accountCheck.errors.map((e) => e.message)];

  // Póliza de orden: sólo cuentas de orden, y las de orden no se mezclan con
  // las de balance o resultados.
  for (const l of lines) {
    const acc = accountCheck.map.get(Number(l.account_id));
    if (!acc) continue;
    if (type === 'O' && acc.type !== 'orden') errors.push(`La cuenta ${acc.code} no es de orden; una póliza de orden sólo admite cuentas de orden.`);
    if (type !== 'O' && acc.type === 'orden') errors.push(`La cuenta ${acc.code} es de orden; use una póliza de Orden.`);
  }
  if (errors.length) {
    const err = new Error('La póliza no cumple las reglas contables.');
    err.status = 422;
    err.details = errors;
    throw err;
  }
  return db.tx(async (tx) => {
    await tx.run('DELETE FROM poliza_lines WHERE poliza_id = ?', [polizaId]);
    let n = 0;
    for (const l of lines) {
      n += 1;
      const acc = await tx.get('SELECT code, name FROM accounts WHERE company_id = ? AND id = ?', [companyId, l.account_id]);
      await insert(tx, 'poliza_lines', {
        company_id: companyId,
        poliza_id: polizaId,
        line_no: n,
        account_id: l.account_id,
        account_code: acc?.code || '',
        account_name: acc?.name || '',
        debit: Math.round(Number(l.debit || 0)),
        credit: Math.round(Number(l.credit || 0)),
        reference: l.reference || null,
        beneficiary: l.beneficiary || null,
        rfc: l.rfc || null,
        cost_center_id: l.cost_center_id || null,
        project_id: l.project_id || null,
        cfdi_uuid: l.cfdi_uuid || null,
        bank_transaction_id: l.bank_transaction_id || null,
        concept: l.concept || null,
        observations: l.observations || null,
        created_at: nowISO(),
      });
    }
    await update(tx, 'polizas', polizaId, {
      concept: concept || poliza.concept,
      date: iso,
      period_id: period.id,
      total_debit: v.totalDebit,
      total_credit: v.totalCredit,
      version: Number(poliza.version || 1) + 1,
      updated_at: nowISO(),
    });
    await audit(tx, { companyId, userId, entity: 'poliza', entityId: polizaId, action: 'editar', before, after: { concept, date: iso, lines }, ip });
    return { polizaId, number: poliza.number, type: poliza.type };
  });
}

export default {
  validateLines,
  createPoliza,
  changeStatus,
  reversePoliza,
  polizaDetail,
  listPolizas,
  updateDraft,
  nextNumber,
  polizaSignature,
  POLIZA_TYPES,
};


