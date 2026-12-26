/**
 * Lectura de PDF sin `pdftotext`: texto plano, flujos comprimidos y escaneos.
 * Ejecutar: node --test test/pdftext.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

import { pdfToText, textFromContent } from '../src/domain/pdftext.js';

/** PDF mínimo con un flujo de contenido; el largo de /Length no se valida. */
function pdfCon(contenido, { comprimido = false } = {}) {
  const cuerpo = comprimido ? deflateSync(Buffer.from(contenido, 'latin1')) : Buffer.from(contenido, 'latin1');
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 0 ' + (comprimido ? '/Filter /FlateDecode ' : '') + '>>\nstream\n', 'latin1'),
    cuerpo,
    Buffer.from('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'),
  ]);
}

const CONTENIDO = `BT /F1 9 Tf 40 700 Td (FECHA CONCEPTO CARGO ABONO) Tj
0 -14 Td (01/11/2026 PAGO PROVEEDOR 1,160.00) Tj
0 -14 Td [(TOTAL) -240 (2,320.00)] TJ
0 -14 Td <486F6C6120F1> Tj ET`;

test('extrae texto de un PDF simple con Tj, TJ y cadena hexadecimal', () => {
  const texto = pdfToText(pdfCon(CONTENIDO));
  assert.match(texto, /FECHA CONCEPTO CARGO ABONO/);
  assert.match(texto, /01\/11\/2026 PAGO PROVEEDOR 1,160\.00/);
  assert.match(texto, /TOTAL 2,320\.00/);
  assert.match(texto, /Hola ñ/, 'la cadena hexadecimal se decodifica como latin1');
});

test('descomprime flujos FlateDecode', () => {
  const texto = pdfToText(pdfCon(CONTENIDO, { comprimido: true }));
  assert.match(texto, /PAGO PROVEEDOR/);
});

test('un PDF escaneado no devuelve texto y quien llama lo informa', () => {
  const escaneo = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 4 >>\nstream\nxxxx\nendstream\nendobj\n%%EOF\n', 'latin1');
  assert.equal(pdfToText(escaneo).trim(), '');
});

test('rechaza archivos que no son PDF', () => {
  assert.throws(() => pdfToText(Buffer.from('FECHA,IMPORTE\n01/11/2026,10\n')), /no es un PDF válido/);
});

test('textFromContent respeta los saltos de línea del flujo', () => {
  const lineas = textFromContent('BT (uno) Tj T* (dos) Tj ET').split('\n');
  assert.deepEqual(lineas, ['uno', 'dos']);
});
