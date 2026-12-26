/**
 * Cierre del ejercicio.
 *
 * - Periodo 13 «Ajustes de cierre», como en CONTPAQi.
 * - Póliza de cierre (Diario, 31/12) que cancela ingresos, costos, gastos y
 *   resultado integral de financiamiento contra 305.01 utilidad / 305.02 pérdida.
 * - La póliza de cierre vive en el periodo 13, aunque su fecha sea 31/12.
 * - Apertura del año siguiente: sólo el traspaso de 305.01/305.02 a 304.xx.
 *   Los saldos de balance se arrastran en los reportes; no se duplican.
 * - Ambas pólizas se contabilizan tras la vista previa y la reapertura las
 *   revierte con contra-póliza.
 * - Bloqueo de todos los periodos del año; reapertura sólo con motivo y bitácora.
 *
 * Los importes viven en centavos enteros, igual que el resto del sistema.
 */

import { insert, update } from '../db/index.js';
import { createPoliza, changeStatus, reversePoliza } from './polizas.js';
import { audit } from '../core/storage.js';
import { nowISO } from '../core/util.js';

const CUENTAS = {
  utilidad: '305.01',
  perdida: '305.02',
  utilidadAnterior: '304.01',
  perdidaAnterior: '304.02',
};

const RESULTADO = new Set(['ingresos', 'costos', 'gastos', 'rif']);
const BALANCE = new Set(['activo', 'pasivo', 'capital', 'orden']);

const fechaFin = (year) => `${year}-12-31`;
const dos = (v) => Number(v || 0);

/** Crea el periodo 13 del año si no existe. */
export async function abrirPeriodo13(db, { companyId, year }) {
  const existe = await db.get('SELECT * FROM periods WHERE company_id = ? AND year = ? AND month = 13', [companyId, Number(year)]);
  if (existe) return existe;
  const id = await insert(db, 'periods', {
    company_id: companyId,
    year: Number(year),
    month: 13,
    status: 'abierto',
    opened_at: nowISO(),
    created_at: nowISO(),
    updated_at: nowISO(),
  });
  return db.get('SELECT * FROM periods WHERE id = ?', [id]);
}

/** Saldos por cuenta entre dos fechas, sólo pólizas contabilizadas. */
async function saldos(db, companyId, desde, hasta) {
  return db.all(
    `SELECT a.id, a.code, a.name, a.type, a.sat_code, a.is_postable,
            COALESCE(SUM(pl.debit), 0) AS cargos,
            COALESCE(SUM(pl.credit), 0) AS abonos,
            COALESCE(SUM(pl.debit), 0) - COALESCE(SUM(pl.credit), 0) AS saldo
       FROM poliza_lines pl
       JOIN polizas p ON p.id = pl.poliza_id
       JOIN accounts a ON a.id = pl.account_id
      WHERE pl.company_id = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?
      GROUP BY a.id, a.code, a.name, a.type, a.sat_code, a.is_postable
      HAVING COALESCE(SUM(pl.debit), 0) <> 0 OR COALESCE(SUM(pl.credit), 0) <> 0
      ORDER BY a.code`,
    [companyId, desde, hasta],
  );
}

/** Validaciones previas: borradores, cuadre y cuentas sin agrupador. */
export async function validarCierre(db, { companyId, year }) {
  const y = Number(year);
  const problemas = [];

  const borradores = await db.all(
    "SELECT id, type, number FROM polizas WHERE company_id = ? AND date BETWEEN ? AND ? AND status = 'borrador' ORDER BY type, number",
    [companyId, `${y}-01-01`, `${y}-12-31`],
  );
  if (borradores.length) {
    problemas.push(`${borradores.length} póliza(s) en borrador: ${borradores.slice(0, 5).map((p) => `${p.type}-${p.number}`).join(', ')}`);
  }

  const filas = await saldos(db, companyId, `${y}-01-01`, `${y}-12-31`);
  const cargos = filas.reduce((a, r) => a + dos(r.cargos), 0);
  const abonos = filas.reduce((a, r) => a + dos(r.abonos), 0);
  if (cargos !== abonos) {
    problemas.push(`La balanza no cuadra: cargos ${(cargos / 100).toFixed(2)} contra abonos ${(abonos / 100).toFixed(2)}`);
  }

  const sinAgrupador = filas.filter((r) => Number(r.is_postable) === 1 && !r.sat_code);
  if (sinAgrupador.length) {
    problemas.push(`${sinAgrupador.length} cuenta(s) de último nivel sin código agrupador: ${sinAgrupador.slice(0, 5).map((r) => r.code).join(', ')}`);
  }

  return { ok: problemas.length === 0, problemas, cuadrado: cargos === abonos };
}

/** Vista previa de la póliza de cierre, sin escribir nada. */
export async function vistaPreviaCierre(db, { companyId, year }) {
  const y = Number(year);
  const filas = await saldos(db, companyId, `${y}-01-01`, `${y}-12-31`);
  const resultado = filas.filter((r) => RESULTADO.has(r.type));
  // saldo = cargos - abonos; el resultado del ejercicio es lo contrario:
  // los ingresos (acreedores) suman utilidad.
  const total = -resultado.reduce((a, r) => a + dos(r.saldo), 0);

  const cuentaUtilidad = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.utilidad]);
  const cuentaPerdida = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.perdida]);
  if (!cuentaUtilidad || !cuentaPerdida) {
    const err = new Error('Faltan las cuentas 305.01 Utilidad del ejercicio y 305.02 Pérdida del ejercicio en el catálogo.');
    err.status = 422;
    throw err;
  }

  const lines = resultado
    .filter((r) => dos(r.saldo) !== 0)
    .map((r) => ({
      account_id: r.id,
      code: r.code,
      name: r.name,
      debit: dos(r.saldo) < 0 ? -dos(r.saldo) : 0,
      credit: dos(r.saldo) > 0 ? dos(r.saldo) : 0,
    }));

  const destino = total >= 0 ? cuentaUtilidad : cuentaPerdida;
  lines.push({
    account_id: destino.id,
    code: destino.code,
    name: destino.name,
    debit: total < 0 ? -total : 0,
    credit: total > 0 ? total : 0,
  });

  return {
    resultado: total,
    tipo: total >= 0 ? 'utilidad' : 'pérdida',
    lines,
    cuentas: resultado.length,
  };
}

/** Póliza de apertura del año siguiente a partir de los saldos de balance. */
async function vistaPreviaApertura(db, { companyId, year }) {
  const y = Number(year);
  // Los saldos de balance se arrastran solos en los reportes: generar una
  // póliza con activo/pasivo/capital los duplicaría. Sólo se traspasa el
  // resultado del ejercicio a resultados de ejercicios anteriores.
  const filas = await saldos(db, companyId, `${y}-01-01`, `${y}-12-31`);
  const utilidad = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.utilidad]);
  const perdida = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.perdida]);
  const utilidadAnt = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.utilidadAnterior]);
  const perdidaAnt = await db.get("SELECT * FROM accounts WHERE company_id = ? AND sat_code = ?", [companyId, CUENTAS.perdidaAnterior]);

  const lines = [];
  const saldoUtilidad = utilidad ? dos(filas.find((r) => r.id === utilidad.id)?.saldo) : 0;
  const saldoPerdida = perdida ? dos(filas.find((r) => r.id === perdida.id)?.saldo) : 0;

  if (saldoUtilidad !== 0 && utilidadAnt) {
    const monto = -saldoUtilidad;
    lines.push({ account_id: utilidad.id, code: utilidad.code, name: utilidad.name, debit: monto, credit: 0 });
    lines.push({ account_id: utilidadAnt.id, code: utilidadAnt.code, name: utilidadAnt.name, debit: 0, credit: monto });
  }
  if (saldoPerdida !== 0 && perdidaAnt) {
    lines.push({ account_id: perdida.id, code: perdida.code, name: perdida.name, debit: 0, credit: saldoPerdida });
    lines.push({ account_id: perdidaAnt.id, code: perdidaAnt.code, name: perdidaAnt.name, debit: saldoPerdida, credit: 0 });
  }
  return { lines };
}

const concepto = (year, tipo) => `PÓLIZA DE ${tipo} ${year} — CIERRE DE EJERCICIO`;

// Una póliza revertida ya está compensada por su contra-póliza: no cuenta como
// cierre vigente, para que al volver a cerrar se genere una nueva.
const VIGENTE = "status <> 'cancelada' AND reversed_by IS NULL";

async function polizaDelCierre(db, companyId, year) {
  return db.get(
    `SELECT * FROM polizas WHERE company_id = ? AND concept = ? AND type = 'D' AND ${VIGENTE} ORDER BY id DESC LIMIT 1`,
    [companyId, concepto(year, 'CIERRE')],
  );
}

/**
 * Cierra el ejercicio: póliza de cierre en el periodo 13 (31/12), póliza de
 * apertura del año siguiente (01/01) y bloqueo de los trece periodos.
 *
 * Las dos pólizas quedan CONTABILIZADAS: el cierre no se queda pendiente de
 * revisión porque los reportes del ejercicio deben reflejarlo de inmediato.
 * Si el contador necesita corregir algo, reabre el ejercicio y la app revierte
 * ambas con contra-pólizas en su misma fecha y periodo.
 */
export async function cerrarEjercicio(db, { companyId, userId, year, motivo = null, ip = null }) {
  const y = Number(year);
  const validacion = await validarCierre(db, { companyId, year: y });
  if (!validacion.ok) {
    const err = new Error(`No se puede cerrar: ${validacion.problemas.join(' · ')}`);
    err.status = 409;
    err.problemas = validacion.problemas;
    throw err;
  }

  const existente = await polizaDelCierre(db, companyId, y);
  if (existente) {
    const err = new Error(`El ejercicio ${y} ya tiene póliza de cierre (${existente.type}-${existente.number}). Reábralo antes de volver a cerrarlo.`);
    err.status = 409;
    throw err;
  }

  await abrirPeriodo13(db, { companyId, year: y });
  const periodo13 = await db.get('SELECT id FROM periods WHERE company_id = ? AND year = ? AND month = 13', [companyId, y]);

  const contabilizar = async (id) => {
    // Se genera en borrador y se postea sólo después de la vista previa que el
    // usuario confirmó; es reversible con contra-póliza.
    for (const status of ['autorizada', 'contabilizada']) {
      await changeStatus(db, { companyId, userId, polizaId: id, status });
    }
  };
  const cierre = await vistaPreviaCierre(db, { companyId, year: y });
  if (!cierre.lines.some((l) => l.debit || l.credit)) {
    const err = new Error(`El ejercicio ${y} no tiene saldos de resultados que cerrar.`);
    err.status = 422;
    throw err;
  }
  const polizaCierre = await createPoliza(db, {
    companyId,
    userId,
    type: 'D',
    periodId: periodo13?.id,
    date: fechaFin(y),
    concept: concepto(y, 'CIERRE'),
    lines: cierre.lines.map((l) => ({ account_id: l.account_id, debit: l.debit, credit: l.credit, concept: 'CIERRE DEL EJERCICIO' })),
  });
  await contabilizar(polizaCierre.polizaId ?? polizaCierre.id);

  // El año siguiente necesita sus periodos para poder fechar la apertura.
  const periodoSiguiente = await db.get('SELECT id FROM periods WHERE company_id = ? AND year = ? AND month = 1', [companyId, y + 1]);
  if (!periodoSiguiente) {
    for (let m = 1; m <= 12; m += 1) {
      await insert(db, 'periods', {
        company_id: companyId, year: y + 1, month: m, status: 'abierto',
        opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO(),
      });
    }
  }
  const apertura = await vistaPreviaApertura(db, { companyId, year: y });
  let polizaApertura = null;
  if (apertura.lines.length) {
    polizaApertura = await createPoliza(db, {
      companyId,
      userId,
      type: 'D',
      date: `${y + 1}-01-01`,
      concept: concepto(y + 1, 'APERTURA'),
      lines: apertura.lines.map((l) => ({ account_id: l.account_id, debit: l.debit, credit: l.credit, concept: 'APERTURA DEL EJERCICIO' })),
    });
    await contabilizar(polizaApertura.polizaId ?? polizaApertura.id);
  }

  await db.run("UPDATE periods SET status = 'bloqueado', closed_at = ?, closed_by = ?, updated_at = ? WHERE company_id = ? AND year = ?", [
    nowISO(), userId || null, nowISO(), companyId, y,
  ]);
  if (periodo13) {
    await db.run("UPDATE periods SET status = 'bloqueado', updated_at = ? WHERE id = ?", [nowISO(), periodo13.id]);
  }

  await audit(db, {
    companyId,
    userId,
    entity: 'periods',
    entityId: y,
    action: 'cerrar_ejercicio',
    before: { year: y },
    after: {
      cierre: polizaCierre.polizaId ?? polizaCierre.id,
      apertura: polizaApertura ? polizaApertura.polizaId ?? polizaApertura.id : null,
      resultado: cierre.resultado,
      motivo,
    },
    ip,
  });

  return {
    year: y,
    resultado: cierre.resultado,
    tipo: cierre.tipo,
    cierre: polizaCierre.polizaId ?? polizaCierre.id,
    apertura: polizaApertura ? polizaApertura.polizaId ?? polizaApertura.id : null,
    lineasCierre: cierre.lines.length,
    lineasApertura: apertura.lines.length,
  };
}

/**
 * Reabre el ejercicio (sólo administrador, se valida en la API).
 * Regenera la apertura del año siguiente la próxima vez que se cierre.
 */
export async function reabrirEjercicio(db, { companyId, userId, year, motivo, ip = null }) {
  if (!motivo || String(motivo).trim().length < 10) {
    const err = new Error('La reapertura exige un motivo de al menos 10 caracteres.');
    err.status = 422;
    throw err;
  }
  const y = Number(year);
  const cierre = await polizaDelCierre(db, companyId, y);
  const apertura = await db.get(
    `SELECT * FROM polizas WHERE company_id = ? AND concept = ? AND type = 'D' AND ${VIGENTE} ORDER BY id DESC LIMIT 1`,
    [companyId, concepto(y + 1, 'APERTURA')],
  );
  if (!cierre) {
    const err = new Error(`El ejercicio ${y} no está cerrado.`);
    err.status = 409;
    throw err;
  }

  // Primero se desbloquea: sin periodo abierto no se podría capturar la
  // reversión, que era el punto donde antes se quedaba atorado.
  await db.run("UPDATE periods SET status = 'abierto', closed_at = NULL, closed_by = NULL, updated_at = ? WHERE company_id = ? AND year = ?", [
    nowISO(), companyId, y,
  ]);
  const periodoSiguiente = await db.get('SELECT id FROM periods WHERE company_id = ? AND year = ? AND month = 1', [companyId, y + 1]);
  if (!periodoSiguiente) {
    for (let m = 1; m <= 12; m += 1) {
      await insert(db, 'periods', { company_id: companyId, year: y + 1, month: m, status: 'abierto', opened_at: nowISO(), created_at: nowISO(), updated_at: nowISO() });
    }
  }

  const reversiones = [];
  for (const p of [cierre, apertura].filter(Boolean)) {
    if (p.status === 'contabilizada') {
      const r = await reversePoliza(db, { companyId, userId, polizaId: p.id, reason: motivo, ip });
      reversiones.push({ poliza: p.id, contra: r.polizaId });
    } else {
      await db.run('DELETE FROM poliza_lines WHERE poliza_id = ?', [p.id]);
      await db.run('DELETE FROM polizas WHERE id = ?', [p.id]);
      reversiones.push({ poliza: p.id, eliminada: true });
    }
  }

  await audit(db, {
    companyId,
    userId,
    entity: 'periods',
    entityId: y,
    action: 'reabrir_ejercicio',
    before: { cierre: cierre.id, apertura: apertura?.id ?? null },
    after: { motivo, reversiones },
    ip,
  });

  return { year: y, reabierto: true, reversiones };
}

/** Estado del cierre del año, para la pantalla. */
export async function estadoCierre(db, { companyId, year }) {
  const y = Number(year);
  const cierre = await polizaDelCierre(db, companyId, y);
  const apertura = await db.get(
    `SELECT * FROM polizas WHERE company_id = ? AND concept = ? AND type = 'D' AND ${VIGENTE} ORDER BY id DESC LIMIT 1`,
    [companyId, concepto(y + 1, 'APERTURA')],
  );
  const periodos = await db.all('SELECT month, status FROM periods WHERE company_id = ? AND year = ? ORDER BY month', [companyId, y]);
  return {
    year: y,
    cerrado: Boolean(cierre),
    polizaCierre: cierre ? { id: cierre.id, type: cierre.type, number: cierre.number, status: cierre.status, date: cierre.date } : null,
    polizaApertura: apertura ? { id: apertura.id, type: apertura.type, number: apertura.number, status: apertura.status, date: apertura.date } : null,
    periodos,
  };
}
