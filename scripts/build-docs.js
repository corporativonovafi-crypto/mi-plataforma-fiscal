/**
 * Consolida toda la documentación en un solo archivo: DOCUMENTACION.md
 *
 *   node scripts/build-docs.js
 *
 * Reglas:
 *  - Un encabezado de nivel 1 por sección, numerado.
 *  - Los encabezados internos de cada documento bajan un nivel para no competir
 *    con el título de la sección.
 *  - El contenido de los bloques de código no se altera (ni encabezados ni
 *    líneas que empiecen con #).
 *  - El resultado es reproducible: se puede regenerar cuando cambie cualquier
 *    documento sin editar el consolidado a mano.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECTIONS = [
  ['README.md', 'Resumen y arranque'],
  ['docs/ARQUITECTURA.md', 'Arquitectura'],
  ['docs/BASE_DE_DATOS.md', 'Base de datos'],
  ['docs/MANUAL_DE_USUARIO.md', 'Manual de usuario'],
  ['docs/PRUEBAS.md', 'Pruebas y resultados'],
  ['docs/CONTPAQI_LAYOUT.md', 'Layout CONTPAQI'],
  ['docs/CATALOGO_CONTPAQI.md', 'Importar catálogo de cuentas'],
  ['docs/CATALOGO_SAT.md', 'Catálogo de códigos agrupadores del SAT'],
  ['docs/DESPLIEGUE.md', 'Despliegue, respaldos y recuperación'],
  ['docs/VERCEL.md', 'GitHub + Vercel'],
  ['docs/PENDIENTES.md', 'Pendientes y limitaciones'],
];

/** Baja un nivel los encabezados, respetando los bloques de código. */
function demote(markdown) {
  const lines = markdown.split('\n');
  let inFence = false;
  let firstTitleUsed = false;
  return lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!m) return line;
    if (m[1].length === 1 && !firstTitleUsed) {
      firstTitleUsed = true;
      return line; // el título del documento se conserva; se numera al insertarlo
    }
    return `${'#'.repeat(Math.min(6, m[1].length + 1))} ${m[2]}`;
  });
}

const missing = [];
const blocks = [];
const contents = [];

SECTIONS.forEach(([file, label], i) => {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) {
    missing.push(file);
    return;
  }
  const raw = fs.readFileSync(full, 'utf8').trim();
  const lines = demote(raw);
  // Sustituye el primer H1 del documento por el título numerado de la sección.
  const idx = lines.findIndex((l) => /^#\s+/.test(l));
  const title = idx >= 0 ? lines[idx].replace(/^#\s+/, '') : label;
  if (idx >= 0) lines[idx] = `# ${i + 1}. ${title}`;
  else lines.unshift(`# ${i + 1}. ${title}`);

  contents.push(`${i + 1}. **${title}** — \`${file}\``);
  blocks.push(lines.join('\n'));
});

const now = new Date();
const stamp = now.toISOString().slice(0, 10);

const head = `# Documentación consolidada

> Documento único con toda la documentación del proyecto, para analizarlo en una sola lectura.
> También sirve como referencia de entrega: cada sección conserva su origen y la estructura interna.

| Dato | Valor |
|---|---|
| Proyecto | Plataforma contable y fiscal mexicana (CFDI, bancos, Contabilizador, pólizas, DIOT, contabilidad electrónica) |
| Generado | ${stamp} |
| Secciones | ${contents.length} |
| Origen | ${SECTIONS.filter(([f]) => !missing.includes(f)).length} archivos Markdown del repositorio |
| Regenerar | \`npm run docs\` |

## Contenido

${contents.join('\n')}

---

**Cómo leer este documento.** Las secciones 1 a 3 explican qué es el sistema y cómo está construido; la 4 es el manual operativo; la 5 son las pruebas con sus resultados reales; la 6 el formato de exportación a CONTPAQI; la 7 y la 8 los dos catálogos (cuentas y agrupadores SAT); la 9 y la 10 el despliegue (servidor propio y Vercel); la 11 lo que falta, sin adornos.

`;

const out = [head, ...blocks.map((b, i) => `---\n\n${b}\n`)].join('\n');

fs.writeFileSync(path.join(ROOT, 'DOCUMENTACION.md'), out, 'utf8');

const sizeKb = (Buffer.byteLength(out) / 1024).toFixed(1);
const wordCount = out.split(/\s+/).filter(Boolean).length;
console.log(`DOCUMENTACION.md generado: ${contents.length} secciones, ${sizeKb} KB, ${wordCount} palabras`);
if (missing.length) console.warn(`Aviso: no se encontraron ${missing.join(', ')}`);
