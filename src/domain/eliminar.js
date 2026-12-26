/**
 * Eliminación de CFDI y de estados de cuenta importados.
 *
 * Reglas:
 *  - Un CFDI ligado a una póliza (poliza_cfdi o poliza_lines.cfdi_uuid) no se
 *    borra: primero se revierte la póliza. El error dice cuál.
 *  - Todo lo relacionado se borra en una sola transacción.
 *  - Los archivos (XML/PDF) también salen del almacén, no sólo de la tabla.
 *  - Si era un complemento de pago, se recalcula el saldo de las facturas.
 *  - Queda en la bitácora con usuario, IP y los datos del comprobante.
 */

import { update } from '../db/index.js';
import { deleteFile, audit } from '../core/storage.js';
import { recalcPaymentStatus } from './cfdi.js';
import { nowISO } from '../core/util.js';

const uuidIgual = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

/** Póliza que impide borrar el CFDI, si existe. */
async function polizaQueLoTiene(db, companyId, cfdi) {
  const porId = await db.get(
    `SELECT p.id, p.type, p.number FROM poliza_cfdi pc
       JOIN polizas p ON p.id = pc.poliza_id
      WHERE pc.company_id = ? AND pc.cfdi_id = ? LIMIT 1`,
    [companyId, cfdi.id],
  );
  if (porId) return porId;
  return db.get(
    `SELECT p.id, p.type, p.number FROM poliza_lines pl
       JOIN polizas p ON p.id = pl.poliza_id
      WHERE pl.company_id = ? AND upper(pl.cfdi_uuid) = upper(?) LIMIT 1`,
    [companyId, cfdi.uuid],
  );
}

/**
 * Elimina un CFDI libre. Devuelve { uuid, archivos, relacionados }.
 * Lanza error 409 cuando está en una póliza y 404 cuando no existe.
 */
export async function deleteCfdi(db, { companyId, cfdiId = null, uuid = null, userId, ip = null }) {
  const cfdi = cfdiId
    ? await db.get('SELECT * FROM cfdi WHERE company_id = ? AND id = ?', [companyId, Number(cfdiId)])
    : await db.get('SELECT * FROM cfdi WHERE company_id = ? AND upper(uuid) = upper(?)', [companyId, String(uuid || '')]);
  if (!cfdi) {
    const err = new Error('El CFDI no existe en esta empresa.');
    err.status = 404;
    throw err;
  }

  const poliza = await polizaQueLoTiene(db, companyId, cfdi);
  if (poliza) {
    const err = new Error(
      `No se puede eliminar: el CFDI está en la póliza ${poliza.type}-${poliza.number}. Revierta esa póliza primero.`,
    );
    err.status = 409;
    err.poliza = poliza;
    throw err;
  }

  // Una provisión ya aplicada equivale a tener póliza: no se borra en silencio.
  const provisionAplicada = await db.get(
    "SELECT id, poliza_id FROM provisions WHERE company_id = ? AND cfdi_id = ? AND poliza_id IS NOT NULL LIMIT 1",
    [companyId, cfdi.id],
  );
  if (provisionAplicada) {
    const err = new Error(
      `No se puede eliminar: tiene una provisión aplicada en la póliza #${provisionAplicada.poliza_id}. Revierta esa póliza primero.`,
    );
    err.status = 409;
    throw err;
  }

  // Facturas relacionadas (sólo si es complemento de pago).
  const relacionados = [...new Set(
    (await db.all('SELECT DISTINCT related_uuid FROM cfdi_payments WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]))
      .map((r) => r.related_uuid)
      .filter(Boolean),
  )];

  const archivos = [cfdi.file_id, cfdi.pdf_file_id].filter(Boolean);

  await db.tx(async () => {
    await db.run('DELETE FROM transaction_matches WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    await db.run('DELETE FROM provisions WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    await db.run('DELETE FROM cfdi_payments WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    await db.run('DELETE FROM cfdi_relations WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    await db.run('DELETE FROM cfdi_taxes WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    await db.run('DELETE FROM cfdi_items WHERE company_id = ? AND cfdi_id = ?', [companyId, cfdi.id]);
    // Si el comprobante iba dentro de un complemento, las referencias al mismo
    // UUID se van con él; el CFDI de pago ya no puede apuntar a una factura.
    await db.run('DELETE FROM cfdi_relations WHERE company_id = ? AND upper(related_uuid) = upper(?)', [companyId, cfdi.uuid]);
    await db.run('DELETE FROM cfdi WHERE company_id = ? AND id = ?', [companyId, cfdi.id]);
    // Las filas de `files` las quita deleteFile: necesita leerlas para saber la
    // ruta y borrar también el objeto del almacén.
  });

  // Fuera de la transacción: el almacén no participa del COMMIT/ROLLBACK.
  const fallosArchivo = [];
  for (const id of archivos) {
    try {
      await deleteFile(db, id);
    } catch (e) {
      fallosArchivo.push({ id, error: e.message });
    }
  }

  const pagos = [];
  for (const rel of relacionados) {
    const estado = await recalcPaymentStatus(db, companyId, rel);
    if (estado) pagos.push({ uuid: rel, ...estado });
  }

  await audit(db, {
    companyId,
    userId,
    entity: 'cfdi',
    entityId: cfdi.id,
    action: 'eliminar',
    before: {
      uuid: cfdi.uuid,
      type: cfdi.type,
      rfc_emisor: cfdi.rfc_emisor,
      nombre_emisor: cfdi.nombre_emisor,
      rfc_receptor: cfdi.rfc_receptor,
      total: cfdi.total,
      fecha: cfdi.fecha,
      archivos,
    },
    after: { relacionados: pagos },
    ip,
  });

  return { uuid: cfdi.uuid, archivos, fallosArchivo, relacionados: pagos };
}

/** Elimina varios CFDI; informa por separado los que quedaron ligados a pólizas. */
export async function deleteCfdiBulk(db, { companyId, ids = [], userId, ip = null }) {
  const eliminados = [];
  const rechazados = [];
  for (const id of ids) {
    try {
      eliminados.push(await deleteCfdi(db, { companyId, cfdiId: id, userId, ip }));
    } catch (e) {
      if (e.status === 404 || e.status === 409) rechazados.push({ id, motivo: e.message });
      else throw e;
    }
  }
  return { eliminados: eliminados.length, rechazados, detalle: eliminados };
}

/**
 * Elimina un estado de cuenta importado: su archivo y sus movimientos.
 * Sólo se permite si ningún movimiento tiene póliza ni asociación.
 */
export async function deleteStatement(db, { companyId, statementId, userId, ip = null }) {
  const st = await db.get('SELECT * FROM bank_statements WHERE company_id = ? AND id = ?', [companyId, Number(statementId)]);
  if (!st) {
    const err = new Error('El estado de cuenta no existe.');
    err.status = 404;
    throw err;
  }

  const conPoliza = await db.get(
    `SELECT t.id, t.reference, t.poliza_id, p.type AS poliza_type, p.number AS poliza_number
       FROM bank_transactions t LEFT JOIN polizas p ON p.id = t.poliza_id
      WHERE t.company_id = ? AND t.statement_id = ? AND t.poliza_id IS NOT NULL LIMIT 1`,
    [companyId, st.id],
  );
  if (conPoliza) {
    const err = new Error(
      `No se puede eliminar: el movimiento ${conPoliza.reference || conPoliza.id} está en la póliza ${conPoliza.poliza_type}-${conPoliza.poliza_number}. Revierta esa póliza primero.`,
    );
    err.status = 409;
    throw err;
  }
  const conAsociacion = await db.get(
    `SELECT m.id FROM transaction_matches m
       JOIN bank_transactions t ON t.id = m.transaction_id
      WHERE t.company_id = ? AND t.statement_id = ? LIMIT 1`,
    [companyId, st.id],
  );
  if (conAsociacion) {
    const err = new Error('No se puede eliminar: uno de los movimientos está asociado a un CFDI. Quite la asociación primero.');
    err.status = 409;
    throw err;
  }

  const movimientos = Number(
    (await db.get('SELECT COUNT(*) AS n FROM bank_transactions WHERE company_id = ? AND statement_id = ?', [companyId, st.id]))?.n || 0,
  );

  await db.tx(async () => {
    await db.run('DELETE FROM bank_transactions WHERE company_id = ? AND statement_id = ?', [companyId, st.id]);
    await db.run('DELETE FROM bank_statements WHERE company_id = ? AND id = ?', [companyId, st.id]);
  });

  const archivo = [];
  if (st.file_id) {
    try {
      await deleteFile(db, st.file_id);
      archivo.push(st.file_id);
    } catch (e) {
      archivo.push({ id: st.file_id, error: e.message });
    }
  }

  await audit(db, {
    companyId,
    userId,
    entity: 'bank_statements',
    entityId: st.id,
    action: 'eliminar',
    before: { file_name: st.file_name, year: st.year, month: st.month, movimientos, file_id: st.file_id },
    after: { archivo: archivo.filter((x) => typeof x === 'number') },
    ip,
  });

  return { id: st.id, nombre: st.file_name, movimientos, archivo };
}

export { uuidIgual };
