/**
 * Falla si algún archivo de test/ abre una base de datos y no tiene su cierre.
 *
 * En SQLite no se nota, pero con PostgreSQL el proceso queda vivo para siempre
 * y el trabajo de CI se cuelga hasta el límite de tiempo. Este script lo impide.
 *
 *   node scripts/check-test-cierre.js
 */

import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('test');
const problemas = [];
const archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js'));

for (const f of archivos) {
  const txt = fs.readFileSync(path.join(dir, f), 'utf8');
  const abreConexion = /createTestDb\(/.test(txt) || /await openDb\(/.test(txt);
  if (!abreConexion) continue;
  const cierra = /db\.close\(/.test(txt) || /\.close\(\)/.test(txt);
  const limpia = /T\.cleanup\(/.test(txt) || /\.cleanup\(\)/.test(txt);
  if (!cierra) problemas.push(`${f}: abre una base y no llama db.close()`);
  if (/createTestDb\(/.test(txt) && !limpia) problemas.push(`${f}: usa createTestDb y no llama T.cleanup()`);
}

if (problemas.length) {
  console.error('Pruebas sin cierre de base de datos:');
  for (const p of problemas) console.error(` - ${p}`);
  process.exit(1);
}
console.log(`Sin problemas de cierre (${archivos.length} archivos de prueba revisados).`);
