/**
 * E2 · Conciliación bancaria (entrega 1: emparejamiento con nivel de confianza).
 *
 * Para cada movimiento del estado de cuenta propone con qué documento se
 * explica: una factura 1:1, una factura pagada en parte, un cobro que cubre
 * varias facturas (1:N) o una comisión bancaria con su IVA. Cada propuesta
 * lleva puntaje, nivel (alta/media/ambigua) y las razones por las que se
 * propone, para que el contador acepte o descarte con la evidencia a la vista.
 *
 * Aceptar amarra el movimiento con la factura y propone la póliza en BORRADOR
 * con las reglas del Contabilizador; si no hay regla, avisa y no contabiliza.
 */

import { suggestMatches, associate, unassociate, buildProposal, commitProposal } from './contabilizador.js';
import { insert, update } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const NIVELES = { alta: 80, media: 60 };

const sinAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dias = (a, b) => Math.round(Math.abs(new Date(a) - new Date(b)) / 86400000);

/** Comisión bancaria, IVA de la comisión, o nada. */
export function clasificarComision(tx) {
  const texto = sinAcento(`${tx.description || ''} ${tx.referencia || tx.reference || ''}`);
  const monto = Math.abs(Number(tx.amount) || 0);
  const esIva = /iva\s*(de\s*)?comisi|iva\s+16%/.test(texto);
  const esComision = /comisi|afirmacion|manejo de cuenta|cuota banc/.test(texto);
  if (!esComision && !esIva) return null;
  if (monto === 0) return null;
  // El IVA de la comisión es una entrada o salida pequeño derivado: 16% de un
  // cargo anterior por comisión. Se marca aparte para no confundirlo con una
  // factura.
  const tipo = esIva ? 'iva_comision' : 'comision';
  return {
    tipo,
    score: 90,
    reasons: [tipo === 'iva_comision'
      ? 'El texto corresponde al IVA de una comisión bancaria (no es una factura).'
      : 'El texto corresponde a una comisión bancaria (no es una factura).'],
  };
}

function nivel(score) {
  if (score >= NIVELES.alta) return 'alta';
  if (score >= NIVELES.media) return 'media';
  return 'ambigua';
}

/**
 * Propuestas para un estado de cuenta completo.
 * @param {object} opts { statementId, days = 5, minScore = 50 }
 */
export async function propuestasDelEstado(db, companyId, { statementId, days: ventana = 5, minScore = 50 } = {}) {
  const txs = await db.all(
    'SELECT * FROM bank_transactions WHERE company_id = ? AND statement_id = ? ORDER BY date, id',
    [companyId, statementId],
  );
  const salida = [];
  for (const tx of txs) {
    const ya = await db.get(
      "SELECT COUNT(*) AS n FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'confirmada'",
      [companyId, tx.id],
    );
    if (Number(ya.n) > 0) {
      salida.push({ transactionId: tx.id, date: tx.date, amount: tx.amount, estado: 'ya_asociado', propuestas: [] });
      continue;
    }

    const comision = clasificarComision(tx);
    if (comision) {
      salida.push({
        transactionId: tx.id, date: tx.date, amount: tx.amount, estado: 'propuesta',
        propuestas: [{ tipo: comision.tipo, nivel: 'alta', score: comision.score, razones: comision.reasons, cfdiIds: [], montos: [] }],
      });
      continue;
    }

    const { candidates, direction } = await suggestMatches(db, companyId, tx.id, { limit: 16 });
    const amount = Math.abs(Number(tx.amount));
    const cerca = candidates.filter((c) => dias(tx.date, c.fecha) <= ventana);

    const lista = [];
    for (const c of cerca) {
      const d = dias(tx.date, c.fecha);
      // El puntaje del motor ya pondera importe, fecha, RFC, nombre y
      // referencia; aquí sólo se castiga quedar fuera de la ventana pactada.
      let score = c.score + (d <= ventana ? 0 : -20);
      score = Math.max(0, Math.min(100, score));
      let tipo = '1:1';
      if (c.pending > 0 && amount < c.pending) tipo = 'parcial';
      if (c.pending > 0 && amount > c.pending) tipo = 'anticipo';
      const razones = [...c.reasons];
      if (d > ventana) razones.push(`La fecha está a ${d} días, fuera de la ventana configurada (±${ventana}).`);
      // Un pago parcial se identifica por el RFC o el nombre del tercero: el
      // importe no puede coincidir (es menor al saldo) y aun así es una
      // propuesta válida que el contador debe ver.
      const identifica = razones.some((r) => /RFC .* aparece|nombre del tercero se parece/.test(r));
      if (tipo === 'parcial' && identifica) {
        score = Math.max(score, 65);
        razones.push('El importe es menor al saldo, pero el RFC o el nombre identifica al tercero: pago parcial.');
      }
      // Lo que se aplica a la factura nunca puede pasar de su saldo pendiente.
      // Si el movimiento es mayor (anticipo), el excedente queda como saldo a
      // favor del tercero: se dice en la propuesta, no se aplica de más.
      const aplicado = Math.min(amount, c.pending);
      if (tipo === 'anticipo' && identifica) {
        score = Math.max(score, 60);
        razones.push('El importe es mayor al saldo, pero el RFC o el nombre identifica al tercero: pago con anticipo.');
      }
      if (amount > c.pending) {
        razones.push(`Se aplican ${(c.pending / 100).toFixed(2)} al saldo de la factura; el excedente de ${((amount - c.pending) / 100).toFixed(2)} queda como saldo a favor del tercero.`);
      }
      lista.push({ tipo, nivel: nivel(score), score, razones, cfdiIds: [c.cfdi_id], montos: [aplicado], cfdi: c });
    }

    // 1:N — un solo cobro/pago que cubre varias facturas: la suma exacta de
    // dos o tres saldos pendientes igual al importe del movimiento.
    const abiertos = cerca.filter((c) => c.pending > 0 && c.pending < amount).sort((a, b) => b.pending - a.pending).slice(0, 12);
    for (let i = 0; i < abiertos.length; i += 1) {
      for (let j = i + 1; j < abiertos.length; j += 1) {
        if (abiertos[i].pending + abiertos[j].pending === amount) {
          const identifica = (c) => c.reasons.some((r) => /RFC .* aparece|nombre del tercero se parece/.test(r));
          let score = 60;
          if (dias(tx.date, abiertos[i].fecha) <= ventana && dias(tx.date, abiertos[j].fecha) <= ventana) score += 10;
          if (identifica(abiertos[i]) && identifica(abiertos[j])) score += 20;
          score = Math.min(100, score);
          lista.push({
            tipo: '1:N', nivel: nivel(score), score,
            razones: [
              `La suma de dos facturas pendientes (${(abiertos[i].pending / 100).toFixed(2)} + ${(abiertos[j].pending / 100).toFixed(2)}) coincide exactamente con el movimiento.`,
              ...abiertos[i].reasons.slice(0, 1),
            ],
            cfdiIds: [abiertos[i].cfdi_id, abiertos[j].cfdi_id],
            montos: [abiertos[i].pending, abiertos[j].pending],
            cfdi: null,
          });
        }
      }
    }

    const propuestas = lista
      .filter((p) => p.score >= minScore)
      .sort((a, b) => b.score - a.score || b.cfdiIds.length - a.cfdiIds.length)
      .slice(0, 6);

    salida.push({
      transactionId: tx.id, date: tx.date, amount: tx.amount, direction,
      estado: propuestas.length ? 'propuesta' : 'sin_propuesta',
      propuestas,
    });
  }
  return salida;
}

/** Guarda las propuestas (idempotente): borra las anteriores no confirmadas. */
export async function guardarPropuestas(db, { companyId, userId, statementId, days = 5, minScore = 50 }) {
  const resultado = await propuestasDelEstado(db, companyId, { statementId, days, minScore });
  let guardadas = 0;
  let idsPropuesta = Number((await db.get('SELECT COALESCE(MAX(id), 0) AS n FROM transaction_matches'))?.n || 0);
  await db.tx(async (t) => {
    for (const fila of resultado) {
      await t.run(
        "DELETE FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta'",
        [companyId, fila.transactionId],
      );
      // Un descarte se recuerda por par movimiento-factura: esa factura no se
      // vuelve a proponer para ese movimiento salvo que se restablezcan.
      const descartadas = new Set(
        (await t.all(
          "SELECT cfdi_id FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'descartada'",
          [companyId, fila.transactionId],
        )).map((d) => Number(d.cfdi_id)),
      );
      // Se quitan también del detalle que ve la pantalla.
      fila.propuestas = fila.propuestas.filter((p) => !(p.cfdiIds.length && p.cfdiIds.every((id) => descartadas.has(Number(id)))));
      for (const p of fila.propuestas) {
        if (p.cfdiIds.length && p.cfdiIds.every((id) => descartadas.has(Number(id)))) continue;
        p.matchIds = [];
        p.proposalId = `${fila.transactionId}-${p.tipo}-${p.score}-${(idsPropuesta += 1)}`;
        for (let k = 0; k < p.cfdiIds.length; k += 1) {
          const cfdiId = p.cfdiIds[k];
          const nuevoId = await insert(t, 'transaction_matches', {
            company_id: companyId,
            transaction_id: fila.transactionId,
            cfdi_id: cfdiId,
            // El importe de cada fila es el que le toca a esa factura, no el
            // total del movimiento: en un 1:N de 23,200 son 11,600 y 11,600.
            amount: p.montos && p.montos[k] !== undefined ? p.montos[k] : Math.abs(Number(fila.amount)),
            proposal_id: p.proposalId,
            match_type: p.tipo,
            score: p.score,
            reasons: JSON.stringify(p.razones),
            status: 'propuesta',
            created_by: userId || null,
            created_at: nowISO(),
          });
          p.matchIds.push(nuevoId);
          guardadas += 1;
        }
      }
    }
  });
  return { movimientos: resultado.length, propuestas: guardadas, detalle: resultado };
}

/** Acepta una propuesta: la convierte en asociación confirmada. */
export async function aceptarPropuesta(db, { companyId, userId, matchId, ip, days = 5 }) {
  const m = await db.get('SELECT * FROM transaction_matches WHERE company_id = ? AND id = ?', [companyId, matchId]);
  if (!m) {
    const e = new Error('Propuesta no encontrada');
    e.status = 404;
    throw e;
  }
  // Se agrupa por el identificador de la propuesta, no por (puntaje, tipo):
  // dos propuestas distintas pueden empatar en puntaje y tipo.
  const grupo = m.proposal_id
    ? await db.all("SELECT * FROM transaction_matches WHERE company_id = ? AND proposal_id = ? AND status = 'propuesta'", [companyId, m.proposal_id])
    : [m];
  // associate() recibe pesos y los convierte a centavos; aquí se guardan centavos.
  const links = grupo.map((g) => ({ cfdiId: g.cfdi_id, amount: Number(g.amount) / 100, matchType: g.match_type, score: g.score, reasons: [] }));
  // Al confirmar se sustituyen las propuestas por la asociación real.
  await db.run(
    "DELETE FROM transaction_matches WHERE company_id = ? AND transaction_id = ? AND status = 'propuesta'",
    [companyId, m.transaction_id],
  );
  const r = await associate(db, { companyId, userId, transactionId: m.transaction_id, links, ip });
  // Las demás propuestas que usaban esas facturas ya no son válidas: la
  // factura pudo quedar saldada. Se recalculan.
  const recalculadas = await recalcularPropuestas(db, { companyId, cfdiIds: links.map((l) => l.cfdiId), days });

  // Puente con el Contabilizador: con la factura ya asociada se arma la
  // propuesta de póliza (usa las reglas del proveedor/cliente) y se deja en
  // BORRADOR para que el contador la revise. Si no hay regla, se avisa.
  let poliza = null;
  let aviso = null;
  try {
    const amounts = {};
    for (const l of links) amounts[l.cfdiId] = l.amount;
    const prop = await buildProposal(db, companyId, {
      transactionId: m.transaction_id,
      cfdiIds: links.map((l) => l.cfdiId),
      amounts,
    });
    if (prop.lines && prop.lines.length) {
      poliza = await commitProposal(db, { companyId, userId, proposal: prop, post: false, ip });
    } else {
      aviso = (prop.warnings || []).join(' ') || 'El movimiento no generó partidas contables.';
    }
  } catch (e) {
    aviso = e.message;
  }
  return { transactionId: m.transaction_id, ...r, recalculadas, poliza, aviso };
}

/** Descarta una propuesta (no toca la factura ni el movimiento). */
/**
 * Olvida los descartes de un estado de cuenta (o de toda la empresa) y vuelve
 * a proponer. Es el botón «Restablecer descartes».
 */
export async function restablecerDescartes(db, { companyId, userId, statementId = null, days = 5 }) {
  const filas = statementId
    ? await db.all(
      "SELECT m.id FROM transaction_matches m JOIN bank_transactions t ON t.id = m.transaction_id WHERE m.company_id = ? AND m.status = 'descartada' AND t.statement_id = ?",
      [companyId, statementId],
    )
    : await db.all("SELECT id FROM transaction_matches WHERE company_id = ? AND status = 'descartada'", [companyId]);
  for (const f of filas) await db.run('DELETE FROM transaction_matches WHERE id = ?', [f.id]);
  let propuestas = 0;
  if (statementId) {
    propuestas = (await guardarPropuestas(db, { companyId, userId, statementId, days })).propuestas;
  } else {
    const estados = await db.all('SELECT DISTINCT statement_id AS id FROM bank_transactions WHERE company_id = ? AND statement_id IS NOT NULL', [companyId]);
    for (const e of estados) propuestas += (await guardarPropuestas(db, { companyId, userId, statementId: e.id, days })).propuestas;
  }
  return { descartesOlvidados: filas.length, propuestas };
}

/**
 * Recalcula las propuestas de los estados de cuenta que usaban ciertas
 * facturas: si una quedó saldada deja de proponerse, y si sigue abierta se
 * vuelve a proponer con el saldo nuevo.
 */
export async function recalcularPropuestas(db, { companyId, cfdiIds = [], days = 5 }) {
  if (!cfdiIds.length) return 0;
  const ph = cfdiIds.map(() => '?').join(',');
  const filas = await db.all(
    `SELECT DISTINCT t.statement_id
       FROM transaction_matches m
       JOIN bank_transactions t ON t.id = m.transaction_id
      WHERE m.company_id = ? AND m.status = 'propuesta' AND m.cfdi_id IN (${ph}) AND t.statement_id IS NOT NULL`,
    [companyId, ...cfdiIds],
  );
  let n = 0;
  for (const f of filas) n += (await guardarPropuestas(db, { companyId, statementId: f.statement_id, days })).propuestas;
  return n;
}

export async function descartarPropuesta(db, { companyId, matchId }) {
  const m = await db.get('SELECT * FROM transaction_matches WHERE company_id = ? AND id = ?', [companyId, matchId]);
  if (!m) {
    const e = new Error('Propuesta no encontrada');
    e.status = 404;
    throw e;
  }
  await db.run(
    m.proposal_id
      ? "UPDATE transaction_matches SET status = 'descartada' WHERE company_id = ? AND proposal_id = ? AND status = 'propuesta'"
      : "UPDATE transaction_matches SET status = 'descartada' WHERE company_id = ? AND id = ? AND status = 'propuesta'",
    m.proposal_id ? [companyId, m.proposal_id] : [companyId, m.id],
  );
  return { transactionId: m.transaction_id, descartada: true };
}

export { unassociate };
