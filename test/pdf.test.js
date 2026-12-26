// Pruebas del generador de PDF sin dependencias.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { renderPdf } from '../src/export/pdf.js';
import { pdfToText } from '../src/domain/pdftext.js';

// Bytes cp1252 equivalentes (latin1 sólo cubre hasta U+00FF)
const CP1252 = { '…': 0x85, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '•': 0x95, '€': 0x80 };
const latin1 = (s) =>
  Buffer.from([...s].map((ch) => (ch.codePointAt(0) < 256 ? ch.codePointAt(0) : CP1252[ch] ?? 63)));
// Revierte el escapado de cadenas PDF para leer el texto tal cual
const unescape = (s) => s.replace(/\\([()\\])/g, '$1');

function buildReport(overrides = {}) {
  const columns = [
    { header: 'Póliza', width: 9, type: 'text' },
    { header: 'Fecha', width: 10, type: 'date' },
    { header: 'Descripción', width: 30, type: 'text' },
    { header: 'Año', width: 7, type: 'integer', align: 'center' },
    { header: 'Debe', width: 12, type: 'money' },
    { header: 'Haber', width: 12, type: 'money' },
    { header: 'Saldo', width: 12, type: 'money' },
  ];
  const rows = [];
  for (let i = 1; i <= 120; i++) {
    rows.push([
      `Póliza ${String(i).padStart(4, '0')}`,
      `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      i % 10 === 0
        ? 'Descripción extensa de la operación contable con observaciones adicionales del asiento'
        : `Descripción del movimiento número ${i} con acentos: año, crédito, débito`,
      2026,
      1234.56 + i,
      i % 3 === 0 ? -987.65 : 0,
      i % 2 === 0 ? 1500.25 : -1500.25,
    ]);
  }
  return {
    title: 'Auxiliar de mayor contable',
    subtitle: 'Movimientos del periodo',
    company: 'Comercializadora Ejemplo, S.A. de C.V.',
    rfc: 'CEJ920315AB1',
    period: 'Enero 2026',
    columns,
    rows,
    totals: ['Totales', '', 'Suma de movimientos', '', 148567.9, -8765.4, 24890.1],
    summary: [
      { label: 'Total debe', value: '148,567.90' },
      { label: 'Total haber', value: '8,765.40' },
      { label: 'Saldo final', value: '139,802.50' },
    ],
    footerNote: 'Documento generado por el ERP contable',
    generatedAt: new Date(2026, 0, 15, 9, 5),
    ...overrides,
  };
}

test('estructura PDF válida con múltiples páginas y acentos', () => {
  const buf = renderPdf(buildReport());
  const text = buf.toString('latin1');

  assert.ok(buf.subarray(0, 8).toString('latin1').startsWith('%PDF-1.'), 'cabecera %PDF-1.x');
  assert.ok(text.trimEnd().endsWith('%%EOF'), 'termina en %%EOF');
  assert.ok(text.includes('/Type /Page'), 'contiene /Type /Page');

  // Más de una página
  const pageCount = (text.match(/\/Type \/Page\b/g) || []).length;
  assert.ok(pageCount > 1, `esperaba más de 1 página, obtuve ${pageCount}`);
  assert.equal(pageCount, Number(/\/Count (\d+)/.exec(text)[1]), 'Count coincide con páginas');

  // startxref -> offset válido que apunta a "xref"
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
  assert.ok(sx, 'existe startxref');
  const offset = Number(sx[1]);
  assert.ok(offset > 0 && offset < buf.length, 'offset dentro del archivo');
  assert.equal(buf.subarray(offset, offset + 4).toString('latin1'), 'xref', 'offset apunta a xref');

  // Cada entrada "n" del xref apunta a "N 0 obj"
  const xrefBody = text.slice(offset).split('\n');
  const entryCount = Number(xrefBody[1].split(' ')[1]);
  for (let i = 1; i < entryCount; i++) {
    const entry = xrefBody[2 + i];
    const entryOffset = Number(entry.slice(0, 10));
    assert.ok(
      /^\d+ 0 obj/.test(buf.subarray(entryOffset, entryOffset + 24).toString('latin1')),
      `entrada xref ${i} apunta a un objeto válido`,
    );
  }

  // Texto esperado en el stream (cp1252/latin-1)
  assert.ok(buf.includes(latin1('Póliza')), 'aparece "Póliza"');
  assert.ok(buf.includes(latin1('Descripción')), 'aparece "Descripción"');
  assert.ok(buf.includes(latin1('Año')), 'aparece "Año"');
  assert.ok(buf.includes(latin1('Página 1 de')), 'aparece numeración de página');
  assert.ok(buf.includes(latin1('Página 4 de')), 'existe al menos una 4ª página');
  assert.ok(buf.includes(latin1('1,234.56')) || buf.includes(latin1('1,235.56')), 'importe formateado');
  assert.ok(unescape(text).includes('(987.65)'), 'negativos entre paréntesis');
});

test('columna angosta con texto largo produce "…" sin perder la fila', () => {
  const report = {
    title: 'Prueba de recorte',
    columns: [
      { header: 'Referencia', width: 4, type: 'text' },
      { header: 'Importe', width: 40, type: 'money' },
    ],
    rows: [
      ['OPERACION-CON-REFERENCIA-EXTREMADAMENTE-LARGA-QUE-NO-CABE', 4321.5],
      ['CORTA', 10],
    ],
    generatedAt: new Date(2026, 0, 15, 9, 5),
  };
  const buf = renderPdf(report);
  const text = buf.toString('latin1');

  assert.ok(buf.includes(latin1('…')), 'usa el indicador de recorte "…"');
  assert.ok(buf.includes(latin1('4,321.50')), 'la fila recortada no se pierde');
  assert.ok(buf.includes(latin1('10.00')), 'la segunda fila se conserva');
  assert.ok(text.includes('texto recortado por ancho'), 'deja constancia del recorte en el pie');
});

test('orientation landscape cambia el ancho del MediaBox', () => {
  const portrait = renderPdf(buildReport({ orientation: 'portrait' })).toString('latin1');
  const landscape = renderPdf(buildReport({ orientation: 'landscape' })).toString('latin1');

  const box = (t) => /\/MediaBox \[0 0 (\d+) (\d+)\]/.exec(t).slice(1).map(Number);
  const [pw, ph] = box(portrait);
  const [lw, lh] = box(landscape);

  assert.ok(lw > pw, `landscape (${lw}) debe ser más ancho que portrait (${pw})`);
  assert.ok(lh < ph, `landscape (${lh}) debe ser más bajo que portrait (${ph})`);
});

test('el texto del PDF se puede extraer (capa de texto real, no imagen)', () => {
  // Antes esta prueba dependía del binario pdftotext y se saltaba si no estaba.
  // Ahora usa el lector propio (src/domain/pdftext.js): el PDF debe traer su
  // texto, con acentos y formato mexicano, para que se pueda buscar y copiar.
  const extraido = pdfToText(renderPdf(buildReport()));

  assert.ok(extraido.includes('Auxiliar de mayor contable'), 'extrae el título');
  assert.ok(extraido.includes('Póliza'), 'extrae encabezado con acento');
  assert.ok(/1,23\d\.56|148,567\.90|4,321\.50/.test(extraido), 'extrae un importe con formato mexicano');
  assert.ok(extraido.includes('Página 1 de'), 'extrae la numeración de página');
});
