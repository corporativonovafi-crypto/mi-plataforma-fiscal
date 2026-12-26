/**
 * Utilidades transversales: dinero exacto, fechas, RFC, UUID, hashes.
 * Todo importe monetario viaja como entero de centavos. Nunca floats.
 */

import crypto from 'node:crypto';

/* ------------------------------- Dinero -------------------------------- */

/** Convierte cualquier entrada a centavos enteros. Lanza si no es numérico. */
export function toCents(value, style = 'mx') {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Importe inválido: ${value}`);
    return Math.round(value * 100);
  }
  let s = String(value).trim();
  if (!s) return 0;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[^\d.,+-]/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (s.includes(',') && s.includes('.')) {
    // El último separador es el decimal; el otro es de miles.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const parts = s.split(',');
    // "1,234" con 3 dígitos finales y estilo mx se interpreta como miles;
    // con 1 o 2 dígitos es decimal.
    if (style === 'eu' || parts[parts.length - 1].length !== 3) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, '');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Importe inválido: ${value}`);
  const cents = Math.round(n * 100);
  return negative ? -cents : cents;
}

export const fromCents = (cents) => (Number(cents || 0) / 100);
export const roundCents = (n) => Math.round(n);

/** Formato monetario mexicano: 1,234.56 */
export function money(cents, { sign = false, currency = '' } = {}) {
  const n = Number(cents || 0);
  const abs = Math.abs(n) / 100;
  const s = abs.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const body = n < 0 ? `-${s}` : sign ? `+${s}` : s;
  return currency ? `${body} ${currency}` : body;
}

export function moneyNumber(cents) {
  return fromCents(cents).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Aplica una tasa expresada en diezmilésimos (1600 = 16%). */
export const applyRate = (cents, rateE4) => Math.round((cents * rateE4) / 10000);

/** Suma segura de centavos. */
export const sumCents = (list) => list.reduce((a, b) => a + Number(b || 0), 0);

/* ------------------------------- Fechas -------------------------------- */

/** Convierte a ISO 'YYYY-MM-DD'. Acepta ISO, DD/MM/YYYY, DD-MM-YYYY y Date. */
export function toISODate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(s);
  if (m) {
    let [, d, mo, y] = m;
    if (y.length === 2) y = Number(y) > 60 ? `19${y}` : `20${y}`;
    if (Number(mo) > 12 && Number(d) <= 12) [d, mo] = [mo, d]; // tolera MM/DD si es inequívoco
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

/** DD/MM/AAAA para pantalla. */
export function dateMX(iso) {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
}

export function dateTimeMX(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const todayISO = () => new Date().toISOString().slice(0, 10);
export const nowISO = () => new Date().toISOString();

export function periodOf(isoDate) {
  const m = /^(\d{4})-(\d{2})/.exec(String(isoDate || ''));
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function periodLabel(year, month) {
  const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  return `${meses[Number(month) - 1] || '?'} ${year}`;
}

export const monthRange = (year, month) => {
  const y = Number(year);
  const m = Number(month);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${last}` };
};

/* -------------------------- RFC, UUID, hashes --------------------------- */

// Validación estructural. No se valida el dígito verificador: hacerlo con una
// tabla incompleta produciría rechazos falsos.
export function isValidRfc(rfc) {
  if (!rfc) return false;
  const s = String(rfc).trim().toUpperCase();
  if (s === 'XAXX010101000' || s === 'XEXX010101000') return true;
  return /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(s);
}

export const isGenericRfc = (rfc) => ['XAXX010101000', 'XEXX010101000'].includes(String(rfc || '').toUpperCase());

export function normalizeUuid(uuid) {
  return String(uuid || '').trim().toUpperCase();
}

export function isValidUuid(uuid) {
  return /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(String(uuid || '').trim());
}

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function xmlEscape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function safeJsonParse(text, fallback = null) {
  if (text === null || text === undefined || text === '') return fallback;
  if (typeof text === 'object') return text;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));

/** Normaliza texto para comparar (mayúsculas, sin acentos, sin signos). */
export function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Similitud 0..1 por tokens (Jaccard) para emparejar nombres de terceros. */
export function similarity(a, b) {
  const A = new Set(normalizeText(a).split(' ').filter(Boolean));
  const B = new Set(normalizeText(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / (A.size + B.size - inter);
}
