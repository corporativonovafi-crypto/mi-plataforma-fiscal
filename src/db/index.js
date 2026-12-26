/**
 * Capa de acceso a datos.
 *
 * Un solo API asíncrono para dos motores:
 *  - SQLite      (node:sqlite, sin dependencias) -> desarrollo y verificación.
 *  - PostgreSQL  (driver `pg`)                  -> producción y Vercel.
 *
 * Elegir motor: variable DATABASE_URL.
 *   postgres://usuario:clave@host:5432/base  -> PostgreSQL
 *   (vacío) o sqlite:./data/erp.db           -> SQLite
 *
 * Dos decisiones que sostienen la corrección:
 *
 * 1. INSERT se ejecuta UNA sola vez. En PostgreSQL el id se obtiene con
 *    `RETURNING id` en la misma sentencia; repetir el INSERT duplicaría
 *    renglones y rompería los índices únicos.
 *
 * 2. La transacción vive en un AsyncLocalStorage, no en una propiedad del
 *    driver. Dos peticiones concurrentes tienen contextos distintos y no pueden
 *    mezclar escrituras; fuera del callback de `tx` siempre se usa el pool.
 */

import path from 'node:path';
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { generateDdl, TABLES } from './schema.js';

const num = (v) => {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string') return Number(v);
  return v;
};

/** Tablas cuya llave es compuesta y no tienen columna `id`. */
const TABLES_WITHOUT_ID = new Set(TABLES.filter((t) => t.primary).map((t) => t.name));

/** Convierte parámetros JS a algo que ambos drivers acepten. */
function normalizeParams(params = []) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'bigint') return Number(p);
    if (p instanceof Date) return p.toISOString();
    return p;
  });
}

/** Convierte `?` en `$1, $2...` para PostgreSQL. */
function toPgPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/** Nombre de la tabla de un INSERT, para saber si devuelve id. */
function insertTable(sql) {
  const m = /^\s*insert\s+into\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/i.exec(sql);
  return m ? m[1] : null;
}

class SqliteDriver {
  constructor(DatabaseSync, file) {
    this.kind = 'sqlite';
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.inTx = false;
  }

  async exec(sql) {
    this.db.exec(sql);
  }

  async all(sql, params = []) {
    const st = this.db.prepare(sql);
    return st.all(...normalizeParams(params)).map((r) => ({ ...r }));
  }

  async get(sql, params = []) {
    const st = this.db.prepare(sql);
    const row = st.get(...normalizeParams(params));
    return row ? { ...row } : null;
  }

  async run(sql, params = []) {
    const st = this.db.prepare(sql);
    const r = st.run(...normalizeParams(params));
    return { changes: Number(r.changes || 0), lastId: r.lastInsertRowid === undefined ? null : num(r.lastInsertRowid) };
  }

  /** Transacción exclusiva del proceso; SQLite no soporta anidamiento. */
  async transaction(fn, api) {
    if (this.inTx) return fn(api);
    this.db.exec('BEGIN IMMEDIATE;');
    this.inTx = true;
    try {
      const out = await fn(api);
      this.db.exec('COMMIT;');
      return out;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        /* la transacción ya no existía */
      }
      throw e;
    } finally {
      this.inTx = false;
    }
  }

  async close() {
    this.db.close();
  }
}

class PgDriver {
  constructor(pg, pool) {
    this.kind = 'postgres';
    this.pg = pg;
    this.pool = pool;
    this.als = new AsyncLocalStorage();
  }

  /** Cliente de la transacción en curso, si la hay. */
  current() {
    return this.als.getStore() || null;
  }

  async query(sql, params = []) {
    const client = this.current();
    return client ? client.query(sql, normalizeParams(params)) : this.pool.query(sql, normalizeParams(params));
  }

  async exec(sql) {
    await this.query(sql);
  }

  async all(sql, params = []) {
    const r = await this.query(toPgPlaceholders(sql), params);
    return r.rows;
  }

  async get(sql, params = []) {
    const r = await this.query(toPgPlaceholders(sql), params);
    return r.rows[0] || null;
  }

  async run(sql, params = []) {
    const text = toPgPlaceholders(sql);
    const table = insertTable(sql);
    // El id se pide en la misma sentencia: nunca se ejecuta el INSERT dos veces.
    const needsId = Boolean(table) && !TABLES_WITHOUT_ID.has(table) && !/returning/i.test(sql);
    const finalSql = needsId ? `${text} RETURNING id` : text;
    const res = await this.query(finalSql, params);
    return {
      changes: res.rowCount ?? 0,
      lastId: needsId && res.rows[0] ? num(res.rows[0].id) : null,
    };
  }

  /**
   * Transacción con conexión propia. El cliente se propaga por
   * AsyncLocalStorage: cualquier consulta dentro del callback —aunque provenga
   * de otro módulo— usa esa conexión, y ninguna consulta de otra petición la ve.
   */
  async transaction(fn, api) {
    if (this.current()) return fn(api); // ya estamos dentro de una transacción
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await this.als.run(client, () => fn(api));
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* conexión ya cerrada */
      }
      throw e;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

/**
 * Abre la base. `url` puede venir de DATABASE_URL.
 * @returns {Promise<{dialect:string, all:Function, get:Function, run:Function, exec:Function, tx:Function, close:Function}>}
 */
export async function openDb(url = process.env.DATABASE_URL || '') {
  let driver;

  if (/^postgres(ql)?:\/\//i.test(url)) {
    const pg = await import('pg');
    const { Pool, types } = pg.default;
    // BIGINT y NUMERIC se devuelven como número, igual que en SQLite: el resto
    // del código compara importes con === y no debe recibir cadenas.
    types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
    types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
    const pool = new Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX || 10) });
    pool.on('error', (e) => console.error('Error en el pool de PostgreSQL:', e.message));
    driver = new PgDriver(pg, pool);
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    const file = url.replace(/^sqlite:/, '') || path.join(process.cwd(), 'data', 'erp.db');
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    driver = new SqliteDriver(DatabaseSync, file);
  }

  const api = {
    dialect: driver.kind,
    file: driver.file || null,
    exec: (sql) => driver.exec(sql),
    all: (sql, p) => driver.all(sql, p),
    get: (sql, p) => driver.get(sql, p),
    run: (sql, p) => driver.run(sql, p),
    /** Ejecuta `fn` dentro de una transacción; revierte si lanza. */
    tx: (fn) => driver.transaction(fn, api),
    close: () => driver.close(),
  };
  return api;
}

/** Aplica el esquema si no existe. Idempotente. */
export async function migrate(db) {
  const dialecto = db.dialect === 'postgres' ? 'postgres' : 'sqlite';
  await db.exec(generateDdl(dialecto));

  // Columnas nuevas en tablas que ya existían: CREATE TABLE IF NOT EXISTS no
  // las agrega, así que se comparan y se añaden sin NOT NULL.
  const { TABLES, alterColumnDdl } = await import('./schema.js');
  for (const t of TABLES) {
    const actuales = dialecto === 'postgres'
      ? await db.all('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?', [t.name])
      : await db.all(`PRAGMA table_info("${t.name}")`);
    const tiene = new Set(actuales.map((c) => String(c.name)));
    for (const c of t.cols) {
      if (c.name === 'id' || tiene.has(c.name)) continue;
      await db.exec(alterColumnDdl(t.name, c, dialecto));
    }
  }

  // Corrección de datos: antes la reversión marcaba la original como cancelada
  // y además creaba la contra-póliza, restando dos veces. Las pólizas
  // canceladas que tienen contra-póliza vuelven a contabilizada con su marca.
  if (dialecto === 'postgres' || dialecto === 'sqlite') {
    await db.run(
      `UPDATE polizas SET status = 'contabilizada', reversed_at = COALESCE(reversed_at, updated_at)
        WHERE status = 'cancelada' AND reversed_by IS NOT NULL
          AND EXISTS (SELECT 1 FROM polizas c WHERE c.id = polizas.reversed_by AND c.origin_ref = 'reversal:' || polizas.id)`,
    ).catch(() => {});
  }
  const row = await db.get('SELECT MAX(version) AS v FROM schema_version');
  if (!row || row.v === null || row.v === undefined) {
    await db.run('INSERT INTO schema_version (version, applied_at, note) VALUES (?, ?, ?)', [1, new Date().toISOString(), 'esquema inicial']);
  }
}

/** Inserta una fila y devuelve el id (o null si la tabla no tiene columna id). */
export async function insert(db, table, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
  const r = await db.run(sql, keys.map((k) => data[k]));
  // En SQLite toda tabla tiene rowid, aunque no tenga columna id. El contrato
  // devuelve null en ambos motores para las tablas de llave compuesta.
  return TABLES_WITHOUT_ID.has(table) ? null : r.lastId;
}

/** Actualiza por id y devuelve filas afectadas. */
export async function update(db, table, id, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined && k !== 'id');
  if (!keys.length) return 0;
  const sql = `UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`;
  const r = await db.run(sql, [...keys.map((k) => data[k]), id]);
  return r.changes;
}

export { num, TABLES_WITHOUT_ID };
export default { openDb, migrate, insert, update, num };
