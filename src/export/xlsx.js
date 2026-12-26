/**
 * xlsx.js — lectura y escritura de archivos .xlsx (OOXML) sin dependencias externas.
 *
 * Solo usa módulos nativos de Node: node:zlib y node:buffer.
 *
 * Lector: abre el ZIP por el directorio central (EOCD), infla con inflateRawSync,
 * valida CRC32 y parsea el XML con un tokenizador mínimo propio.
 *
 * Escritor: arma el ZIP a mano (entradas deflate + CRC32 + fechas DOS válidas) y
 * genera el paquete OOXML completo.
 */

import { inflateRawSync, deflateRawSync } from 'node:zlib';

/* ------------------------------------------------------------------ */
/* CRC32                                                               */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC32 (polinomio invertido estándar de ZIP). */
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* ------------------------------------------------------------------ */
/* ZIP: lectura                                                        */
/* ------------------------------------------------------------------ */

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

/** Localiza el "End of central directory" recorriendo hacia atrás. */
function findEocd(buf) {
  const stop = Math.max(0, buf.length - 65557); // comentario máximo 64 KiB
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

/**
 * Devuelve un Map<nombreEntrada, BufferDescomprimido>.
 * Verifica CRC32 de cada entrada (detecta ZIP corrupto).
 */
export function readZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error('ZIP inválido: no se encontró el directorio central');

  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  if (ptr === 0xffffffff) throw new Error('ZIP64 no soportado (archivo demasiado grande)');

  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== SIG_CENTRAL) {
      throw new Error('ZIP inválido: entrada del directorio central corrupta');
    }
    const flags = buf.readUInt16LE(ptr + 8);
    const method = buf.readUInt16LE(ptr + 10);
    const crc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // entrada de directorio, sin contenido
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== SIG_LOCAL) {
      throw new Error(`ZIP inválido: cabecera local corrupta en "${name}"`);
    }
    // tamaños del directorio central: tolera data descriptors (flag bit 3)
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    if (raw.length !== compSize) throw new Error(`ZIP truncado en "${name}"`);

    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`Compresión no soportada (método ${method}) en "${name}"`);

    if (data.length !== uncompSize) throw new Error(`Tamaño inconsistente en "${name}"`);
    if (crc32(data) !== crc) throw new Error(`CRC32 inválido en "${name}"`);
    if (!(flags & 0x800) && /[^\x00-\x7f]/.test(name)) {
      // nombres no UTF-8: se conserva el texto decodificado igualmente
    }
    files.set(name, data);
  }
  return files;
}

/* ------------------------------------------------------------------ */
/* XML: tokenizador mínimo                                             */
/* ------------------------------------------------------------------ */

function findTagEnd(src, from) {
  let quote = 0;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = 0;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

const ATTR_RE = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttrs(src) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(src))) attrs[m[1]] = m[2] !== undefined ? m[2] : m[3];
  return attrs;
}

function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|lt|gt|amp|quot|apos);/g, (all, ent) => {
    switch (ent) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const cp = ent[1] === 'x' || ent[1] === 'X'
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
        if (!Number.isFinite(cp)) return all;
        try { return String.fromCodePoint(cp); } catch { return all; }
      }
    }
  });
}

/**
 * Parser XML tolerante → árbol {name, attrs, text, children}.
 * Ignora comentarios, PI, DOCTYPE y CDATA (su contenido se trata como texto).
 */
export function parseXml(src) {
  const root = { name: '#document', attrs: {}, text: '', children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const n = src.length;
  let i = 0;

  const pushText = (raw) => {
    if (!raw) return;
    top().text += decodeEntities(raw);
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { pushText(src.slice(i)); break; }
    if (lt > i) pushText(src.slice(i, lt));

    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      top().text += src.slice(lt + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<?', lt)) {
      const e = src.indexOf('?>', lt + 2);
      i = e < 0 ? n : e + 2;
    } else if (src.startsWith('<!', lt)) {
      // DOCTYPE: saltar respetando corchetes internos
      let depth = 0, j = lt;
      for (; j < n; j++) {
        const ch = src[j];
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (src.startsWith('</', lt)) {
      const e = src.indexOf('>', lt);
      if (e < 0) break;
      const name = src.slice(lt + 2, e).trim();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
      i = e + 1;
    } else {
      const e = findTagEnd(src, lt + 1);
      if (e < 0) break;
      let inner = src.slice(lt + 1, e);
      const selfClose = inner.endsWith('/');
      if (selfClose) inner = inner.slice(0, -1).trimEnd();
      const sp = inner.search(/\s/);
      const name = sp < 0 ? inner : inner.slice(0, sp);
      const node = { name, attrs: sp < 0 ? {} : parseAttrs(inner.slice(sp)), text: '', children: [] };
      top().children.push(node);
      if (!selfClose) stack.push(node);
      i = e + 1;
    }
  }
  return root;
}

const localName = (name) => {
  const i = name.indexOf(':');
  return i < 0 ? name : name.slice(i + 1);
};

/** Atributo por nombre local (acepta "r:id" o "id"). */
function attr(node, name) {
  if (!node || !node.attrs) return undefined;
  if (node.attrs[name] !== undefined) return node.attrs[name];
  const want = localName(name);
  for (const k of Object.keys(node.attrs)) {
    if (localName(k) === want) return node.attrs[k];
  }
  return undefined;
}

/** Primer descendiente con ese nombre local. */
function findFirst(node, name, out = { v: null }) {
  for (const c of node.children) {
    if (localName(c.name) === name) { out.v = c; return out.v; }
  }
  return null;
}

/** Todos los descendientes con ese nombre local (recursivo). */
function findAll(node, name, out = []) {
  for (const c of node.children) {
    if (localName(c.name) === name) out.push(c);
    if (c.children.length) findAll(c, name, out);
  }
  return out;
}

/** Texto concatenado de un nodo (incluye runs <r><t> y respeta xml:space). */
function nodeText(node) {
  if (!node) return '';
  let s = node.text || '';
  for (const c of node.children) s += nodeText(c);
  return s;
}

/** Texto de un nodo excluyendo subárboles indicados (p. ej. rPh fonéticos). */
function nodeTextSkip(node, skip) {
  if (!node) return '';
  const out = [node.text || ''];
  for (const c of node.children) {
    if (skip.includes(localName(c.name))) continue;
    out.push(nodeTextSkip(c, skip));
  }
  return out.join('');
}

/* ------------------------------------------------------------------ */
/* Lector .xlsx                                                        */
/* ------------------------------------------------------------------ */

const XML_DECODER = new TextDecoder('utf-8');

function xmlFrom(files, path) {
  const raw = files.get(path);
  if (!raw) return null;
  return parseXml(XML_DECODER.decode(raw).replace(/^\uFEFF/, ''));
}

/** Convierte un número crudo en string sin notación científica cuando es entero. */
function normalizeNumber(raw) {
  const t = String(raw).trim();
  if (!t) return '';
  if (/^[+-]?\d+$/.test(t)) return t[0] === '+' ? t.slice(1) : t;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(t)) return expandExponent(t);
  return t;
}

/** Despliega notación científica a notación decimal simple. */
function expandExponent(t) {
  const m = /^([+-]?)(\d+)(?:\.(\d*))?[eE]([+-]?\d+)$/.exec(t);
  if (!m) return t;
  const sign = m[1] === '-' ? '-' : '';
  const digits = m[2] + (m[3] || '');
  const pointPos = m[2].length + parseInt(m[4], 10);
  if (pointPos <= 0) return `${sign}0.${'0'.repeat(-pointPos)}${digits}`;
  if (pointPos >= digits.length) return sign + digits + '0'.repeat(pointPos - digits.length);
  return `${sign}${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
}

/** Índice de columna (base 0) a partir de la referencia: A→0, Z→25, AA→26. */
function colIndexOf(ref) {
  const m = /^([A-Z]+)/.exec(String(ref).toUpperCase());
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function rowIndexOf(ref) {
  const m = /(\d+)$/.exec(String(ref));
  return m ? parseInt(m[1], 10) : -1;
}

/** Normaliza el target de una relación a ruta absoluta dentro del ZIP. */
function resolveTarget(baseDir, target) {
  if (!target) return '';
  let t = target.replace(/\\/g, '/');
  if (t.startsWith('/')) return t.slice(1);
  if (t.startsWith('../') || baseDir === '') return t.replace(/^(\.\.\/)+/, '');
  const parts = `${baseDir}/${t}`.split('/');
  const stack = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') stack.pop();
    else stack.push(p);
  }
  return stack.join('/');
}

/**
 * Lee un .xlsx.
 * @param {Buffer|Uint8Array} buffer
 * @returns {{sheets: Array<{name: string, rows: string[][], rowsRaw: Array<Array<{type: string, value: string}|null>>}>}}
 */
export function readXlsx(buffer) {
  const files = readZip(buffer);

  // --- sharedStrings (opcional) ---
  let shared = [];
  const sstXml = xmlFrom(files, 'xl/sharedStrings.xml');
  if (sstXml) {
    // rPh = run fonético; no forma parte del valor visible
    shared = findAll(sstXml, 'si').map((si) => nodeTextSkip(si, ['rPh', 'phoneticPr']));
  }

  // --- workbook + rels ---
  const wbXml = xmlFrom(files, 'xl/workbook.xml');
  const relsXml = xmlFrom(files, 'xl/_rels/workbook.xml.rels');
  const rels = new Map();
  if (relsXml) {
    for (const rel of findAll(relsXml, 'Relationship')) {
      const id = attr(rel, 'Id');
      const target = attr(rel, 'Target');
      if (id && target) rels.set(id, resolveTarget('xl', target));
    }
  }

  const sheetDefs = [];
  if (wbXml) {
    for (const s of findAll(wbXml, 'sheet')) {
      sheetDefs.push({
        name: attr(s, 'name') || `Hoja${sheetDefs.length + 1}`,
        rid: attr(s, 'r:id') || attr(s, 'id'),
      });
    }
  }
  // Degradación: sin workbook utilizable, usar las hojas presentes en el ZIP
  if (!sheetDefs.length) {
    const found = [...files.keys()]
      .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const path of found) sheetDefs.push({ name: path.replace(/^.*\//, '').replace(/\.xml$/, ''), path });
  }

  const sheets = sheetDefs.map((def, idx) => {
    const path = def.path || rels.get(def.rid) || `xl/worksheets/sheet${idx + 1}.xml`;
    return { name: def.name, ...readSheet(files, path, shared) };
  });

  return { sheets };
}

/** Lee una hoja y devuelve {rows, rowsRaw} ya normalizados. */
function readSheet(files, path, shared) {
  const xml = xmlFrom(files, path) || xmlFrom(files, path.replace(/^xl\//, ''));
  const rows = [];
  const rowsRaw = [];
  if (!xml) return { rows, rowsRaw };

  const rowNodes = findAll(xml, 'row');
  let lastRow = 0;
  for (const rowNode of rowNodes) {
    let rIdx = rowIndexOf(attr(rowNode, 'r'));
    if (rIdx < 1) rIdx = lastRow + 1;
    lastRow = rIdx;
    const rPos = rIdx - 1;

    const cells = findAll(rowNode, 'c');
    let lastCol = -1;
    const values = [];
    const raws = [];

    for (const c of cells) {
      const ref = attr(c, 'r');
      let cIdx = ref ? colIndexOf(ref) : -1;
      if (cIdx < 0) cIdx = lastCol + 1;
      lastCol = cIdx;

      const t = attr(c, 't') || 'n';
      const vNode = findFirst(c, 'v');
      const isNode = findFirst(c, 'is');
      const vRaw = vNode ? nodeText(vNode) : '';
      let type = t;
      let value = '';

      switch (t) {
        case 's': {
          const idx = parseInt(vRaw, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
          type = 's';
          break;
        }
        case 'inlineStr':
          value = isNode ? nodeTextSkip(isNode, ['rPh', 'phoneticPr']) : vRaw;
          type = 'inlineStr';
          break;
        case 'str':
          value = vRaw; // resultado en caché de una fórmula
          type = 'str';
          break;
        case 'b':
          value = vRaw === '0' || vRaw === '' ? 'FALSE' : 'TRUE';
          type = 'b';
          break;
        case 'e':
          value = vRaw; // error tal cual (#N/A, #DIV/0!...)
          type = 'e';
          break;
        case 'd':
          value = vRaw; // fecha ISO (raro, pero válido)
          type = 'd';
          break;
        default:
          value = vRaw === '' ? '' : normalizeNumber(vRaw);
          type = 'n';
      }

      while (values.length < cIdx) values.push('');
      values[cIdx] = value;

      while (raws.length < cIdx) raws.push(null);
      raws[cIdx] = { type, value };
    }

    while (rows.length < rPos) rows.push([]);
    while (rowsRaw.length < rPos) rowsRaw.push([]);
    rows[rPos] = values;
    rowsRaw[rPos] = raws;
  }

  // Celdas combinadas: se ignoran (la fila/columna existen como cualquier otra)
  return { rows, rowsRaw };
}

/* ------------------------------------------------------------------ */
/* XML: utilidades de escape                                           */
/* ------------------------------------------------------------------ */

/** Caracteres de control no válidos en XML 1.0 (se eliminan). */
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Limpia controles y normaliza pares surrogados sueltos. */
function cleanXmlText(value) {
  let s = value == null ? '' : String(value);
  s = s.replace(INVALID_XML_CHARS, '');
  // surrogados sin pareja (no representables en XML)
  s = s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  return s;
}

/** Escapa texto/atributos XML. */
function esc(value) {
  return cleanXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Nombre de hoja válido para Excel (≤31, sin []:*?/\, único). */
function safeSheetName(name, used) {
  let base = cleanXmlText(name || 'Hoja')
    .replace(/[\\/?*[\]:]/g, '_')
    .trim()
    .slice(0, 31);
  if (!base) base = 'Hoja';
  let candidate = base;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${i++})`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/* ------------------------------------------------------------------ */
/* ZIP: escritura                                                      */
/* ------------------------------------------------------------------ */

// 2024-01-01 00:00:00 en formato MS-DOS (salida determinista)
const DOS_TIME = 0;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

/**
 * Construye un ZIP a partir de [{name, data}] con deflate + CRC32.
 * Nombres en UTF-8 (flag general purpose bit 11).
 * @returns {Buffer}
 */
export function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4); // versión necesaria
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL, 0);
    central.writeUInt16LE(20, 4); // versión que creó
    central.writeUInt16LE(20, 6); // versión necesaria
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comentario
    central.writeUInt16LE(0, 34); // disco
    central.writeUInt16LE(0, 36); // atributos internos
    central.writeUInt32LE(0, 38); // atributos externos
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + comp.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

/* ------------------------------------------------------------------ */
/* Escritor .xlsx                                                      */
/* ------------------------------------------------------------------ */

// Índices de estilo (celdaXfs)
const ST_DEFAULT = 0;
const ST_HEADER = 1;
const ST_MONEY = 2;
const ST_DATE = 3;
const ST_INTEGER = 4;
const ST_NUMBER = 0; // general

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/**
 * Fecha → número de serie de Excel (época 1899-12-30).
 * Si la fecha representa un día completo (medianoche UTC o local) se escribe
 * solo la parte entera, de modo que dd/mm/yyyy no arrastre fracciones por zona
 * horaria. Si trae hora real, se conserva la fracción del día.
 */
export function dateToSerial(date) {
  const utcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0
    && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  const localMidnight = date.getHours() === 0 && date.getMinutes() === 0
    && date.getSeconds() === 0 && date.getMilliseconds() === 0;

  const y = utcMidnight ? date.getUTCFullYear() : date.getFullYear();
  const m = utcMidnight ? date.getUTCMonth() : date.getMonth();
  const d = utcMidnight ? date.getUTCDate() : date.getDate();
  const days = Math.round((Date.UTC(y, m, d) - Date.UTC(1899, 11, 30)) / 86400000);
  if (utcMidnight || localMidnight) return days;

  const fraction = (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) / 86400;
  return days + fraction;
}

function stylesXml() {
  return XML_HEAD + `<styleSheet xmlns="${NS_MAIN}">
<numFmts count="3">
<numFmt numFmtId="164" formatCode="#,##0.00"/>
<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/>
<numFmt numFmtId="166" formatCode="#,##0"/>
</numFmts>
<fonts count="2">
<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/** Columna (base 0) → letras: 0→A, 25→Z, 26→AA. */
export function colName(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Clasifica el valor de una celda para decidir tipo y estilo. */
function cellKind(value, colType) {
  if (value instanceof Date) return { kind: 'date', style: ST_DATE };
  if (typeof value === 'boolean') return { kind: 'bool', style: ST_DEFAULT };
  if (typeof value === 'bigint') return { kind: 'number', style: colType === 'money' ? ST_MONEY : ST_NUMBER };
  if (typeof value === 'number' && Number.isFinite(value)) {
    switch (colType) {
      case 'money': return { kind: 'number', style: ST_MONEY };
      case 'date': return { kind: 'date', style: ST_DATE };
      case 'integer': return { kind: 'integer', style: ST_INTEGER };
      default: return { kind: 'number', style: ST_NUMBER };
    }
  }
  // texto: un número serializado como string se escribe como texto (no adivina)
  return { kind: 'text', style: ST_DEFAULT };
}

/** Serializa un número para XML (evita notación científica en enteros). */
function numToXml(n) {
  if (typeof n === 'bigint') return n.toString();
  if (Number.isInteger(n)) return n.toFixed(0);
  return String(n);
}

function cellXml(ref, value, colType) {
  if (value == null || value === '') return '';
  const { kind, style } = cellKind(value, colType);
  const s = style ? ` s="${style}"` : '';
  switch (kind) {
    case 'number':
    case 'integer':
      return `<c r="${ref}"${s}><v>${numToXml(value)}</v></c>`;
    case 'date': {
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) {
        return `<c r="${ref}"${style ? ' s="0"' : ''} t="inlineStr"><is><t>${esc(String(value))}</t></is></c>`;
      }
      return `<c r="${ref}"${s}><v>${numToXml(dateToSerial(d))}</v></c>`;
    }
    case 'bool':
      return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
    default:
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
  }
}

/** XML de una hoja de cálculo. */
function sheetXml(sheet, index, firstTab) {
  const columns = Array.isArray(sheet.columns) ? sheet.columns : [];
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  const hasHeader = columns.length > 0;

  // Tamaño de la rejilla
  let maxCols = columns.length;
  for (const r of rows) if (Array.isArray(r) && r.length > maxCols) maxCols = r.length;
  const totalRows = rows.length + (hasHeader ? 1 : 0);
  const lastCol = colName(Math.max(0, maxCols - 1));
  const lastRow = Math.max(1, totalRows);
  const dimension = `A1:${lastCol}${lastRow}`;

  const parts = [XML_HEAD + `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`];
  parts.push(`<dimension ref="${dimension}"/>`);

  // Vista: congelar encabezado si se pidió
  const freeze = Boolean(sheet.freezeHeader) && hasHeader;
  const tab = firstTab ? ' tabSelected="1"' : '';
  if (freeze) {
    parts.push(`<sheetViews><sheetView workbookViewId="0"${tab}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`);
  } else {
    parts.push(`<sheetViews><sheetView workbookViewId="0"${tab}><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>`);
  }
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');

  // Anchos de columna
  if (maxCols > 0) {
    parts.push('<cols>');
    for (let i = 0; i < maxCols; i++) {
      const w = columns[i] && Number.isFinite(Number(columns[i].width)) && columns[i].width > 0
        ? Number(columns[i].width)
        : 12;
      parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    }
    parts.push('</cols>');
  }

  parts.push('<sheetData>');
  let rowNum = 0;
  if (hasHeader) {
    rowNum = 1;
    const cells = columns.map((col, i) => {
      const text = col && col.header != null ? col.header : '';
      if (text === '') return '';
      return `<c r="${colName(i)}1" s="${ST_HEADER}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
    }).join('');
    parts.push(`<row r="1" spans="1:${Math.max(1, maxCols)}" ht="18" customHeight="1">${cells}</row>`);
  }

  for (const row of rows) {
    rowNum++;
    const values = Array.isArray(row) ? row : [row];
    let cells = '';
    for (let i = 0; i < values.length; i++) {
      const colType = columns[i] && columns[i].type ? columns[i].type : undefined;
      cells += cellXml(`${colName(i)}${rowNum}`, values[i], colType);
    }
    parts.push(`<row r="${rowNum}" spans="1:${Math.max(1, maxCols)}">${cells}</row>`);
  }
  parts.push('</sheetData>');

  // El rango de autofiltro incluye la fila de encabezado (como hace Excel)
  if (sheet.autoFilter && maxCols > 0 && rows.length > 0) {
    parts.push(`<autoFilter ref="A1:${lastCol}${lastRow}"/>`);
  }

  parts.push('<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>');
  parts.push('</worksheet>');
  return parts.join('');
}

function workbookXml(names) {
  const sheets = names
    .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  return XML_HEAD + `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
<fileVersion appName="xl" lastEdited="6" lowestEdited="6" rupBuild="14420"/>
<workbookPr defaultThemeVersion="124226"/>
<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="14400" activeTab="0"/></bookViews>
<sheets>${sheets}</sheets>
<calcPr calcId="171027"/>
</workbook>`;
}

function workbookRelsXml(count) {
  const rels = [];
  for (let i = 1; i <= count; i++) {
    rels.push(`<Relationship Id="rId${i}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`);
  }
  rels.push(`<Relationship Id="rId${count + 1}" Type="${NS_REL}/styles" Target="styles.xml"/>`);
  return XML_HEAD + `<Relationships xmlns="${NS_PKG_REL}">${rels.join('')}</Relationships>`;
}

function contentTypesXml(sheetCount) {
  const overrides = [
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
  ];
  for (let i = 1; i <= sheetCount; i++) {
    overrides.push(`<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  }
  return XML_HEAD + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${overrides.join('\n')}
</Types>`;
}

function rootRelsXml() {
  return XML_HEAD + `<Relationships xmlns="${NS_PKG_REL}">
<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="${NS_REL}/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
}

function corePropsXml() {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return XML_HEAD + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:creator>ERP</dc:creator><cp:lastModifiedBy>ERP</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

function appPropsXml(names) {
  const items = names.map((n) => `<vt:lpstr>${esc(n)}</vt:lpstr>`).join('');
  return XML_HEAD + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>ERP</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>
<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Hojas</vt:lpstr></vt:variant><vt:variant><vt:i4>${names.length}</vt:i4></vt:variant></vt:vector></HeadingPairs>
<TitlesOfParts><vt:vector size="${names.length}" baseType="lpstr">${items}</vt:vector></TitlesOfParts>
<Company></Company><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0300</AppVersion>
</Properties>`;
}

/**
 * Genera un .xlsx válido.
 * @param {{sheets: Array<{name: string, columns?: Array<{header: string, width?: number, type?: string}>, rows: any[][], freezeHeader?: boolean, autoFilter?: boolean}>}} options
 * @returns {Buffer}
 */
export function writeXlsx(options) {
  const input = options && Array.isArray(options.sheets) ? options.sheets : [];
  if (!input.length) throw new Error('writeXlsx requiere al menos una hoja (sheets vacío)');

  const used = new Set();
  const sheets = input.map((s) => ({
    name: safeSheetName(s && s.name, used),
    columns: s && s.columns,
    rows: (s && s.rows) || [],
    freezeHeader: Boolean(s && s.freezeHeader),
    autoFilter: Boolean(s && s.autoFilter),
  }));

  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml(sheets.length) },
    { name: '_rels/.rels', data: rootRelsXml() },
    { name: 'docProps/core.xml', data: corePropsXml() },
    { name: 'docProps/app.xml', data: appPropsXml(sheets.map((s) => s.name)) },
    { name: 'xl/workbook.xml', data: workbookXml(sheets.map((s) => s.name)) },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml(sheets.length) },
    { name: 'xl/styles.xml', data: stylesXml() },
  ];
  sheets.forEach((s, i) => {
    entries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, i, i === 0) });
  });

  return buildZip(entries);
}
