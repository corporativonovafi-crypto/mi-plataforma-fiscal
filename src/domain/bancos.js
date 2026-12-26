/**
 * Bancos: importación de estados de cuenta con mapeo de columnas por banco,
 * vista previa, detección de duplicados y saldos inicial/final.
 *
 * Formatos:
 *  - CSV / TXT delimitado (coma, punto y coma, tabulador, pipe).
 *  - XLSX / XLSX (lector propio, sin dependencias).
 *  - PDF: se lee en JavaScript (sin `pdftotext`). Si el PDF es un escaneo se
 *    rechaza con instrucción explícita; no se inventan movimientos.
 */

import { pdfToText } from './pdftext.js';
import { readXlsx } from '../export/xlsx.js';
import { insert, update } from '../db/index.js';
import { nowISO, normalizeText, sha256, toCents, toISODate, json, safeJsonParse } from '../core/util.js';
import { saveFile } from '../core/storage.js';

/* ------------------------------ CSV / TXT ------------------------------- */

/** Parser CSV con comillas dobles y saltos de línea dentro de comillas. */
export function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter && delimiter !== '\n') {
      pushField();
    } else if (ch === '\n') {
      pushRow();
    } else if (ch === '\r') {
      /* se ignora, el \n cierra la fila */
    } else field += ch;
  }
  if (field.length || row.length) pushRow();
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/** Detecta el delimitador dominante en las primeras líneas. */
export function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).slice(0, 15).join('\n');
  const candidates = [';', ',', '\t', '|'];
  let best = ',';
  let bestScore = -1;
  for (const d of candidates) {
    const counts = sample.split(/\r?\n/).map((l) => l.split(d).length - 1);
    const positive = counts.filter((c) => c > 0);
    if (!positive.length) continue;
    const avg = positive.reduce((a, b) => a + b, 0) / positive.length;
    const consistency = positive.length / Math.max(counts.length, 1);
    const score = avg * consistency;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/* ------------------------------ Mapeo ---------------------------------- */

const SYNONYMS = {
  date: ['fecha', 'fecha operacion', 'fecha de operacion', 'dia', 'date', 'fecha movimiento', 'f operacion'],
  reference: ['referencia', 'ref', 'folio', 'numero de operacion', 'autorizacion', 'rastreo', 'clave de rastreo'],
  description: ['descripcion', 'concepto', 'detalle', 'descripcion de la operacion', 'movimiento', 'operacion', 'leyenda'],
  beneficiary: ['beneficiario', 'nombre', 'ordenante', 'contraparte', 'tercero'],
  deposit: ['deposito', 'depositos', 'abono', 'abonos', 'credito', 'haber', 'ingreso', 'monto abono'],
  withdrawal: ['retiro', 'retiros', 'cargo', 'cargos', 'debito', 'debe', 'egreso', 'monto cargo'],
  amount: ['importe', 'monto', 'cantidad', 'amount', 'valor'],
  balance: ['saldo', 'saldo final', 'saldo despues', 'balance'],
};

/**
 * Sugiere el mapeo columna->campo a partir de los encabezados.
 * Devuelve {mapping, headerRow, confidence}.
 */
export function suggestMapping(rows) {
  let bestHeader = 0;
  let bestMapping = {};
  let bestScore = -1;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cells = rows[r].map((c) => normalizeText(c).toLowerCase());
    const mapping = {};
    let hits = 0;
    for (const [field, names] of Object.entries(SYNONYMS)) {
      const idx = cells.findIndex((c) => names.some((n) => c === n || c.includes(n)));
      if (idx > -1) {
        mapping[field] = idx;
        hits += 1;
      }
    }
    if (hits > bestScore) {
      bestScore = hits;
      bestHeader = r;
      bestMapping = mapping;
    }
  }
  const confidence = Math.min(100, Math.round((bestScore / 6) * 100));
  return { mapping: bestMapping, headerRow: bestHeader, confidence };
}

/** Convierte filas crudas en movimientos normalizados. */
export function mapTransactions(rows, { mapping, headerRow = 0, decimalStyle = 'mx', signConvention = 'columns' }) {
  const out = [];
  const errors = [];
  const get = (row, field) => (mapping[field] === undefined ? '' : String(row[mapping[field]] ?? '').trim());
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.length) continue;
    const dateRaw = get(row, 'date');
    const isoDate = toISODate(dateRaw);
    if (!isoDate) {
      // filas de totales, encabezados repetidos o notas al pie
      if (row.some((c) => String(c).trim() !== '')) errors.push({ row: r + 1, reason: `Fecha no reconocida: "${dateRaw}"` });
      continue;
    }
    let deposit = 0;
    let withdrawal = 0;
    if (signConvention === 'single') {
      const amt = toCents(get(row, 'amount'), decimalStyle);
      if (amt >= 0) deposit = amt;
      else withdrawal = -amt;
    } else {
      deposit = Math.abs(toCents(get(row, 'deposit'), decimalStyle));
      withdrawal = Math.abs(toCents(get(row, 'withdrawal'), decimalStyle));
    }
    if (!deposit && !withdrawal) {
      errors.push({ row: r + 1, reason: 'Movimiento sin importe' });
      continue;
    }
    out.push({
      date: isoDate,
      reference: get(row, 'reference'),
      description: get(row, 'description'),
      beneficiary: get(row, 'beneficiary'),
      deposit,
      withdrawal,
      amount: deposit - withdrawal,
      balance: mapping.balance !== undefined ? toCents(get(row, 'balance'), decimalStyle) : null,
      row_index: r,
    });
  }
  return { transactions: out, errors };
}

/* ------------------------------- Lectura -------------------------------- */

function exportPdfToText(buffer) {
  // Sin binarios externos: se lee el PDF en JavaScript. Un escaneo no tiene
  // texto y se rechaza con instrucción explícita, en vez de inventar filas.
  const texto = pdfToText(buffer);
  if (!texto.trim()) {
    const err = new Error(
      'El PDF no tiene texto seleccionable (parece un escaneo). Exporte el estado de cuenta a CSV o XLSX desde el portal del banco e impórtelo.',
    );
    err.status = 422;
    throw err;
  }
  return texto;
}

/**
 * Lee el archivo y devuelve filas crudas + sugerencia de mapeo.
 * No escribe nada: sirve para la vista previa.
 */
export function previewStatement(buffer, filename = '', { format } = {}) {
  const ext = (format || filename.split('.').pop() || '').toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm') {
    const wb = readXlsx(buffer);
    const sheet = wb.sheets[0];
    if (!sheet) throw new Error('El libro no tiene hojas');
    const rows = sheet.rows.filter((r) => r.some((c) => String(c).trim() !== ''));
    const suggestion = suggestMapping(rows);
    return { format: 'xlsx', sheetName: sheet.name, sheets: wb.sheets.map((s) => s.name), rows, ...suggestion };
  }
  if (ext === 'xls') {
    const err = new Error('El formato .xls (Excel 97-2003 binario) no se lee directamente. Guarde el archivo como .xlsx o .csv.');
    err.status = 422;
    throw err;
  }
  if (ext === 'pdf') {
    const text = exportPdfToText(buffer);
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    // El PDF no trae delimitadores: se parte por 2+ espacios.
    const rows = lines.map((l) => l.trim().split(/\s{2,}/));
    const suggestion = suggestMapping(rows);
    if (suggestion.confidence < 50) {
      const err = new Error('El PDF se convirtió a texto pero no se reconocieron las columnas. Use un perfil de importación manual o exporte a CSV.');
      err.status = 422;
      err.details = { sample: rows.slice(0, 8) };
      throw err;
    }
    return { format: 'pdf', rows, ...suggestion, note: 'Texto extraído del PDF en el servidor; revise la vista previa antes de confirmar.' };
  }
  const text = buffer.toString('utf8');
  const delimiter = detectDelimiter(text);
  const rows = parseDelimited(text, delimiter);
  const suggestion = suggestMapping(rows);
  return { format: ext === 'txt' ? 'txt' : 'csv', delimiter, rows, ...suggestion };
}

/* ----------------------------- Importación ------------------------------ */

/** Clave de duplicado: identifica el movimiento, no la fila. */
function dedupeBase(companyId, bankAccountId, tx) {
  return sha256(
    [companyId, bankAccountId, tx.date, Number(tx.amount), normalizeText(tx.description), normalizeText(tx.reference)].join('|'),
  );
}

/**
 * Registra el estado de cuenta y sus movimientos.
 * Los duplicados exactos (mismo archivo o archivo repetido) se omiten y se reportan.
 */
export async function importStatement(
  db,
  { companyId, bankAccountId, userId, buffer, filename, year, month, mapping, headerRow = 0, decimalStyle = 'mx', signConvention = 'columns', format },
) {
  const preview = previewStatement(buffer, filename, { format });
  const effectiveMapping = mapping && Object.keys(mapping).length ? mapping : preview.mapping;
  // Ojo: el índice 0 es falsy; se compara contra undefined, no con !valor.
  if (effectiveMapping.date === undefined || (effectiveMapping.deposit === undefined && effectiveMapping.amount === undefined)) {
    const err = new Error('El mapeo debe incluir al menos fecha y (depósito + retiro) o importe.');
    err.status = 422;
    throw err;
  }
  const { transactions, errors } = mapTransactions(preview.rows, { mapping: effectiveMapping, headerRow, decimalStyle, signConvention });
  if (!transactions.length) {
    const err = new Error('No se detectaron movimientos con el mapeo indicado. Revise la vista previa y ajuste las columnas.');
    err.status = 422;
    throw err;
  }

  const fileHash = sha256(buffer);
  const fileId = await saveFile(db, {
    companyId,
    kind: 'estado_cuenta',
    name: filename,
    mime: format || 'application/octet-stream',
    data: buffer,
    userId,
  });

  const period = { year: Number(year) || Number(transactions[0].date.slice(0, 4)), month: Number(month) || Number(transactions[0].date.slice(5, 7)) };
  const lastBalance = [...transactions].reverse().find((t) => t.balance !== null && t.balance !== undefined)?.balance ?? null;
  const sumAmount = transactions.reduce((a, t) => a + t.amount, 0);
  const opening = lastBalance !== null ? lastBalance - sumAmount : null;
  const closing = lastBalance !== null ? lastBalance : opening !== null ? opening + sumAmount : null;

  let statement = await db.get('SELECT * FROM bank_statements WHERE company_id = ? AND bank_account_id = ? AND year = ? AND month = ? AND file_hash = ?', [
    companyId,
    bankAccountId,
    period.year,
    period.month,
    fileHash,
  ]);
  if (statement) {
    // Mismo archivo ya importado: se devuelve el existente en lugar de duplicar.
    return {
      statementId: statement.id,
      duplicatedFile: true,
      inserted: 0,
      skipped: transactions.length,
      errors,
      opening,
      closing,
      message: 'Este archivo ya había sido importado para la misma cuenta y periodo.',
    };
  }

  statement = insert(db, 'bank_statements', {
    company_id: companyId,
    bank_account_id: bankAccountId,
    year: period.year,
    month: period.month,
    file_id: fileId,
    file_name: filename,
    file_hash: fileHash,
    format: preview.format,
    row_count: transactions.length,
    opening_balance: opening,
    closing_balance: closing,
    status: 'importado',
    imported_by: userId || null,
    created_at: nowISO(),
  });
  const statementId = await statement;

  const counters = new Map();
  let inserted = 0;
  let skipped = 0;

  for (const tx of transactions) {
    const base = dedupeBase(companyId, bankAccountId, tx);
    const occurrence = (counters.get(base) || 0) + 1;
    counters.set(base, occurrence);
    const dedupeHash = occurrence === 1 ? base : `${base}#${occurrence}`;
    const exists = await db.get('SELECT id FROM bank_transactions WHERE company_id = ? AND dedupe_hash = ?', [companyId, dedupeHash]);
    if (exists) {
      skipped += 1;
      continue;
    }
    await insert(db, 'bank_transactions', {
      company_id: companyId,
      bank_account_id: bankAccountId,
      statement_id: statementId,
      date: tx.date,
      reference: tx.reference || null,
      description: tx.description || null,
      beneficiary: tx.beneficiary || null,
      deposit: tx.deposit,
      withdrawal: tx.withdrawal,
      amount: tx.amount,
      balance: tx.balance,
      currency: 'MXN',
      row_index: tx.row_index,
      dedupe_hash: dedupeHash,
      status: 'sin_contabilizar',
      matched_amount: 0,
      is_internal_transfer: 0,
      created_at: nowISO(),
      updated_at: nowISO(),
    });
    inserted += 1;
  }

  return {
    statementId,
    duplicatedFile: false,
    inserted,
    skipped,
    errors: errors.slice(0, 50),
    opening,
    closing,
    total: transactions.length,
  };
}

/** Lista movimientos bancarios con filtros (Panel A del Contabilizador). */
export async function listTransactions(db, companyId, filters = {}) {
  const where = ['t.company_id = ?'];
  const params = [companyId];
  if (filters.bankAccountId) {
    where.push('t.bank_account_id = ?');
    params.push(filters.bankAccountId);
  }
  if (filters.from) {
    where.push('t.date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('t.date <= ?');
    params.push(filters.to);
  }
  if (filters.status) {
    where.push('t.status = ?');
    params.push(filters.status);
  }
  if (filters.text) {
    where.push('(t.description LIKE ? OR t.reference LIKE ? OR t.beneficiary LIKE ?)');
    const t = `%${filters.text}%`;
    params.push(t, t, t);
  }
  if (filters.minAmount !== undefined && filters.minAmount !== '') {
    where.push('ABS(t.amount) >= ?');
    params.push(Math.round(Number(filters.minAmount) * 100));
  }
  if (filters.maxAmount !== undefined && filters.maxAmount !== '') {
    where.push('ABS(t.amount) <= ?');
    params.push(Math.round(Number(filters.maxAmount) * 100));
  }
  const limit = Math.min(Number(filters.limit) || 100, 1000);
  const offset = Number(filters.offset) || 0;
  const sqlWhere = where.join(' AND ');
  const total = await db.get(`SELECT COUNT(*) AS n FROM bank_transactions t WHERE ${sqlWhere}`, params);
  const rows = await db.all(
    `SELECT t.*, b.bank_name, b.alias AS bank_alias, b.account_number,
            (SELECT COUNT(*) FROM transaction_matches m WHERE m.transaction_id = t.id AND m.status <> 'descartada') AS matches,
            p.type AS poliza_type, p.number AS poliza_number
       FROM bank_transactions t
       LEFT JOIN bank_accounts b ON b.id = t.bank_account_id
       LEFT JOIN polizas p ON p.id = t.poliza_id
      WHERE ${sqlWhere}
      ORDER BY t.date DESC, t.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return { rows, total: Number(total?.n || 0), limit, offset };
}
