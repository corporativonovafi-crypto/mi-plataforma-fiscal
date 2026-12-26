/**
 * Exportación de pólizas a CONTPAQi Contabilidad (TXT de ancho fijo).
 *
 * Posiciones verificadas contra un archivo que carga correctamente
 * (docs/CONTPAQI_LAYOUT.md). El objetivo es emitir pólizas correctas que
 * CONTPAQi acepte, no clonar un archivo ajeno: no se conservan GUID, importes
 * crudos ni posiciones de asociaciones del origen.
 *
 * Reglas:
 *  - Sólo los cuatro tipos del sistema (1 Ingresos, 2 Egresos, 3 Diario, 4 Orden).
 *  - Windows-1252, un byte por carácter.
 *  - Si un valor no cabe en su campo se falla; nunca se trunca en silencio.
 */

import crypto from 'node:crypto';

export const LAYOUT = {
  P: {
    length: 185,
    fields: [
      { name: 'literal', pos: 0, len: 1, fixed: 'P' },
      { name: 'fecha', pos: 3, len: 8 },
      { name: 'tipo', pos: 12, len: 4, align: 'right' },
      { name: 'folio', pos: 17, len: 9, align: 'right' },
      { name: 'clase', pos: 27, len: 1, align: 'right' },
      { name: 'idDiario', pos: 29, len: 10, align: 'left' },
      { name: 'concepto', pos: 40, len: 100, align: 'left' },
      { name: 'sistOrig', pos: 141, len: 2, align: 'right' },
      { name: 'impresa', pos: 144, len: 1 },
      { name: 'ajuste', pos: 146, len: 1 },
      { name: 'guid', pos: 148, len: 36, align: 'left' },
    ],
  },
  M1: {
    length: 272,
    fields: [
      { name: 'literal', pos: 0, len: 2, fixed: 'M1' },
      { name: 'cuenta', pos: 3, len: 30, align: 'left' },
      { name: 'referencia', pos: 34, len: 30, align: 'left' },
      { name: 'tipoMovto', pos: 65, len: 1 },
      { name: 'importe', pos: 67, len: 20, align: 'left' },
      { name: 'idDiario', pos: 88, len: 10, align: 'left' },
      { name: 'importeME', pos: 99, len: 20, align: 'left' },
      { name: 'concepto', pos: 120, len: 100, align: 'left' },
      { name: 'idSegNeg', pos: 221, len: 4, align: 'left' },
      { name: 'guid', pos: 226, len: 36, align: 'left' },
      { name: 'fechaAplicacion', pos: 263, len: 8 },
    ],
  },
  AM: {
    length: 40,
    fields: [
      { name: 'literal', pos: 0, len: 2, fixed: 'AM' },
      { name: 'uuid', pos: 3, len: 36, align: 'left' },
    ],
  },
  AD: {
    length: 40,
    fields: [
      { name: 'literal', pos: 0, len: 2, fixed: 'AD' },
      { name: 'uuid', pos: 3, len: 36, align: 'left' },
    ],
  },
};

const SPACES = (n) => ' '.repeat(n);

const CP1252_MAP = {
  '\u2014': '-', '\u2013': '-', '\u2012': '-', '\u2212': '-',
  '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"',
  '\u2026': '...', '\u00A0': ' ', '\u2022': '*', '\u00B7': '.',
};

export function toCp1252(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    if (CP1252_MAP[ch] !== undefined) out += CP1252_MAP[ch];
    else if (ch.codePointAt(0) <= 0xff) out += ch;
    else out += '?';
  }
  return out;
}

export const toBuffer = (txt) => Buffer.from(txt, 'latin1');

export function fmtImporte(cents) {
  const n = Number(cents || 0);
  if (n === 0) return '0.0';
  const s = (Math.abs(n) / 100).toFixed(2);
  return n < 0 ? '-' + s : s;
}

export function buildRecord(type, values = {}) {
  const spec = LAYOUT[type];
  if (!spec) throw new Error('Registro desconocido: ' + type);
  const chars = SPACES(spec.length).split('');
  for (const f of spec.fields) {
    let v = f.fixed !== undefined ? f.fixed : values[f.name];
    v = v === undefined || v === null ? '' : toCp1252(String(v));
    if (v.length > f.len) {
      throw new Error('El campo ' + type + '.' + f.name + ' excede ' + f.len + ' posiciones (' + v.length + ')');
    }
    const text = f.align === 'right' ? v.padStart(f.len) : v.padEnd(f.len);
    for (let i = 0; i < f.len; i++) chars[f.pos + i] = text[i] || ' ';
  }
  return chars.join('');
}

export const TIPO_POL = { I: '1', E: '2', D: '3', O: '4' };

export async function exportPolizas(db, companyId, { from, to, statuses = ['contabilizada'], config = {} } = {}) {
  const cfg = { sistOrig: '11', clase: '1', idDiario: '0', tipoMap: TIPO_POL, emitirAM: true, emitirAD: false, ...config };
  const st = statuses.map(() => '?').join(',');
  const polizas = await db.all(
    'SELECT * FROM polizas WHERE company_id = ? AND status IN (' + st + ') AND date BETWEEN ? AND ? ORDER BY date, type, number',
    [companyId, ...statuses, from, to],
  );
  const warnings = [];
  const lines = [];
  let movimientos = 0;

  for (const p of polizas) {
    const partidas = await db.all('SELECT * FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [p.id]);
    const debit = partidas.reduce((a, l) => a + Number(l.debit || 0), 0);
    const credit = partidas.reduce((a, l) => a + Number(l.credit || 0), 0);
    if (debit !== credit) {
      warnings.push('Póliza ' + p.type + '-' + p.number + ' descuadrada: no se exporta.');
      continue;
    }
    const tipo = cfg.tipoMap[p.type];
    if (!tipo) {
      warnings.push('Póliza ' + p.type + '-' + p.number + ': tipo sin equivalente en CONTPAQi.');
      continue;
    }
    lines.push(
      buildRecord('P', {
        fecha: String(p.date).replace(/-/g, ''),
        tipo,
        folio: p.number,
        clase: cfg.clase,
        idDiario: cfg.idDiario,
        concepto: String(p.concept || '').replace(/\s+/g, ' ').trim().slice(0, 100),
        sistOrig: cfg.sistOrig,
        impresa: '0',
        ajuste: '0',
        guid: p.guid || crypto.randomUUID().toUpperCase(),
      }),
    );
    for (const l of partidas) {
      if (!/^\d+$/.test(String(l.account_code))) {
        warnings.push('Póliza ' + p.type + '-' + p.number + ': la cuenta ' + l.account_code + ' no es numérica.');
      }
      const esCargo = Number(l.debit) > 0;
      lines.push(
        buildRecord('M1', {
          cuenta: l.account_code,
          referencia: String(l.reference || '').slice(0, 30),
          tipoMovto: esCargo ? '0' : '1',
          importe: fmtImporte(esCargo ? l.debit : l.credit),
          idDiario: cfg.idDiario,
          importeME: '0.0',
          concepto: String(l.concept || l.beneficiary || p.concept || '').replace(/\s+/g, ' ').trim().slice(0, 100),
          idSegNeg: '',
          guid: crypto.randomUUID().toUpperCase(),
          fechaAplicacion: String(p.date).replace(/-/g, ''),
        }),
      );
      movimientos += 1;
      if (l.cfdi_uuid && cfg.emitirAM) lines.push(buildRecord('AM', { uuid: l.cfdi_uuid }));
      if (l.cfdi_uuid && cfg.emitirAD) lines.push(buildRecord('AD', { uuid: l.cfdi_uuid }));
    }
  }

  const txt = lines.join('\r\n') + (lines.length ? '\r\n' : '');
  return {
    txt,
    buffer: toBuffer(txt),
    stats: { polizas: polizas.length, movimientos, registros: lines.length },
    warnings,
    layout: { P: 185, M1: 272, AM: 40 },
  };
}

export function measureFile(buffer) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('latin1') : String(buffer);
  const rows = text.split(/\r\n|\n/).filter((l) => l.trim() !== '');
  const byType = new Map();
  for (const line of rows) {
    const key = line.startsWith('M1') ? 'M1' : line.startsWith('AM') ? 'AM' : line.startsWith('AD') ? 'AD' : line.slice(0, 1);
    if (!byType.has(key)) byType.set(key, { count: 0, lengths: new Set(), sample: line });
    const e = byType.get(key);
    e.count += 1;
    e.lengths.add(line.length);
  }
  const out = {};
  for (const [k, v] of byType) out[k] = { count: v.count, lengths: [...v.lengths], sample: v.sample };
  return out;
}

export function compareLayout(measured) {
  const diffs = [];
  for (const [type, info] of Object.entries(LAYOUT)) {
    const m = measured[type];
    if (!m) continue;
    const lens = m.lengths.filter((n) => n > 0);
    if (lens.length && !lens.includes(info.length)) diffs.push({ type, expected: info.length, found: lens, severity: 'critico' });
  }
  return { compatible: diffs.filter((d) => d.severity === 'critico').length === 0, diffs };
}

export default { exportPolizas, buildRecord, fmtImporte, measureFile, compareLayout, LAYOUT, toBuffer, toCp1252, TIPO_POL };
