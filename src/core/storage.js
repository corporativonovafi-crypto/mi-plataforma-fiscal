/**
 * Almacenamiento de archivos y bitácora de auditoría.
 *
 * El almacenamiento es permanente y fuera del navegador:
 *  - `local`    : disco del servidor (DATA_DIR/files). Sirve para un despliegue
 *                 con volumen persistente y para desarrollo.
 *  - `s3`       : S3 / Supabase Storage / R2 mediante adaptador compatible S3.
 *                 Se activa con STORAGE_DRIVER=s3 y las variables S3_*.
 *
 * En ambos casos la base guarda sólo metadatos (tabla `files`); el contenido
 * vive en el almacén. Ningún archivo se pierde al cerrar sesión o cambiar de
 * equipo porque nada se guarda en el navegador.
 */

import fs from 'node:fs';
import path from 'node:path';
import { insert } from '../db/index.js';
import { nowISO, sha256 } from './util.js';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
// Se lee en cada llamada: permite cambiar el destino sin reiniciar el módulo
// (y que las pruebas ejerciten los dos caminos en el mismo proceso).
const driver = () => process.env.STORAGE_DRIVER || 'local';

export function dataDir(...parts) {
  const dir = path.join(DATA_DIR, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeName(name) {
  return String(name || 'archivo')
    .replace(/[^\w.\-áéíóúÁÉÍÓÚñÑ ]+/g, '_')
    .slice(0, 120);
}

/** Guarda bytes y registra el archivo. Devuelve el id de `files`. */
export async function saveFile(db, { companyId, kind, name, mime, data, userId }) {
  const hash = sha256(data);
  const clean = safeName(name);
  let storagePath;

  const DRIVER = driver();
  // En Vercel el sistema de archivos es efímero y de sólo lectura fuera de /tmp:
  // guardar ahí perdería los XML y estados de cuenta sin avisar. Se falla claro.
  if (process.env.VERCEL && DRIVER !== 's3') {
    throw new Error(
      'En Vercel el disco no es persistente. Configure STORAGE_DRIVER=s3 con S3_ENDPOINT, S3_BUCKET y S3_TOKEN (Supabase Storage, R2 o S3) antes de subir archivos.',
    );
  }
  if (DRIVER === 's3') {
    // Adaptador S3 compatible. Requiere configuración explícita; si falta,
    // falla en vez de guardar en un lugar distinto al declarado.
    const { s3Put } = await import('./s3.js');
    storagePath = await s3Put({ key: `${companyId}/${hash.slice(0, 2)}/${hash}-${clean}`, data, mime });
  } else {
    const dir = dataDir('files', String(companyId), hash.slice(0, 2));
    const file = path.join(dir, `${hash}-${clean}`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, data);
    storagePath = path.relative(DATA_DIR, file);
  }

  return insert(db, 'files', {
    company_id: companyId,
    kind,
    name: clean,
    mime: mime || 'application/octet-stream',
    size: data.length,
    hash,
    storage: DRIVER,
    path: storagePath,
    uploaded_by: userId || null,
    created_at: nowISO(),
  });
}

/** Lee un archivo por id. Devuelve { record, data }. */
export async function readFile(db, fileId) {
  const record = await db.get('SELECT * FROM files WHERE id = ?', [fileId]);
  if (!record) throw new Error('Archivo no encontrado');
  if (record.storage === 's3') {
    const { s3Get } = await import('./s3.js');
    return { record, data: await s3Get(record.path) };
  }
  const full = path.join(DATA_DIR, record.path);
  return { record, data: fs.readFileSync(full) };
}

/** Borra el contenido físico y el registro. */
export async function deleteFile(db, fileId) {
  const record = await db.get('SELECT * FROM files WHERE id = ?', [fileId]);
  if (!record) return;
  if (record.storage !== 's3') {
    try {
      fs.unlinkSync(path.join(DATA_DIR, record.path));
    } catch {
      /* el archivo ya no estaba */
    }
  } else {
    // También se borra el objeto remoto: no basta con quitar la fila.
    const { s3Delete } = await import('./s3.js');
    await s3Delete({ key: record.path });
  }
  await db.run('DELETE FROM files WHERE id = ?', [fileId]);
}

/* ------------------------------- Auditoría ------------------------------ */

/**
 * Registra una acción. Se llama en cada escritura de negocio.
 * `before`/`after` se serializan para conservar el historial completo.
 */
export async function audit(db, { companyId, userId, entity, entityId, action, before, after, ip }) {
  await insert(db, 'audit_log', {
    company_id: companyId || null,
    user_id: userId || null,
    entity,
    entity_id: entityId === undefined || entityId === null ? null : String(entityId),
    action,
    before: before === undefined ? null : JSON.stringify(before),
    after: after === undefined ? null : JSON.stringify(after),
    ip: ip || null,
    created_at: nowISO(),
  });
}

/* -------------------------------- Respaldos ----------------------------- */

/**
 * Respaldo lógico: exporta todas las tablas de una empresa a JSON.
 * Funciona igual en SQLite y PostgreSQL y es verificable (checksum).
 * Para PostgreSQL además se documenta `pg_dump` en docs/DESPLIEGUE.md.
 */
export async function backupCompany(db, companyId, { byUserId } = {}) {
  const { TABLE_NAMES, TABLES } = await import('../db/schema.js');
  // Se deriva del esquema, no de una fila de muestra: una tabla vacía haría
  // creer que tiene company_id y la consulta fallaría.
  const hasCompanyCol = (t) => (TABLES.find((x) => x.name === t)?.cols || []).some((c) => c.name === 'company_id');
  const dump = { format: 'erp-contable-backup/1', companyId, createdAt: nowISO(), tables: {} };
  for (const table of TABLE_NAMES) {
    if (table === 'schema_version') continue;
    const hasCompany = hasCompanyCol(table);
    dump.tables[table] = hasCompany
      ? await db.all(`SELECT * FROM "${table}" WHERE company_id = ?`, [companyId])
      : table === 'companies'
        ? await db.all('SELECT * FROM companies WHERE id = ?', [companyId])
        : [];
  }
  const buf = Buffer.from(JSON.stringify(dump));
  const fileId = await saveFile(db, {
    companyId,
    kind: 'backup',
    name: `respaldo-${companyId}-${nowISO().slice(0, 10)}.json`,
    mime: 'application/json',
    data: buf,
    userId: byUserId,
  });
  const rec = await db.get('SELECT * FROM files WHERE id = ?', [fileId]);
  await insert(db, 'backups', {
    company_id: companyId,
    kind: 'logico',
    path: rec.path,
    size: buf.length,
    checksum: sha256(buf),
    created_by: byUserId || null,
    created_at: nowISO(),
  });
  return { fileId, size: buf.length, checksum: sha256(buf) };
}

/**
 * Restauración lógica desde un respaldo JSON. Reemplaza los datos de la
 * empresa indicada. Operación destructiva: requiere confirmación explícita.
 */
export async function restoreCompany(db, dumpBuffer, { confirmCompanyId, byUserId } = {}) {
  const dump = JSON.parse(dumpBuffer.toString('utf8'));
  if (dump.format !== 'erp-contable-backup/1') throw new Error('Formato de respaldo no reconocido');
  if (String(confirmCompanyId) !== String(dump.companyId)) {
    throw new Error('El identificador de empresa no coincide con el respaldo');
  }

  const { TABLES, topoOrderTables } = await import('../db/schema.js');
  const order = topoOrderTables(); // padres -> hijos
  const byName = new Map(TABLES.map((t) => [t.name, t]));
  const hasCompany = (table) => (byName.get(table)?.cols || []).some((c) => c.name === 'company_id');

  // Restauración en orden topológico: se borra de hijos a padres y se inserta
  // de padres a hijos. Así no hace falta desactivar las llaves foráneas, algo
  // que en Neon o Supabase exigiría permisos de superusuario.
  const out = await db.tx(async (tx) => {
    for (const table of [...order].reverse()) {
      try {
        // Las auto-referencias (accounts.parent_id, polizas.reversed_by…) impiden
        // borrar el padre mientras el hijo exista: se anulan antes del DELETE.
        const selfRefs = (byName.get(table)?.cols || []).filter((c) => c.ref === table).map((c) => c.name);
        if (selfRefs.length && hasCompany(table)) {
          for (const col of selfRefs) await tx.run(`UPDATE "${table}" SET "${col}" = NULL WHERE company_id = ?`, [dump.companyId]);
        }
        if (hasCompany(table)) await tx.run(`DELETE FROM "${table}" WHERE company_id = ?`, [dump.companyId]);
        else if (table === 'companies') await tx.run('DELETE FROM companies WHERE id = ?', [dump.companyId]);
      } catch (e) {
        throw new Error(`Restauración: fallo al limpiar "${table}": ${e.message}`);
      }
    }

    let restored = 0;
    for (const table of order) {
      const rows = dump.tables[table] || [];
      if (!rows.length) continue;
      if (!hasCompany(table) && table !== 'companies' && table !== 'users') continue;
      // Las columnas que apuntan a la misma tabla (polizas.reversed_by,
      // accounts.parent_id) pueden referirse a una fila que aún no existe:
      // se insertan en NULL y se corrigen al final de la tabla.
      const selfCols = (byName.get(table)?.cols || []).filter((c) => c.ref === table).map((c) => c.name);
      const deferred = [];

      for (const row of rows) {
        const clean = { ...row };
        const pending = {};
        for (const col of selfCols) {
          if (clean[col] !== null && clean[col] !== undefined) {
            pending[col] = clean[col];
            clean[col] = null;
          }
        }
        const keys = Object.keys(clean);
        try {
          await tx.run(
            `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
            keys.map((k) => clean[k]),
          );
        } catch (e) {
          throw new Error(`Restauración: fallo al insertar en "${table}" (id ${row.id ?? '—'}): ${e.message}`);
        }
        if (Object.keys(pending).length && row.id !== undefined) deferred.push([row.id, pending]);
        restored += 1;
      }

      for (const [id, pending] of deferred) {
        const sets = Object.keys(pending).map((c) => `"${c}" = ?`).join(', ');
        await tx.run(`UPDATE "${table}" SET ${sets} WHERE id = ?`, [...Object.values(pending), id]);
      }
    }

    // Las secuencias de PostgreSQL no avanzan con inserciones de id explícito:
    // sin este ajuste, el siguiente INSERT chocaría con la llave primaria.
    if (tx.dialect === 'postgres') {
      for (const t of order) {
        if (byName.get(t)?.primary) continue; // llave compuesta: no hay columna id
        // Un setval sobre una tabla sin secuencia aborta la transacción en
        // PostgreSQL; se consulta primero en lugar de capturar el error.
        const seq = await tx.get(`SELECT pg_get_serial_sequence('"${t}"', 'id') AS seq`);
        if (!seq?.seq) continue;
        await tx.run(`SELECT setval(?, COALESCE((SELECT MAX(id) FROM "${t}"), 1), (SELECT MAX(id) FROM "${t}") IS NOT NULL)`, [seq.seq]);
      }
    } else {
      for (const t of order) {
        await tx.run(
          `UPDATE sqlite_sequence SET seq = (SELECT COALESCE(MAX(id), 0) FROM "${t}") WHERE name = ? AND EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = ?)`,
          [t, t],
        ).catch(() => {});
      }
    }

    await audit(tx, { companyId: Number(dump.companyId), userId: byUserId, entity: 'backup', entityId: null, action: 'restore', after: { restored } });
    return { restored };
  });

  return out;
}
