/**
 * Extracción de texto de un PDF en JavaScript puro (sin `pdftotext`).
 *
 * Cubre lo que traen los estados de cuenta bancarios: contenido con fuentes
 * simples, cadenas `(...)` o `<hex>` y operadores Tj / TJ, con flujos
 * comprimidos con FlateDecode. No interpreta fuentes CID ni imágenes: si el
 * PDF es un escaneo, devuelve texto vacío y quien llama lo informa; nunca se
 * inventan movimientos.
 */

import { inflateSync, inflateRawSync } from 'node:zlib';

/** Convierte los escapes de una cadena PDF a texto. */
function decodePdfString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') { out += ch; continue; }
    const next = raw[++i];
    switch (next) {
      case 'n': out += '\n'; break;
      case 'r': out += '\r'; break;
      case 't': out += '\t'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case '(': out += '('; break;
      case ')': out += ')'; break;
      case '\\': out += '\\'; break;
      case '\n': break;
      default:
        if (next >= '0' && next <= '7') {
          let oct = next;
          while (oct.length < 3 && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
          out += String.fromCharCode(parseInt(oct, 8));
        } else out += next;
    }
  }
  return out;
}

/** Lee las cadenas de un arreglo TJ: [(A) -200 (B)] TJ */
function decodeTjArray(body) {
  let out = '';
  const re = /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|-?\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(body))) {
    const tok = m[0];
    if (tok.startsWith('(')) out += decodePdfString(tok.slice(1, -1));
    else if (tok.startsWith('<')) {
      const hex = tok.slice(1, -1).replace(/\s+/g, '');
      for (let i = 0; i + 1 < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    } else if (Number(tok) < -120) out += ' ';
  }
  return out;
}

/** Texto de un flujo de contenido ya descomprimido. */
export function textFromContent(content) {
  const lineas = [];
  let actual = '';
  const pushLinea = () => { if (actual.trim()) lineas.push(actual.trimEnd()); actual = ''; };

  const re = /\((?:\\.|[^\\()])*\)\s*Tj|<[0-9A-Fa-f\s]+>\s*Tj|\[(?:[^\][]|\\.)*\]\s*TJ|(?:T\*|Td|TD|TL|'|")/g;
  let m;
  while ((m = re.exec(content))) {
    const tok = m[0];
    if (tok.endsWith('Tj')) {
      const s = tok.replace(/\s*Tj$/, '');
      actual += s.startsWith('(') ? decodePdfString(s.slice(1, -1)) : decodeTjArray(s);
    } else if (tok.endsWith('TJ')) {
      actual += decodeTjArray(tok.slice(tok.indexOf('['), tok.lastIndexOf(']') + 1));
    } else {
      pushLinea();
    }
  }
  pushLinea();
  return lineas.join('\n');
}

/** Flujos del PDF, descomprimidos cuando corresponde. */
function streams(buffer) {
  const out = [];
  const raw = buffer.toString('latin1');
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end === -1) break;
    const slice = Buffer.from(raw.slice(start, end), 'latin1');
    const dict = raw.slice(Math.max(0, m.index - 600), m.index);
    let data = slice;
    if (/\/FlateDecode/.test(dict)) {
      try { data = inflateSync(slice); } catch {
        try { data = inflateRawSync(slice); } catch { data = null; }
      }
    }
    if (data) out.push(data.toString('latin1'));
    re.lastIndex = end;
  }
  return out;
}

/**
 * Texto completo del PDF, página a página, en orden de aparición.
 * Devuelve '' cuando no hay texto extraíble (por ejemplo, un escaneo).
 */
export function pdfToText(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    const err = new Error('El archivo no es un PDF válido.');
    err.status = 422;
    throw err;
  }
  const partes = streams(buffer).map((s) => textFromContent(s)).filter((t) => t.trim());
  return partes.join('\n\n');
}
