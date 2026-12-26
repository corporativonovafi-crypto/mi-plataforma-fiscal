/**
 * Asistente contable e integración de IA.
 *
 * Diseño deliberado: el asistente NO responde de memoria. Cada pregunta se
 * traduce a una consulta contra la base de la empresa y la respuesta se arma
 * con los registros obtenidos (citas verificables). Si un modelo externo está
 * configurado, sólo se usa para redactar sobre esos datos; nunca para generarlos.
 *
 * Aislamiento: todas las consultas llevan company_id. Una conversación de una
 * empresa no puede leer datos de otra, ni siquiera con un modelo externo,
 * porque el contexto que se envía ya viene filtrado.
 */

import crypto from 'node:crypto';
import { insert } from '../db/index.js';
import { nowISO, money, monthRange, safeJsonParse, dateMX } from '../core/util.js';
import { balanza as calcBalanza, estadoResultados } from './reportes.js';

/* ------------------------- Cifrado de claves API ------------------------ */

function deriveKey() {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 16) return null;
  return crypto.scryptSync(secret, 'erp-contable-ai', 32);
}

export function encryptSecret(plain) {
  const key = deriveKey();
  if (!key) throw new Error('Defina APP_SECRET (mínimo 16 caracteres) para guardar claves de IA de forma cifrada.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(payload) {
  const key = deriveKey();
  if (!key) throw new Error('APP_SECRET no configurado');
  const [v, ivB64, tagB64, dataB64] = String(payload).split(':');
  if (v !== 'v1') throw new Error('Formato de clave cifrada no reconocido');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

export async function saveProviderKey(db, { companyId, userId, provider, apiKey, baseUrl, model }) {
  const enc = encryptSecret(apiKey);
  const existing = await db.get('SELECT id FROM ai_provider_keys WHERE company_id = ? AND provider = ?', [companyId, provider]);
  if (existing) {
    await db.run('UPDATE ai_provider_keys SET key_encrypted=?, base_url=?, model=?, is_active=1, updated_at=? WHERE id=?', [
      enc,
      baseUrl || null,
      model || null,
      nowISO(),
      existing.id,
    ]);
    return existing.id;
  }
  return insert(db, 'ai_provider_keys', {
    company_id: companyId,
    provider,
    base_url: baseUrl || null,
    model: model || null,
    key_encrypted: enc,
    is_active: 1,
    created_at: nowISO(),
    updated_at: nowISO(),
  });
}

/** Proveedor activo (sin exponer la clave). */
export async function getProvider(db, companyId) {
  const row = await db.get('SELECT * FROM ai_provider_keys WHERE company_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1', [companyId]);
  if (!row) return null;
  return { provider: row.provider, baseUrl: row.base_url, model: row.model, key: decryptSecret(row.key_encrypted) };
}

/* ------------------------------ Consultas ------------------------------- */

async function q(db, sql, params) {
  return db.all(sql, params);
}

/**
 * Responde una pregunta con datos reales.
 * @returns {Promise<{answer:string, citations:Array, data:any, intent:string}>}
 */
export async function ask(db, companyId, company, { question, year, month }) {
  const text = String(question || '').toLowerCase();
  const y = Number(year);
  const m = Number(month);
  const { from, to } = monthRange(y, m);
  const citations = [];
  const cite = (type, id, label) => {
    if (!citations.some((c) => c.type === type && c.id === id)) citations.push({ type, id, label });
  };

  /* 1. Facturas pendientes de contabilizar */
  if (/pendient|sin contabilizar|no contabilizad/.test(text) && /factur|cfdi/.test(text)) {
    const rows = await q(
      db,
      `SELECT id, uuid, fecha, nombre_emisor, rfc_emisor, total, type FROM cfdi
        WHERE company_id = ? AND estado_contable IN ('sin_contabilizar','pendiente_asociacion') AND estado_sat='vigente'
        ORDER BY fecha DESC LIMIT 50`,
      [companyId],
    );
    rows.forEach((r) => cite('cfdi', r.id, `${r.uuid.slice(0, 8)} ${r.nombre_emisor || r.rfc_emisor} ${money(r.total)}`));
    const total = rows.reduce((a, r) => a + Number(r.total), 0);
    return {
      intent: 'cfdi_pendientes',
      answer: rows.length
        ? `Hay ${rows.length} CFDI sin contabilizar por ${money(total)}. Los más recientes: ${rows.slice(0, 5).map((r) => `${dateMX(r.fecha)} ${r.nombre_emisor || r.rfc_emisor} ${money(r.total)}`).join('; ')}.`
        : 'No hay CFDI pendientes de contabilizar.',
      citations,
      data: rows,
    };
  }

  /* 2. Movimientos sin póliza */
  if (/movimiento/.test(text) && /(sin p[oó]liza|no tienen p[oó]liza|pendient)/.test(text)) {
    const rows = await q(
      db,
      `SELECT id, date, description, beneficiary, amount FROM bank_transactions
        WHERE company_id = ? AND date BETWEEN ? AND ? AND poliza_id IS NULL AND is_internal_transfer = 0
        ORDER BY date DESC LIMIT 100`,
      [companyId, from, to],
    );
    rows.forEach((r) => cite('bank_transaction', r.id, `${dateMX(r.date)} ${r.description || r.beneficiary} ${money(r.amount)}`));
    return {
      intent: 'movimientos_sin_poliza',
      answer: rows.length
        ? `Hay ${rows.length} movimientos bancarios sin póliza en el periodo por ${money(rows.reduce((a, r) => a + Math.abs(Number(r.amount)), 0))} en valor absoluto.`
        : 'Todos los movimientos del periodo tienen póliza.',
      citations,
      data: rows,
    };
  }

  /* 3. Pólizas descuadradas */
  if (/p[oó]liza/.test(text) && /(descuadr|no cuadran|desbalance)/.test(text)) {
    const rows = await q(db, `SELECT id, type, number, date, total_debit, total_credit FROM polizas WHERE company_id = ? AND total_debit <> total_credit`, [companyId]);
    rows.forEach((r) => cite('poliza', r.id, `${r.type}-${r.number} ${dateMX(r.date)}`));
    return {
      intent: 'polizas_descuadradas',
      answer: rows.length ? `Hay ${rows.length} pólizas descuadradas: ${rows.map((r) => `${r.type}-${r.number}`).join(', ')}.` : 'No hay pólizas descuadradas: cargos = abonos en todas.',
      citations,
      data: rows,
    };
  }

  /* 4. Proveedores con saldos pendientes */
  if (/proveedor/.test(text) && /(saldo|pendiente|debe|adeudo)/.test(text)) {
    const rows = await q(
      db,
      `SELECT c.id, c.uuid, c.nombre_emisor, c.rfc_emisor, c.total, c.paid_amount, c.fecha, c.payment_status
         FROM cfdi c WHERE c.company_id = ? AND c.is_issued = 0 AND c.type='E' AND c.payment_status <> 'pagada' AND c.estado_sat='vigente'
         AND c.total > c.paid_amount ORDER BY c.fecha`,
      [companyId],
    );
    const byRfc = new Map();
    for (const r of rows) {
      const k = r.rfc_emisor;
      const acc = byRfc.get(k) || { rfc: k, nombre: r.nombre_emisor, pendiente: 0, facturas: 0 };
      acc.pendiente += Number(r.total) - Number(r.paid_amount || 0);
      acc.facturas += 1;
      byRfc.set(k, acc);
    }
    const list = [...byRfc.values()].sort((a, b) => b.pendiente - a.pendiente);
    rows.slice(0, 20).forEach((r) => cite('cfdi', r.id, `${r.rfc_emisor} ${money(Number(r.total) - Number(r.paid_amount || 0))}`));
    return {
      intent: 'saldos_proveedores',
      answer: list.length
        ? `${list.length} proveedores con saldo pendiente por ${money(list.reduce((a, x) => a + x.pendiente, 0))}. Mayores: ${list.slice(0, 5).map((x) => `${x.nombre || x.rfc} ${money(x.pendiente)}`).join('; ')}.`
        : 'No hay proveedores con saldo pendiente según los CFDI registrados.',
      citations,
      data: list,
    };
  }

  /* 5. Facturas pagadas en el mes */
  if (/(pagad|cobrad)/.test(text) && /(mes|periodo)/.test(text)) {
    const rows = await q(
      db,
      `SELECT c.id, c.uuid, c.nombre_emisor, c.total, c.fecha, c.paid_amount FROM cfdi c
        WHERE c.company_id = ? AND c.payment_status IN ('pagada','parcial') AND substr(c.fecha,1,7) = ?`,
      [companyId, `${y}-${String(m).padStart(2, '0')}`],
    );
    rows.forEach((r) => cite('cfdi', r.id, `${r.uuid.slice(0, 8)} ${money(r.paid_amount)}`));
    const paid = rows.reduce((a, r) => a + Number(r.paid_amount || 0), 0);
    return {
      intent: 'facturas_pagadas',
      answer: rows.length ? `${rows.length} facturas con pago registrado en el periodo por ${money(paid)}.` : 'No hay facturas con pago registrado en el periodo.',
      citations,
      data: rows,
    };
  }

  /* 6. Variación de gastos */
  if (/(gasto|variaci[oó]n|aument)/.test(text) && /(mes anterior|compar|variaci)/.test(text)) {
    const prevM = m === 1 ? 12 : m - 1;
    const prevY = m === 1 ? y - 1 : y;
    const cur = await calcBalanza(db, companyId, { from, to });
    const prevRange = monthRange(prevY, prevM);
    const prev = await calcBalanza(db, companyId, { from: prevRange.from, to: prevRange.to });
    const prevMap = new Map(prev.rows.map((r) => [r.code, r.balance]));
    const rows = cur.rows
      .filter((r) => r.type === 'gastos' || r.type === 'costos')
      .map((r) => {
        const before = prevMap.get(r.code) || 0;
        return { code: r.code, name: r.name, actual: r.balance, anterior: before, variacion: r.balance - before };
      })
      .filter((r) => r.actual !== 0 || r.anterior !== 0)
      .sort((a, b) => Math.abs(b.variacion) - Math.abs(a.variacion));
    const top = rows.slice(0, 6);
    top.forEach((r) => cite('account', r.code, `${r.code} ${r.name}`));
    return {
      intent: 'variacion_gastos',
      answer: top.length
        ? `Variación de gastos y costos ${prevM}/${prevY} → ${m}/${y}: ${top.map((r) => `${r.name}: ${money(r.variacion)}`).join('; ')}.`
        : 'No hay movimientos de gasto en ninguno de los dos periodos.',
      citations,
      data: rows,
    };
  }

  /* 7. Duplicados */
  if (/duplicad/.test(text)) {
    const dupCfdi = await q(
      db,
      `SELECT uuid, COUNT(*) n FROM cfdi WHERE company_id = ? GROUP BY uuid HAVING COUNT(*) > 1`,
      [companyId],
    );
    const dupTx = await q(
      db,
      `SELECT dedupe_hash, COUNT(*) n FROM bank_transactions WHERE company_id = ? GROUP BY dedupe_hash HAVING COUNT(*) > 1`,
      [companyId],
    );
    const dupPol = await q(
      db,
      `SELECT date, type, total_debit, COUNT(*) n FROM polizas WHERE company_id = ? AND status <> 'cancelada'
        GROUP BY date, type, total_debit HAVING COUNT(*) > 1`,
      [companyId],
    );
    return {
      intent: 'duplicados',
      answer:
        `CFDI duplicados por UUID: ${dupCfdi.length}. Movimientos bancarios duplicados: ${dupTx.length}. ` +
        `Pólizas con misma fecha, tipo e importe (posible duplicado): ${dupPol.length}. ` +
        'La base impide dos CFDI con el mismo UUID y dos movimientos con la misma huella.',
      citations: [],
      data: { dupCfdi, dupTx, dupPol },
    };
  }

  /* 8. Balanza */
  if (/balanza/.test(text)) {
    const bal = await calcBalanza(db, companyId, { from, to });
    return {
      intent: 'balanza',
      answer: `Balanza ${String(m).padStart(2, '0')}/${y}: ${bal.rows.length} cuentas con movimiento. Cargos ${money(bal.totals.debit)}, abonos ${money(bal.totals.credit)}. ${bal.balanced ? 'Cuadra.' : `No cuadra: diferencia ${money(bal.cuadre.diferencia)}.`}`,
      citations: [],
      data: bal,
    };
  }

  /* 9. Estado de resultados */
  if (/resultado|utilidad|p[eé]rdida/.test(text)) {
    const er = await estadoResultados(db, companyId, { from, to });
    return {
      intent: 'estado_resultados',
      answer: `Resultado ${String(m).padStart(2, '0')}/${y}: ingresos netos ${money(er.subtotals.ingresosNetos)}, costo ${money(er.subtotals.costoTotal)}, utilidad bruta ${money(er.subtotals.utilidadBruta)}, gastos de operación ${money(er.gastos.total)}, ${er.result.tipo.toLowerCase()} neta ${money(er.result.utilidadNeta)}.`,
      citations: [],
      data: er,
    };
  }

  /* 10. Movimientos sin soporte documental */
  if (/(sin soporte|sin document|sin factura)/.test(text)) {
    const rows = await q(
      db,
      `SELECT t.id, t.date, t.description, t.beneficiary, t.amount FROM bank_transactions t
        WHERE t.company_id = ? AND t.date BETWEEN ? AND ? AND t.is_internal_transfer = 0
          AND NOT EXISTS (SELECT 1 FROM transaction_matches m WHERE m.transaction_id = t.id AND m.status = 'confirmada')
        ORDER BY ABS(t.amount) DESC LIMIT 100`,
      [companyId, from, to],
    );
    rows.slice(0, 20).forEach((r) => cite('bank_transaction', r.id, `${dateMX(r.date)} ${r.description} ${money(r.amount)}`));
    return {
      intent: 'sin_soporte',
      answer: rows.length
        ? `${rows.length} movimientos del periodo no tienen CFDI asociado, por ${money(rows.reduce((a, r) => a + Math.abs(Number(r.amount)), 0))} en valor absoluto.`
        : 'Todos los movimientos del periodo tienen documento asociado.',
      citations,
      data: rows,
    };
  }

  /* 11. Cuentas contables del mes */
  if (/cuenta/.test(text) && /(revis|mes|contable)/.test(text)) {
    const sinAgrupador = await q(db, `SELECT code, name FROM accounts WHERE company_id = ? AND is_active = 1 AND sat_code IS NULL`, [companyId]);
    const sinMovimiento = await q(
      db,
      `SELECT a.code, a.name FROM accounts a WHERE a.company_id = ? AND a.is_active = 1 AND a.is_postable = 1
        AND NOT EXISTS (SELECT 1 FROM poliza_lines l WHERE l.account_id = a.id AND l.company_id = a.company_id) LIMIT 30`,
      [companyId],
    );
    return {
      intent: 'revision_cuentas',
      answer: `${sinAgrupador.length} cuentas activas no tienen código agrupador SAT. ${sinMovimiento.length} cuentas de detalle no tienen movimientos registrados (no es un error, sólo un aviso).`,
      citations: sinAgrupador.slice(0, 10).map((a) => ({ type: 'account', id: a.code, label: `${a.code} ${a.name}` })),
      data: { sinAgrupador, sinMovimiento },
    };
  }

  /* 12. Generar pólizas pendientes: sólo propone, no ejecuta sin autorización */
  if (/(genera|crea|prepara)/.test(text) && /p[oó]liza/.test(text)) {
    const rows = await q(
      db,
      `SELECT COUNT(*) n FROM bank_transactions WHERE company_id = ? AND date BETWEEN ? AND ? AND poliza_id IS NULL`,
      [companyId, from, to],
    );
    return {
      intent: 'generar_polizas',
      answer: `Puedo preparar las pólizas de ${Number(rows[0]?.n || 0)} movimientos sin póliza, pero no las contabilizo sin autorización. Ejecute "Procesar contabilidad del mes" o use el Contabilizador masivo; las pólizas se crean en borrador para su revisión.`,
      citations: [],
      data: { pendientes: Number(rows[0]?.n || 0) },
      requiresAction: 'procesar_mes',
    };
  }

  /* Sin intención reconocida */
  return {
    intent: 'no_reconocida',
    answer:
      'No encontré una consulta que pueda responder con datos verificables. Puedo responder sobre: CFDI pendientes, movimientos sin póliza, pólizas descuadradas, saldos de proveedores, facturas pagadas, variación de gastos, duplicados, balanza, estado de resultados, movimientos sin soporte y cuentas sin agrupador. Formule la pregunta con alguno de esos temas.',
    citations: [],
    data: null,
  };
}

/** Ejecuta la conversación y guarda el historial. */
export async function chat(db, { companyId, company, userId, question, conversationId, year, month }) {
  let convId = conversationId;
  if (!convId) {
    convId = await insert(db, 'ai_conversations', {
      company_id: companyId,
      user_id: userId || null,
      title: String(question).slice(0, 120),
      created_at: nowISO(),
      updated_at: nowISO(),
    });
  }
  await insert(db, 'ai_messages', { company_id: companyId, conversation_id: convId, role: 'user', content: question, created_at: nowISO() });
  const result = await ask(db, companyId, company, { question, year, month });
  await insert(db, 'ai_messages', {
    company_id: companyId,
    conversation_id: convId,
    role: 'assistant',
    content: result.answer,
    citations: JSON.stringify(result.citations),
    meta: JSON.stringify({ intent: result.intent }),
    created_at: nowISO(),
  });
  return { conversationId: convId, ...result };
}
