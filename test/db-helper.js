/**
 * Base de datos aislada para cada archivo de pruebas.
 *
 * - Si TEST_DATABASE_URL apunta a PostgreSQL, crea una base nueva por corrida y
 *   la elimina al terminar. Así la suite se ejecuta contra PostgreSQL real sin
 *   que un archivo interfiera con otro.
 * - Si no, usa un archivo SQLite temporal.
 *
 * Uso:
 *   const T = await createTestDb('domain');
 *   const db = await openDb(T.url);
 *   ...
 *   await db.close(); await T.cleanup();
 */

import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const rand = () => crypto.randomBytes(4).toString('hex');

export async function createTestDb(label = 'test') {
  const base = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';

  if (/^postgres(ql)?:\/\//i.test(base)) {
    const { default: pg } = await import('pg');
    const name = `erp_test_${label}_${rand()}`.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    const admin = new pg.Pool({ connectionString: base, max: 1 });
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = new URL(base);
    url.pathname = `/${name}`;
    await admin.end();
    return {
      url: url.toString(),
      engine: 'postgres',
      name,
      async cleanup() {
        const a = new pg.Pool({ connectionString: base, max: 1 });
        try {
          await a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        } catch {
          /* la base pudo quedar en uso; no invalida la prueba */
        }
        await a.end();
      },
    };
  }

  const file = path.join(os.tmpdir(), `erp-${label}-${rand()}.db`);
  return {
    url: `sqlite:${file}`,
    engine: 'sqlite',
    name: file,
    async cleanup() {
      /* el archivo temporal lo limpia el sistema */
    },
  };
}

/** Etiqueta del motor en uso, para los reportes de prueba. */
export const engineLabel = () =>
  /^postgres(ql)?:\/\//i.test(process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '') ? 'postgres' : 'sqlite';
