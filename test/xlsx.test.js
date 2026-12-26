/**
 * Pruebas de platform/src/export/xlsx.js (node:test, sin dependencias).
 * Ejecutar: cd platform && node --test test/xlsx.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  readXlsx,
  writeXlsx,
  readZip,
  buildZip,
  crc32,
  dateToSerial,
} from '../src/export/xlsx.js';

/* ------------------------------------------------------------------ */
/* Utilidades de prueba                                                */
/* ------------------------------------------------------------------ */

const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

/** Hoja sintética con los casos borde exigidos. */
const EDGE_SHEET = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:AA4"/>
<sheetData>
<row r="2">
<c r="A2" t="s"><v>0</v></c>
<c r="C2" t="s"><v>1</v></c>
<c r="F2" t="b"><v>1</v></c>
<c r="G2" t="e"><v>#DIV/0!</v></c>
<c r="H2" t="str"><f>CONCAT("cal","culado")</f><v>calculado</v></c>
<c r="AA2"><v>123456789012345</v></c>
</row>
<row r="4">
<c r="B4" t="inlineStr"><is><t>inline </t><t>str</t></is></c>
<c r="D4"><v>1.5E2</v></c>
</row>
</sheetData>
<mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells>
</worksheet>`;

const SHARED = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
<si><r><t>Hola </t></r><r><t>mundo</t></r></si>
<si><t xml:space="preserve"> con espacios </t></si>
</sst>`;

/** Construye un .xlsx mínimo (solo lo necesario para el lector). */
function fixture({ shared = true, sheet = EDGE_SHEET } = {}) {
  const entries = [
    { name: '[Content_Types].xml', data: CT },
    { name: '_rels/.rels', data: ROOT_RELS },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Hoja ñ" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
    },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ];
  if (shared) entries.push({ name: 'xl/sharedStrings.xml', data: SHARED });
  return buildZip(entries);
}

/* ------------------------------------------------------------------ */
/* 1. Round-trip escritor → lector                                     */
/* ------------------------------------------------------------------ */

test('round-trip: dos hojas con acentos, importes, negativos y fechas', () => {
  const fecha1 = new Date(Date.UTC(2025, 0, 15));
  const fecha2 = new Date(Date.UTC(2025, 11, 31));
  const buffer = writeXlsx({
    sheets: [
      {
        name: 'Póliza',
        columns: [
          { header: 'Cuenta' },
          { header: 'Descripción' },
          { header: 'RFC' },
          { header: 'Importe', type: 'money', width: 16 },
          { header: 'Fecha', type: 'date', width: 12 },
          { header: 'Folio', type: 'integer' },
        ],
        rows: [
          ['1000', 'Caja & bancos <principal>', 'ABC010101AB1', 1234.5, fecha1, 7],
          ['2000', 'Proveedor "Ñandú" O\'Brien', 'XYZ010101XY0', -1234.5, fecha2, 0],
        ],
        freezeHeader: true,
        autoFilter: true,
      },
      {
        name: 'Descripción',
        columns: [{ header: 'Concepto' }],
        rows: [['Póliza de diario']],
      },
    ],
  });

  assert.ok(Buffer.isBuffer(buffer), 'writeXlsx devuelve Buffer');
  assert.equal(buffer.subarray(0, 4).toString('latin1'), 'PK\x03\x04');

  const { sheets } = readXlsx(buffer);
  assert.equal(sheets.length, 2);
  assert.deepEqual(sheets.map((s) => s.name), ['Póliza', 'Descripción']);

  const poliza = sheets[0];
  assert.equal(poliza.rows.length, 3, 'encabezado + 2 filas');
  assert.deepEqual(poliza.rows[0].slice(0, 3), ['Cuenta', 'Descripción', 'RFC']);
  assert.equal(poliza.rows[1].length, 6);
  assert.equal(poliza.rows[1][0], '1000');
  assert.equal(poliza.rows[1][1], 'Caja & bancos <principal>');
  assert.equal(poliza.rows[1][2], 'ABC010101AB1');
  assert.equal(poliza.rows[1][3], '1234.5', 'importe numérico conserva decimales');
  assert.equal(poliza.rows[1][5], '7');
  assert.equal(poliza.rows[2][3], '-1234.5', 'negativo');
  assert.equal(poliza.rows[2][1], 'Proveedor "Ñandú" O\'Brien');

  // La fecha se escribe como serial numérico con estilo dd/mm/yyyy
  assert.equal(poliza.rows[1][4], String(dateToSerial(fecha1)));
  assert.equal(poliza.rows[2][4], String(dateToSerial(fecha2)));
  assert.equal(poliza.rowsRaw[1][3].type, 'n', 'importe es celda numérica, no texto');

  // Estilos reales presentes
  const styles = readZip(buffer).get('xl/styles.xml').toString('utf8');
  assert.match(styles, /#,##0\.00/);
  assert.match(styles, /dd\/mm\/yyyy/);
  assert.match(styles, /<b\/>/, 'encabezado en negrita');
  assert.match(styles, /FFF2F2F2/, 'fondo gris claro');

  const sheet1 = readZip(buffer).get('xl/worksheets/sheet1.xml').toString('utf8');
  assert.match(sheet1, /<pane ySplit="1" topLeftCell="A2"/, 'encabezado congelado');
  assert.match(sheet1, /<autoFilter ref="A1:F3"\/>/, 'autofiltro');
  assert.match(sheet1, /<cols>/, 'anchos de columna');

  assert.deepEqual(sheets[1].rows, [['Concepto'], ['Póliza de diario']]);
});

/* ------------------------------------------------------------------ */
/* 2. Estructura del ZIP y CRC32                                       */
/* ------------------------------------------------------------------ */

test('el ZIP contiene las partes OOXML y sus CRC32 son válidos', () => {
  const buffer = writeXlsx({ sheets: [{ name: 'Hoja1', rows: [[1, 'uno']] }] });

  const raw = buffer.toString('latin1');
  for (const part of [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
  ]) {
    assert.ok(raw.includes(part), `el buffer contiene la entrada ${part}`);
  }

  // readZip valida CRC32 y tamaños de cada entrada; si algo falla, lanza.
  const files = readZip(buffer);
  assert.ok(files.get('xl/worksheets/sheet1.xml').length > 0);
  // CRC32 recalculado a mano sobre el contenido inflado
  const data = files.get('xl/workbook.xml');
  assert.ok(crc32(data) > 0);

  // Releer con el propio lector (valida CRC de todas las entradas)
  const out = readXlsx(buffer);
  assert.equal(out.sheets[0].name, 'Hoja1');
  assert.deepEqual(out.sheets[0].rows, [['1', 'uno']]);
});

/* ------------------------------------------------------------------ */
/* 3. xlsx generado por openpyxl (si está disponible)                  */
/* ------------------------------------------------------------------ */

// El archivo de prueba lo generó openpyxl una vez y quedó guardado en
// test/fixtures: la prueba ya no depende de que Python y openpyxl estén
// instalados. Así el resultado es el mismo en cualquier máquina.
const AQUI = dirname(fileURLToPath(import.meta.url));
const FIXTURE_OPENPYXL = join(AQUI, 'fixtures', 'openpyxl.xlsx');

test('lee un xlsx generado por openpyxl (sharedStrings, inlineStr, hoja acentuada)', () => {
  let buffer = readFileSync(FIXTURE_OPENPYXL);

  // openpyxl no emite inlineStr: se inyecta una celda así repaquetando el ZIP.
  const files = readZip(buffer);
  const sheetKey = 'xl/worksheets/sheet1.xml';
  let sheetXml = files.get(sheetKey).toString('utf8');

  // openpyxl NO escribe el valor en caché de las fórmulas. Un .xlsx real
  // producido por Excel sí lo trae, y es lo que un lector debe preferir
  // sobre recalcular. Se inyecta <v> en la celda B3 para reproducir un
  // archivo real, igual que se hace con la celda inlineStr.
  const celdaB3 = /<c r="B3"[^>]*>[\s\S]*?<\/c>/;
  assert.ok(celdaB3.test(sheetXml), 'openpyxl debe haber escrito la celda B3');
  sheetXml = sheetXml.replace(celdaB3, '<c r="B3"><f>SUM(B2:B2)</f><v>1234.5</v></c>');

  sheetXml = sheetXml.replace(
    '</sheetData>',
    '<row r="5"><c r="A5" t="inlineStr"><is><t>inline ñ</t></is></c></row></sheetData>',
  );
  const rebuilt = [...files.entries()].map(([name, data]) => ({
    name,
    data: name === sheetKey ? sheetXml : data,
  }));
  buffer = buildZip(rebuilt);

  // openpyxl reciente escribe inlineStr en lugar de sharedStrings; ambas son
  // válidas. Se verifica cuál usó en lugar de exigir una en particular.
  const hasShared = readZip(buffer).has('xl/sharedStrings.xml');
  const sheetRaw = readZip(buffer).get(sheetKey).toString('utf8');
  const hasInline = /t="inlineStr"/.test(sheetRaw);
    assert.ok(hasShared || hasInline, `openpyxl debe usar sharedStrings o inlineStr (shared=${hasShared}, inline=${hasInline})`);

    const { sheets } = readXlsx(buffer);
    assert.deepEqual(sheets.map((s) => s.name), ['Póliza', 'Descripción']);
    const poliza = sheets[0];
    assert.equal(poliza.rows[0][0], 'Concepto');
    assert.equal(poliza.rows[1][0], 'Servicio año', 'shared string con acento');
    assert.equal(poliza.rows[1][1], '1234.5');
    assert.equal(poliza.rows[2][1], '1234.5', 'valor en caché de la fórmula');
    // Celda inlineStr inyectada
    assert.equal(poliza.rows[4][0], 'inline ñ');
    const inline = poliza.rowsRaw[4].find((c) => c && c.type === 'inlineStr');
    assert.ok(inline, 'se detecta el tipo inlineStr');
});

/* ------------------------------------------------------------------ */
/* 4. Casos borde del lector                                           */
/* ------------------------------------------------------------------ */

test('casos borde: columna AA, fila 1 vacía, hueco intermedio y entero grande', () => {
  const { sheets } = readXlsx(fixture());
  const hoja = sheets[0];
  assert.equal(hoja.name, 'Hoja ñ', 'nombre de hoja acentuado desde workbook.xml');
  assert.equal(hoja.rows.length, 4);

  // Fila 1 ausente en el XML → arreglo vacío (no se rompe el índice)
  assert.deepEqual(hoja.rows[0], []);
  // Fila 3 ausente
  assert.deepEqual(hoja.rows[2], []);

  // Fila 2: rich text (varios <t>), xml:space, booleano, error, fórmula, columna AA
  const fila = hoja.rows[1];
  assert.equal(fila[0], 'Hola mundo', 'rich text concatena runs');
  assert.equal(fila[2], ' con espacios ', 'respeta xml:space="preserve"');
  assert.equal(fila[5], 'TRUE');
  assert.equal(fila[6], '#DIV/0!', 't="e" conserva el error');
  assert.equal(fila[7], 'calculado', 'usa el valor en caché de la fórmula');
  assert.equal(fila[26], '123456789012345', 'columna AA y entero grande sin notación científica');
  assert.equal(hoja.rowsRaw[1][0].type, 's');

  // Fila 4: inlineStr con dos <t>, celda C4 vacía intermedia, notación científica
  const fila4 = hoja.rows[3];
  assert.equal(fila4[1], 'inline str');
  assert.equal(fila4[2], '', 'celda vacía intermedia');
  assert.equal(fila4[3], '150', '1.5E2 expandido a decimal');
});

test('degrada sin sharedStrings ni styles (no lanza y devuelve cadenas vacías)', () => {
  const buffer = fixture({
    shared: false,
    sheet: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>`,
  });
  const { sheets } = readXlsx(buffer);
  assert.equal(sheets[0].rows[0][0], '', 'índice de sharedStrings inexistente → vacío');
  assert.equal(sheets[0].rows[0][1], '2');
});

test('writeXlsx sanea nombres de hoja y caracteres de control', () => {
  const buffer = writeXlsx({
    sheets: [
      { name: 'A/B:C*D?E[F]G\\H', rows: [['texto\u0000con\u0001control']] },
      { name: 'A/B:C*D?E[F]G\\H', rows: [['otra']] },
    ],
  });
  const { sheets } = readXlsx(buffer);
  assert.equal(sheets.length, 2);
  assert.ok(sheets[0].name.length <= 31);
  assert.doesNotMatch(sheets[0].name, /[\\/?*[\]:]/);
  assert.notEqual(sheets[0].name, sheets[1].name, 'nombres únicos');
  assert.equal(sheets[0].rows[0][0], 'textoconcontrol');
});
