// Generador de PDF 1.4 sin dependencias externas.
// Fuentes base14 (Helvetica / Helvetica-Bold) con WinAnsiEncoding (cp1252).
// Streams sin comprimir para que el texto sea extraíble (visor, pdftotext o el lector propio).
import { Buffer } from 'node:buffer';

// --- Geometría de página (A4 en puntos) ---
const PAGE_SIZES = {
  portrait: { width: 595, height: 842 },
  landscape: { width: 842, height: 595 },
};
const MARGIN = 40;
const ROW_HEIGHT = 20; // altura fija de fila
const HEADER_BLOCK = 78; // bloque de encabezado repetido
const TABLE_HEAD_HEIGHT = 22;
const BOTTOM_RESERVED = 48; // pie de página
const FONT_SIZE = 8.5;
const LINE_HEIGHT = 9.6; // permite 2 líneas dentro de ROW_HEIGHT
const CELL_PAD = 4;

// --- cp1252: caracteres fuera de latin-1 que WinAnsi sí define ---
const CP1252 = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
  0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c,
  0x017e: 0x9e, 0x0178: 0x9f,
};

// Letras acentuadas -> letra base (para estimar ancho de glifo)
const ACCENT_BASE = {
  á: 'a', à: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a',
  Á: 'A', À: 'A', Â: 'A', Ä: 'A', Ã: 'A', Å: 'A',
  é: 'e', è: 'e', ê: 'e', ë: 'e', É: 'E', È: 'E', Ê: 'E', Ë: 'E',
  í: 'i', ì: 'i', î: 'i', ï: 'i', Í: 'I', Ì: 'I', Î: 'I', Ï: 'I',
  ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o', Ó: 'O', Ò: 'O', Ô: 'O', Ö: 'O', Õ: 'O',
  ú: 'u', ù: 'u', û: 'u', ü: 'u', Ú: 'U', Ù: 'U', Û: 'U', Ü: 'U',
  ñ: 'n', Ñ: 'N', ç: 'c', Ç: 'C', ý: 'y', ÿ: 'y', Ý: 'Y',
};

// Anchos AFM (unidades/1000) para códigos 32..126
// prettier-ignore
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// prettier-ignore
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
// Anchos especiales fuera de ASCII (¡ ¿ … y demás signos cp1252)
const EXTRA_WIDTHS = {
  161: 333, 191: 611, 8230: 1000, 8226: 350, 8211: 556, 8212: 1000,
  8216: 222, 8217: 222, 8220: 333, 8221: 333, 8364: 556,
};

/** Convierte un texto Unicode a una cadena de bytes cp1252 (1 char = 1 byte). */
function encodeCP1252(input) {
  const text = String(input ?? '');
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) {
      out += ch; // ASCII o latin-1: mismo byte
    } else if (CP1252[code] !== undefined) {
      out += String.fromCharCode(CP1252[code]);
    } else {
      out += '?'; // fuera de cp1252: sustituto explícito
    }
  }
  return out;
}

/** Escapa paréntesis y backslash dentro de una cadena PDF. */
function escapePdfText(bytes) {
  return bytes.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

// --- Medición de texto ---
function glyphWidth(code, bold) {
  const table = bold ? HELV_BOLD : HELV;
  if (code >= 32 && code <= 126) return table[code - 32];
  if (EXTRA_WIDTHS[code] !== undefined) return EXTRA_WIDTHS[code];
  const ch = String.fromCharCode(code);
  const base = ACCENT_BASE[ch];
  if (base) return table[base.charCodeAt(0) - 32];
  return 556;
}

function textWidth(text, size, bold) {
  const bytes = encodeCP1252(text);
  let total = 0;
  for (let i = 0; i < bytes.length; i++) total += glyphWidth(bytes.charCodeAt(i), bold);
  return (total * size) / 1000;
}

/** Recorta un texto añadiendo "…" para que quepa en maxWidth. */
function truncateToFit(text, maxWidth, size, bold) {
  const ellipsis = '…';
  if (textWidth(text, size, bold) <= maxWidth) return { text, truncated: false };
  if (textWidth(ellipsis, size, bold) > maxWidth) return { text: '', truncated: true };
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(text.slice(0, mid) + ellipsis, size, bold) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  const cut = text.slice(0, lo).replace(/\s+$/, '');
  return { text: cut + ellipsis, truncated: true };
}

/**
 * Ajusta el texto a la columna: wrap a máximo 2 líneas.
 * Si aún no cabe, corta con "…" y marca truncated = true (constancia).
 */
function wrapText(raw, maxWidth, size, bold, maxLines = 2) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { lines: [''], truncated: false };
  const words = text.split(' ');
  const lines = [];
  let i = 0;

  while (i < words.length) {
    let line = words[i];
    // Palabra sola más ancha que la columna: recortar y terminar.
    if (textWidth(line, size, bold) > maxWidth) {
      const cut = truncateToFit(line, maxWidth, size, bold);
      lines.push(cut.text);
      return { lines, truncated: true };
    }
    i++;
    while (i < words.length) {
      const candidate = `${line} ${words[i]}`;
      if (textWidth(candidate, size, bold) <= maxWidth) {
        line = candidate;
        i++;
      } else break;
    }
    if (i >= words.length) {
      lines.push(line);
      return { lines, truncated: false };
    }
    if (lines.length >= maxLines - 1) {
      // Última línea disponible: incluir resto y recortar con "…".
      const rest = `${line} ${words.slice(i).join(' ')}`;
      lines.push(truncateToFit(rest, maxWidth, size, bold).text);
      return { lines, truncated: true };
    }
    lines.push(line);
  }
  return { lines, truncated: false };
}

// --- Formato de celdas ---
function formatMoney(value, locale) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  const fmt = new Intl.NumberFormat(locale || 'es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // Negativos entre paréntesis, de forma consistente.
  return n < 0 ? `(${fmt.format(Math.abs(n))})` : fmt.format(n);
}

function formatInteger(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  return new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 }).format(n);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${pad2(value.getDate())}/${pad2(value.getMonth() + 1)}/${value.getFullYear()}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(value ?? '');
}

function formatDateTime(date) {
  return `${formatDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatCell(value, type, locale) {
  if (value === null || value === undefined || value === '') return '';
  if (type === 'money') return formatMoney(value, locale);
  if (type === 'integer') return formatInteger(value);
  if (type === 'date') return formatDate(value);
  return String(value);
}

function defaultAlign(type) {
  if (type === 'money' || type === 'integer') return 'right';
  if (type === 'date') return 'center';
  return 'left';
}

const num = (v) => (Math.round(v * 100) / 100).toString();

/** Reparte anchos proporcionalmente al ancho disponible, con mínimo legible. */
function layoutColumns(columns, available) {
  const weights = columns.map((c) => {
    const w = Number(c.width);
    return Number.isFinite(w) && w > 0 ? w : 1;
  });
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const widths = weights.map((w) => (available * w) / total);

  const MIN = 22;
  for (let pass = 0; pass < 5; pass++) {
    let deficit = 0;
    const flexible = [];
    for (let i = 0; i < widths.length; i++) {
      if (widths[i] < MIN) {
        deficit += MIN - widths[i];
        widths[i] = MIN;
      } else flexible.push(i);
    }
    if (deficit <= 0) break;
    const flexSum = flexible.reduce((a, i) => a + widths[i], 0);
    if (flexSum <= 0) break;
    for (const i of flexible) widths[i] -= (deficit * widths[i]) / flexSum;
  }

  // Normaliza exactamente al ancho disponible
  const sum = widths.reduce((a, b) => a + b, 0);
  const factor = sum > 0 ? available / sum : 1;
  let x = 0;
  return columns.map((c, i) => {
    const w = widths[i] * factor;
    const col = { ...c, x, w, align: c.align || defaultAlign(c.type) };
    x += w;
    return col;
  });
}

const isBold = (b) => b === true;

export function renderPdf(report) {
  const {
    title = '',
    subtitle = '',
    company = '',
    rfc = '',
    period = '',
    columns = [],
    rows = [],
    totals = null,
    summary = [],
    footerNote = '',
    generatedAt = new Date(),
    moneyLocale = 'es-MX',
    zebra = true,
  } = report || {};

  const orientation = report?.orientation === 'landscape' ? 'landscape' : 'portrait';
  const page = PAGE_SIZES[orientation];
  const available = page.width - MARGIN * 2;
  const cols = layoutColumns(columns, available);
  const tableHeaderTop = page.height - MARGIN - HEADER_BLOCK;
  const bottomLimit = MARGIN + BOTTOM_RESERVED;

  // --- Plan de filas (totales como fila en negritas) ---
  const items = rows.map((cells) => ({ cells, bold: false, total: false }));
  if (Array.isArray(totals) && totals.length) {
    items.push({ cells: totals, bold: true, total: true });
  }

  const rowsHeight = tableHeaderTop - TABLE_HEAD_HEIGHT - bottomLimit;
  const rowsPerPage = Math.max(1, Math.floor(rowsHeight / ROW_HEIGHT));

  const pages = [];
  for (let i = 0; i < items.length; i += rowsPerPage) {
    pages.push(items.slice(i, i + rowsPerPage));
  }
  if (!pages.length) pages.push([]);
  // Evita una página huérfana con sólo la fila de totales.
  const lastPage = pages[pages.length - 1];
  if (pages.length > 1 && lastPage.length === 1 && lastPage[0].total) {
    const prev = pages[pages.length - 2];
    if (prev.length > 1) lastPage.unshift(prev.pop());
  }

  // ¿Cabe el resumen bajo la última tabla? Si no, página adicional.
  const summaryList = Array.isArray(summary) ? summary.filter(Boolean) : [];
  const summaryHeight = summaryList.length ? summaryList.length * 13 + 24 : 0;
  const lastCount = pages[pages.length - 1].length;
  const yAfterRows = tableHeaderTop - TABLE_HEAD_HEIGHT - lastCount * ROW_HEIGHT;
  const summaryOnNewPage = summaryHeight > 0 && yAfterRows - summaryHeight < bottomLimit;
  if (summaryOnNewPage) pages.push([]);

  const totalPages = pages.length;

  // Pre-pasada: detecta si algún texto se recorta (leyenda única en el pie).
  let hasTruncation = false;
  for (const item of items) {
    item.cells.forEach((value, ci) => {
      const col = cols[ci];
      if (!col) return;
      const text = formatCell(value, col.type || 'text', moneyLocale);
      if (wrapText(text, col.w - CELL_PAD * 2, FONT_SIZE, isBold(item.bold), 2).truncated) {
        hasTruncation = true;
      }
    });
  }

  // --- Dibujo por página ---
  const drawText = (ops, text, x, y, size, bold, gray = 0) => {
    const s = escapePdfText(encodeCP1252(text));
    ops.push(
      `BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(gray)} g 1 0 0 1 ${num(x)} ${num(y)} Tm (${s}) Tj ET`,
    );
  };

  const drawLine = (ops, x1, y, x2, width = 0.6, gray = 0.55) => {
    ops.push(
      `${num(gray)} G ${num(width)} w ${num(x1)} ${num(y)} m ${num(x2)} ${num(y)} l S 0 G`,
    );
  };

  const drawHeader = (ops) => {
    const top = page.height - MARGIN;
    drawText(ops, title, MARGIN, top - 12, 14, true);
    let line = top - 26;
    if (subtitle) {
      drawText(ops, subtitle, MARGIN, line, 9.5, false);
      line -= 12;
    }
    const meta = [company, rfc ? `RFC: ${rfc}` : '', period].filter(Boolean).join('   •   ');
    if (meta) drawText(ops, meta, MARGIN, line, 9, false, 0.2);
    drawLine(ops, MARGIN, top - HEADER_BLOCK + 12, page.width - MARGIN, 1, 0.3);
  };

  const drawTableHeader = (ops) => {
    const top = tableHeaderTop;
    const y = top - TABLE_HEAD_HEIGHT;
    // Fondo gris claro de encabezado
    ops.push(`0.88 g ${num(MARGIN)} ${num(y)} ${num(available)} ${num(TABLE_HEAD_HEIGHT)} re f 0 g`);
    const parts = [];
    for (const col of cols) {
      const w = wrapText(col.header, col.w - CELL_PAD * 2, FONT_SIZE, true, 1);
      const text = w.truncated ? w.lines[0] : w.lines[0];
      const size = FONT_SIZE;
      let x = col.x + MARGIN + CELL_PAD;
      const tw = textWidth(text, size, true);
      if (col.align === 'right') x = col.x + MARGIN + col.w - CELL_PAD - tw;
      else if (col.align === 'center') x = col.x + MARGIN + (col.w - tw) / 2;
      drawText(ops, text, x, y + 7, size, true);
      parts.push(`0.6 G ${num(col.x + MARGIN)} ${num(y)} m ${num(col.x + MARGIN)} ${num(top)} l S 0 G`);
    }
    ops.push(...parts);
    drawLine(ops, MARGIN, y, page.width - MARGIN, 0.8, 0.3);
  };

  const drawRow = (ops, item, rowTop, index) => {
    const rowY = rowTop - ROW_HEIGHT;
    if (item.total) {
      // Línea superior doble para totales
      drawLine(ops, MARGIN, rowTop, page.width - MARGIN, 0.8, 0.2);
      drawLine(ops, MARGIN, rowTop - 2.5, page.width - MARGIN, 0.8, 0.2);
    } else if (zebra && index % 2 === 1) {
      ops.push(`0.965 g ${num(MARGIN)} ${num(rowY)} ${num(available)} ${num(ROW_HEIGHT)} re f 0 g`);
    }

    item.cells.forEach((value, ci) => {
      const col = cols[ci];
      if (!col) return;
      const type = col.type || 'text';
      const text = formatCell(value, type, moneyLocale);
      const bold = isBold(item.bold);
      const lines = wrapText(text, col.w - CELL_PAD * 2, FONT_SIZE, bold, 2).lines;
      const block = (lines.length - 1) * LINE_HEIGHT + FONT_SIZE;
      const base = rowTop - (ROW_HEIGHT - block) / 2 - FONT_SIZE * 0.78;
      for (let li = 0; li < lines.length; li++) {
        const lineText = lines[li];
        const tw = textWidth(lineText, FONT_SIZE, bold);
        let x = col.x + MARGIN + CELL_PAD;
        if (col.align === 'right') x = col.x + MARGIN + col.w - CELL_PAD - tw;
        else if (col.align === 'center') x = col.x + MARGIN + (col.w - tw) / 2;
        drawText(ops, lineText, x, base - li * LINE_HEIGHT, FONT_SIZE, bold);
      }
    });

    drawLine(ops, MARGIN, rowY, page.width - MARGIN, 0.4, 0.75);
  };

  const drawSummary = (ops, startY) => {
    if (!summaryList.length) return startY;
    const boxW = Math.min(240, available - 40);
    const x = MARGIN + available - boxW;
    const height = summaryList.length * 13 + 14;
    let sy = startY - 12;
    ops.push(
      `0.95 g ${num(x)} ${num(sy - height + 12)} ${num(boxW)} ${num(height)} re f 0.75 G 0.6 w ${num(x)} ${num(sy - height + 12)} ${num(boxW)} ${num(height)} re S 0 G`,
    );
    let lineY = sy - 2;
    for (const entry of summaryList) {
      const label = String(entry?.label ?? '');
      const value = String(entry?.value ?? '');
      drawText(ops, label, x + 8, lineY, 9, false, 0.15);
      const tw = textWidth(value, 9, true);
      drawText(ops, value, x + boxW - 8 - tw, lineY, 9, true);
      lineY -= 13;
    }
    drawLine(ops, x, lineY + 8, x + boxW, 0.4, 0.75);
    return lineY;
  };

  const drawFooter = (ops, pageNo) => {
    const y = MARGIN + 26;
    drawLine(ops, MARGIN, y + 12, page.width - MARGIN, 0.5, 0.75);
    let note = footerNote || '';
    if (hasTruncation) {
      note = note ? `${note}   •   "…" indica texto recortado por ancho` : '"…" indica texto recortado por ancho';
    }
    if (note) drawText(ops, note, MARGIN, y + 2, 7.5, false, 0.25);
    const pageLabel = `Página ${pageNo} de ${totalPages}`;
    const tw = textWidth(pageLabel, 7.5, false);
    drawText(ops, pageLabel, page.width - MARGIN - tw, y + 2, 7.5, false, 0.25);
    drawText(ops, `Generado: ${formatDateTime(generatedAt)}`, MARGIN, y - 10, 7.5, false, 0.4);
  };

  const pageContents = pages.map((pageItems, pi) => {
    const ops = [];
    drawHeader(ops);
    drawTableHeader(ops);
    let rowTop = tableHeaderTop - TABLE_HEAD_HEIGHT;
    pageItems.forEach((item, idx) => {
      drawRow(ops, item, rowTop, idx);
      rowTop -= ROW_HEIGHT;
    });
    // Solo la última página (o la extra) lleva el resumen
    if (pi === totalPages - 1) drawSummary(ops, rowTop);
    drawFooter(ops, pi + 1);
    return ops.join('\n');
  });

  return buildPdf({ page, pageContents });
}

/** Serializa los objetos, xref con offsets exactos y trailer. */
function buildPdf({ page, pageContents }) {
  const objects = [];
  const pageObjStart = 5; // 1 catálogo, 2 pages, 3-4 fuentes
  const kids = pageContents.map((_, i) => `${pageObjStart + i * 2} 0 R`).join(' ');

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageContents.length} >>`);
  objects.push(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  objects.push(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );

  pageContents.forEach((content) => {
    const streamLen = Buffer.byteLength(content, 'latin1');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ProcSet [/PDF /Text] >> ` +
        `/Contents ${objects.length + 2} 0 R >>`,
    );
    objects.push(`<< /Length ${streamLen} >>\nstream\n${content}\nendstream`);
  });

  const chunks = [];
  let offset = 0;
  const offsets = [];
  const push = (s) => {
    chunks.push(s);
    offset += Buffer.byteLength(s, 'latin1');
  };

  push('%PDF-1.4\n');
  push('%\xe2\xe3\xcf\xd3\n'); // marca binaria de alto bit

  objects.forEach((body, i) => {
    offsets[i + 1] = offset;
    push(`${i + 1} 0 obj\n${body}\nendobj\n`);
  });

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  push(xref);
  push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return Buffer.from(chunks.join(''), 'latin1');
}

export default renderPdf;
