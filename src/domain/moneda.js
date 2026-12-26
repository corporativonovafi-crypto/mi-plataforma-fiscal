/**
 * Bloque 4 · Moneda extranjera: tipo de cambio por fecha y revaluación al cierre.
 *
 * La diferencia depende de la NATURALEZA de la cuenta:
 *   activo en USD  y sube el tipo de cambio → utilidad (vale más lo que tenemos)
 *   pasivo en USD  y sube el tipo de cambio → PÉRDIDA  (debemos más en pesos)
 * En centavos: diferencia = ± saldo_me × (tc_nuevo − tc_anterior), con signo
 * positivo = utilidad y negativo = pérdida.
 *
 * Las cuentas de resultado se validan contra el Anexo 24 (RMF 2026):
 * utilidad cambiaria 702.01 / 702.02 / 702.03 y pérdida cambiaria 701.01 /
 * 701.02 / 701.03. Si la cuenta que se pasa no es una de ellas, se rechaza.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';
import { createPoliza } from './polizas.js';
import { cuentaId } from './depreciacion.js';

export const CUENTA_GANANCIA = '702.01';
export const CUENTA_PERDIDA = '701.01';
export const ANEXO24_GANANCIA = ['702.01', '702.02', '702.03'];
export const ANEXO24_PERDIDA = ['701.01', '701.02', '701.03'];

/** Cuenta contable con su tipo y su código agrupador del SAT. */
export async function cuentaContable(db, companyId, codigo) {
  const row = await db.get('SELECT id, code, name, type, sat_code FROM accounts WHERE company_id = ? AND code = ?', [companyId, codigo]);
  if (!row) { const e = new Error(`No existe la cuenta ${codigo} en el catálogo de la empresa`); e.status = 422; throw e; }
  return row;
}

/** Valida que el código pertenezca a las cuentas de resultado cambiario del Anexo 24. */
export async function validarCuentaCambiaria(db, companyId, codigo, tipo) {
  const row = await cuentaContable(db, companyId, codigo);
  const sat = String(row.sat_code || row.code || '');
  const lista = tipo === 'ganancia' ? ANEXO24_GANANCIA : ANEXO24_PERDIDA;
  const ok = lista.some((c) => sat === c || sat.startsWith(`${c.split('.')[0]}.`)) && sat.startsWith(tipo === 'ganancia' ? '702' : '701');
  if (!ok) {
    const e = new Error(`La cuenta ${codigo} (${row.name}) no es de ${tipo === 'ganancia' ? 'utilidad' : 'pérdida'} cambiaria del Anexo 24: use ${lista[0]} y familia`);
    e.status = 422; throw e;
  }
  return row;
}

export async function registrarTc(db, { companyId, fecha, moneda, tipoCambio, fuente }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha inválida');
  const tc = Number(tipoCambio);
  if (!(tc > 0)) throw new Error('El tipo de cambio debe ser mayor a cero');
  const id = await insert(db, 'tipos_cambio', { company_id: companyId, fecha, moneda: String(moneda || 'USD').toUpperCase(), tipo_cambio: tc, fuente: fuente || null });
  return { id, fecha, moneda: String(moneda || 'USD').toUpperCase(), tipo_cambio: tc };
}

export async function altaCuenta(db, { companyId, cuenta, moneda, saldoMe, tcOriginal }) {
  const tc = Number(tcOriginal);
  if (!cuenta || !moneda) throw new Error('Cuenta y moneda son obligatorias');
  if (!(tc > 0)) throw new Error('El tipo de cambio original debe ser mayor a cero');
  const saldo = Math.round(Number(saldoMe) || 0);
  // La naturaleza sale de la cuenta contable: pasivo si es de pasivo, activo en lo demás.
  const acc = await cuentaContable(db, companyId, cuenta);
  const naturaleza = acc.type === 'pasivo' ? 'pasivo' : 'activo';
  const id = await insert(db, 'cuentas_extranjeras', { company_id: companyId, cuenta, moneda: String(moneda).toUpperCase(),
    saldo_me: saldo, naturaleza, tc_original: tc, tc_actual: tc, created_at: nowISO(), updated_at: nowISO() });
  return { id, naturaleza, valor_mxn: Math.round((saldo / 100) * tc * 100) };
}

/**
 * Diferencia por cambio: + utilidad, − pérdida.
 * En un pasivo el signo se invierte: si sube el tipo de cambio, la deuda crece.
 */
export function diferenciaRevaluacion(saldoMe, tcAnterior, tcNuevo, naturaleza = 'activo') {
  const base = Math.round(Number(saldoMe) * (Number(tcNuevo) - Number(tcAnterior)));
  return naturaleza === 'pasivo' ? -base : base;
}

export async function listarCuentas(db, companyId) {
  const rows = await db.all('SELECT * FROM cuentas_extranjeras WHERE company_id = ? ORDER BY moneda, cuenta', [companyId]);
  return rows.map((r) => ({
    ...r,
    valor_original: Math.round(Number(r.saldo_me) * Number(r.tc_original)),
    valor_actual: Math.round(Number(r.saldo_me) * Number(r.tc_actual)),
    diferencia: diferenciaRevaluacion(r.saldo_me, r.tc_original, r.tc_actual, r.naturaleza || 'activo'),
  }));
}

export async function revaluar(db, { companyId, fecha, tipoCambio, moneda = null, userId = null, generarPoliza = true, ip = null, cuentaGanancia = CUENTA_GANANCIA, cuentaPerdida = CUENTA_PERDIDA }) {
  const tc = Number(tipoCambio);
  if (!(tc > 0)) throw new Error('El tipo de cambio debe ser mayor a cero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha inválida');
  const cuentas = await db.all('SELECT * FROM cuentas_extranjeras WHERE company_id = ? ' + (moneda ? 'AND moneda = ?' : ''), moneda ? [companyId, moneda] : [companyId]);
  if (!cuentas.length) throw new Error('No hay cuentas en moneda extranjera');
  const resultado = { fecha, tipo_cambio: tc, movimientos: [], poliza_id: null, ganancia: 0, perdida: 0 };
  const lines = [];
  for (const c of cuentas) {
    const natura = c.naturaleza || 'activo';
    const dif = diferenciaRevaluacion(c.saldo_me, c.tc_actual, tc, natura);
    if (dif === 0) continue;
    resultado.movimientos.push({ cuenta_id: c.id, cuenta: c.cuenta, moneda: c.moneda, naturaleza: natura, saldo_me: c.saldo_me,
      tc_anterior: Number(c.tc_actual), tc_nuevo: tc, diferencia: dif });
    if (dif > 0) resultado.ganancia += dif; else resultado.perdida += -dif;
    if (generarPoliza) {
      const ext = await cuentaId(db, companyId, c.cuenta);
      if (dif > 0) {
        if (natura === 'pasivo') {
          // La deuda baja en pesos: cargo al pasivo, abono a utilidad cambiaria.
          lines.push({ account_id: ext, debit: dif, credit: 0, concept: `Revaluación pasivo ${c.moneda}`, reference: fecha },
            { account_id: await cuentaId(db, companyId, cuentaGanancia), debit: 0, credit: dif, concept: `Utilidad cambiaria ${c.moneda}`, reference: fecha });
        } else {
          lines.push({ account_id: ext, debit: dif, credit: 0, concept: `Revaluación activo ${c.moneda}`, reference: fecha },
            { account_id: await cuentaId(db, companyId, cuentaGanancia), debit: 0, credit: dif, concept: `Utilidad cambiaria ${c.moneda}`, reference: fecha });
        }
      } else if (natura === 'pasivo') {
        // La deuda sube en pesos: cargo a pérdida cambiaria, abono al pasivo.
        lines.push({ account_id: await cuentaId(db, companyId, cuentaPerdida), debit: -dif, credit: 0, concept: `Pérdida cambiaria ${c.moneda}`, reference: fecha },
          { account_id: ext, debit: 0, credit: -dif, concept: `Revaluación pasivo ${c.moneda}`, reference: fecha });
      } else {
        lines.push({ account_id: await cuentaId(db, companyId, cuentaPerdida), debit: -dif, credit: 0, concept: `Pérdida cambiaria ${c.moneda}`, reference: fecha },
          { account_id: ext, debit: 0, credit: -dif, concept: `Revaluación activo ${c.moneda}`, reference: fecha });
      }
    }
  }
  if (generarPoliza && lines.length) {
    // Las cuentas de resultado se validan contra el Anexo 24 antes de armar la póliza.
    if (resultado.ganancia > 0) await validarCuentaCambiaria(db, companyId, cuentaGanancia, 'ganancia');
    if (resultado.perdida > 0) await validarCuentaCambiaria(db, companyId, cuentaPerdida, 'perdida');
    for (const c of cuentas) await cuentaId(db, companyId, c.cuenta);
    const p = await createPoliza(db, { companyId, userId, type: 'D', date: fecha, concept: `Revaluación de moneda extranjera al ${fecha}`,
      source: 'moneda_extranjera', ip, lines });
    resultado.poliza_id = p.polizaId;
  }
  for (const m of resultado.movimientos) {
    await insert(db, 'revaluaciones', { company_id: companyId, cuenta_id: m.cuenta_id, fecha, moneda: m.moneda, saldo_me: m.saldo_me,
      tc_anterior: m.tc_anterior, tc_nuevo: tc, diferencia: m.diferencia, poliza_id: resultado.poliza_id, created_at: nowISO() });
    await db.run('UPDATE cuentas_extranjeras SET tc_actual = ?, updated_at = ? WHERE id = ? AND company_id = ?', [tc, nowISO(), m.cuenta_id, companyId]);
  }
  return resultado;
}
