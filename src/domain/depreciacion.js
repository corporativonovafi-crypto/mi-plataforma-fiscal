/**
 * Bloque 4 · Activos fijos y depreciación en línea recta.
 *
 * La tasa anual vive en `tasas_depreciacion` con fuente y vigencia (no se
 * escribe en el código). La depreciación mensual es
 *   (monto - valor de salvamento) × tasa / 12
 * y se registra mes por mes; el último mes se recorta para no pasar del monto.
 * Con `generarPoliza` se crea la póliza en borrador: cargo al gasto y abono a
 * la depreciación acumulada.
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';
import { createPoliza } from './polizas.js';
import { leerAjustes } from './ajustes.js';

const TASAS_BASE = [
  ['edificios', 5, '152.01', '171.01', '601.84', 'LISR art. 34 y 35 (edificios 5%)'],
  ['maquinaria', 10, '153.01', '171.02', '601.84', 'LISR art. 34 y 35 (maquinaria 10%)'],
  ['automoviles', 25, '154.01', '171.03', '601.84', 'LISR art. 34 y 35 (automóviles 25%)'],
  ['mobiliario', 10, '155.01', '171.04', '601.84', 'LISR art. 34 y 35 (mobiliario 10%)'],
  ['computo', 30, '156.01', '171.05', '601.84', 'LISR art. 34 y 35 (equipo de cómputo 30%)'],
  ['otros', 10, '155.01', '171.08', '601.84', 'LISR art. 34 y 35 (otros activos 10%)'],
];

export async function listarTasas(db) {
  let rows = await db.all('SELECT * FROM tasas_depreciacion ORDER BY categoria');
  if (!rows.length) {
    for (const [categoria, tasa, act, dep, gas, fuente] of TASAS_BASE) {
      await insert(db, 'tasas_depreciacion', { categoria, tasa_anual: tasa, cuenta_activo: act, cuenta_depreciacion: dep,
        cuenta_gasto: gas, fuente, vigencia_desde: '2026-01-01', vigencia_hasta: null });
    }
    rows = await db.all('SELECT * FROM tasas_depreciacion ORDER BY categoria');
  }
  return rows;
}

export function tasaDe(tasas, categoria) {
  const t = tasas.find((x) => x.categoria === categoria);
  if (!t) throw new Error(`No hay tasa configurada para la categoría ${categoria}`);
  return Number(t.tasa_anual);
}

export async function altaActivo(db, { companyId, nombre, categoria, fechaAdquisicion, monto, valorSalvamento = 0, tasa, cuentaActivo, cuentaDepreciacion, cuentaGasto, notas }) {
  if (!nombre) throw new Error('Ponga el nombre del activo');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaAdquisicion || ''))) throw new Error('Fecha de adquisición inválida');
  const n = Math.round(Number(monto) || 0);
  if (n <= 0) throw new Error('El monto debe ser mayor a cero');
  const salv = Math.max(0, Math.round(Number(valorSalvamento) || 0));
  if (salv >= n) throw new Error('El valor de salvamento no puede igualar o superar el monto');
  const tasas = await listarTasas(db);
  const t = tasas.find((x) => x.categoria === categoria);
  if (!t) throw new Error('Categoría no válida');
  const tasaFinal = Number(tasa) || Number(t.tasa_anual);
  const id = await insert(db, 'activos_fijos', { company_id: companyId, nombre, categoria, fecha_adquisicion: fechaAdquisicion,
    monto: n, valor_salvamento: salv, tasa_anual: tasaFinal, meses_depreciados: 0, depreciacion_acumulada: 0,
    cuenta_activo: cuentaActivo || t.cuenta_activo, cuenta_depreciacion: cuentaDepreciacion || t.cuenta_depreciacion,
    cuenta_gasto: cuentaGasto || t.cuenta_gasto, estatus: 'activo', notas: notas || null, created_at: nowISO(), updated_at: nowISO() });
  return { id, tasa: tasaFinal, mensual: depreciacionMensual(n, salv, tasaFinal) };
}

/** Depreciación de un mes completo. */
export function depreciacionMensual(monto, salvamento, tasaAnual) {
  return Math.round(((Number(monto) - Number(salvamento)) * Number(tasaAnual)) / 1200);
}

export function mesDe(fecha) { return String(fecha).slice(0, 7); }

export async function listarActivos(db, companyId) {
  const rows = await db.all('SELECT * FROM activos_fijos WHERE company_id = ? ORDER BY estatus, nombre', [companyId]);
  return rows.map((r) => {
    const base = Number(r.monto) - Number(r.valor_salvamento);
    const pendiente = Math.max(0, base - Number(r.depreciacion_acumulada));
    return { ...r, mensual: depreciacionMensual(r.monto, r.valor_salvamento, r.tasa_anual), pendiente, terminado: pendiente === 0 };
  });
}

export async function cuentaId(db, companyId, codigo) {
  const acc = await db.get('SELECT id FROM accounts WHERE company_id = ? AND code = ?', [companyId, codigo]);
  if (!acc) { const e = new Error(`No existe la cuenta ${codigo} en el catálogo de la empresa`); e.status = 422; throw e; }
  return acc.id;
}

export async function depreciar(db, { companyId, periodo, userId, generarPoliza = true, ip = null }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo || ''))) throw new Error('Periodo inválido, use AAAA-MM');
  const activos = await db.all("SELECT * FROM activos_fijos WHERE company_id = ? AND estatus = 'activo'", [companyId]);
  const ajustes = await leerAjustes(db, companyId);
  // Inicio de la depreciación: en el mes de adquisición (por omisión) o al mes siguiente.
  const inicio = ajustes.depreciacion?.inicio || 'mismo_mes'; // mismo_mes | mes_siguiente | prorrateo
  const inicioSiguiente = inicio === 'mes_siguiente';
  const pendientes = [];
  for (const a of activos) {
    if (mesDe(a.fecha_adquisicion) > periodo) continue; // aún no existía
    if (inicioSiguiente && mesDe(a.fecha_adquisicion) === periodo) continue; // empieza el mes siguiente
    const ya = await db.get('SELECT id FROM depreciacion_registros WHERE company_id = ? AND activo_id = ? AND periodo = ?', [companyId, a.id, periodo]);
    if (ya) continue; // ya depreciado ese mes
    const base = Number(a.monto) - Number(a.valor_salvamento);
    const pendiente = base - Number(a.depreciacion_acumulada);
    if (pendiente <= 0) continue;
    let importe = depreciacionMensual(a.monto, a.valor_salvamento, a.tasa_anual);
    if (inicio === 'prorrateo' && mesDe(a.fecha_adquisicion) === periodo) {
      // Mes de adquisición a prorrata: se deprecian los días que el activo estuvo en uso.
      const [anioP, mesP] = periodo.split('-').map(Number);
      const diasMes = new Date(Date.UTC(anioP, mesP, 0)).getUTCDate();
      const dia = Number(String(a.fecha_adquisicion).slice(8, 10));
      const diasEnUso = Math.max(1, diasMes - dia + 1);
      importe = Math.round((importe * diasEnUso) / diasMes);
    }
    importe = Math.min(importe, pendiente);
    if (importe > 0) pendientes.push({ a, importe });
  }
  if (!pendientes.length) return { periodo, registros: [], total: 0, poliza_id: null };

  // Una sola póliza al mes con todos los activos: así dos activos del mismo
  // importe no chocan con el control de pólizas repetidas.
  let polizaId = null;
  if (generarPoliza) {
    const lines = [];
    for (const { a, importe } of pendientes) {
      lines.push({ account_id: await cuentaId(db, companyId, a.cuenta_gasto), debit: importe, credit: 0, concept: `Depreciación ${a.nombre}`, reference: periodo });
      lines.push({ account_id: await cuentaId(db, companyId, a.cuenta_depreciacion), debit: 0, credit: importe, concept: `Depreciación acumulada ${a.nombre}`, reference: periodo });
    }
    const [anio, mes] = periodo.split('-').map(Number);
    const ultimo = new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
    const p = await createPoliza(db, { companyId, userId, type: 'D', date: ultimo, concept: `Depreciación del ejercicio ${periodo}`,
      source: 'depreciacion', ip, lines });
    polizaId = p.polizaId;
  }

  const resultado = { periodo, registros: [], total: 0, poliza_id: polizaId };
  for (const { a, importe } of pendientes) {
    const acumulado = Number(a.depreciacion_acumulada) + importe;
    await insert(db, 'depreciacion_registros', { company_id: companyId, activo_id: a.id, periodo, importe, acumulado, poliza_id: polizaId, created_at: nowISO() });
    await db.run('UPDATE activos_fijos SET depreciacion_acumulada = ?, meses_depreciados = meses_depreciados + 1, updated_at = ? WHERE id = ? AND company_id = ?',
      [acumulado, nowISO(), a.id, companyId]);
    resultado.registros.push({ activo_id: a.id, nombre: a.nombre, importe, acumulado, poliza_id: polizaId });
    resultado.total += importe;
  }
  return resultado;
}

/**
 * Baja (venta) de un activo fijo.
 *
 *   valor contable = monto − depreciación acumulada
 *   resultado      = precio de venta − valor contable  (positivo utilidad, negativo pérdida)
 *
 * Póliza en borrador: cargo a depreciación acumulada y a la cuenta de cobro por
 * el precio; abono al activo por su monto original; la diferencia va a la cuenta
 * de utilidad o de pérdida que se indique.
 */
export async function bajaActivo(db, { companyId, activoId, fecha, precioVenta, tipo = 'venta', aCredito = false,
  cuentaCobro, cuentaGanancia, cuentaPerdida, userId = null, generarPoliza = true, ip = null }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha de baja inválida');
  if (!['venta', 'destruccion', 'donacion', 'siniestro'].includes(tipo)) throw new Error('Tipo de baja no válido (venta, destruccion, donacion o siniestro)');
  const a = await db.get('SELECT * FROM activos_fijos WHERE company_id = ? AND id = ?', [companyId, Number(activoId)]);
  if (!a) throw new Error('Activo no encontrado');
  if (a.estatus !== 'activo') throw new Error('El activo ya está dado de baja');
  // Venta y siniestro (lo que paga el seguro) pueden tener importe; destrucción y
  // donación no: todo el valor contable es pérdida.
  const conImporte = tipo === 'venta' || tipo === 'siniestro';
  const precio = conImporte ? Math.round(Number(precioVenta) || 0) : 0;
  if (precio < 0) throw new Error('El precio de venta no puede ser negativo');
  if (!conImporte && Number(precioVenta)) throw new Error('En destrucción o donación no se captura precio de venta');
  const acumulada = Number(a.depreciacion_acumulada);
  const valorContable = Number(a.monto) - acumulada;
  const resultado = precio - valorContable;

  let polizaId = null;
  if (generarPoliza) {
    if (precio > 0 && !cuentaCobro) throw new Error('Indique la cuenta de cobro (banco o clientes)');
    if (aCredito) {
      // Venta a crédito: la contrapartida debe ser una cuenta de clientes del Anexo 24 (105.xx).
      const acc = await cuentaContableSimple(db, companyId, cuentaCobro);
      const sat = String(acc.sat_code || acc.code || '');
      if (!sat.startsWith('105')) throw new Error(`La venta a crédito debe ir contra clientes (105.xx del Anexo 24); la cuenta ${cuentaCobro} es ${sat}`);
    }
    const lineas = [];
    // Si el activo no tiene depreciación acumulada no se manda una partida en cero.
    if (acumulada > 0) lineas.push({ account_id: await cuentaId(db, companyId, a.cuenta_depreciacion), debit: acumulada, credit: 0, concept: `Baja: depreciación acumulada ${a.nombre}`, reference: fecha });
    lineas.push({ account_id: await cuentaId(db, companyId, a.cuenta_activo), debit: 0, credit: Number(a.monto), concept: `Baja del activo ${a.nombre}`, reference: fecha });
    if (precio > 0) lineas.push({ account_id: await cuentaId(db, companyId, cuentaCobro), debit: precio, credit: 0, concept: `${tipo === 'venta' ? 'Venta' : tipo === 'siniestro' ? 'Recuperación de seguro' : 'Baja'} de ${a.nombre}${aCredito ? ' a crédito' : ''}`, reference: fecha });
    if (resultado > 0) {
      if (!cuentaGanancia) throw new Error('Indique la cuenta de utilidad por venta de activo');
      lineas.push({ account_id: await cuentaId(db, companyId, cuentaGanancia), debit: 0, credit: resultado, concept: `Utilidad en venta de ${a.nombre}`, reference: fecha });
    } else if (resultado < 0) {
      if (!cuentaPerdida) throw new Error(tipo === 'venta' ? 'Indique la cuenta de pérdida por venta de activo' : 'Indique la cuenta de pérdida por baja del activo');
      lineas.push({ account_id: await cuentaId(db, companyId, cuentaPerdida), debit: -resultado, credit: 0,
        concept: tipo === 'venta' ? `Pérdida en venta de ${a.nombre}` : `Pérdida por ${tipo} de ${a.nombre}`, reference: fecha });
    }
    const p = await createPoliza(db, { companyId, userId, type: 'D', date: fecha, concept: `Baja de activo fijo (${tipo}): ${a.nombre}`,
      source: 'baja_activo', ip, lines: lineas });
    polizaId = p.polizaId;
  }
  await db.run("UPDATE activos_fijos SET estatus = 'baja', fecha_baja = ?, tipo_baja = ?, a_credito = ?, precio_venta = ?, resultado_baja = ?, poliza_baja_id = ?, updated_at = ? WHERE id = ? AND company_id = ?",
    [fecha, tipo, aCredito ? 1 : 0, precio, resultado, polizaId, nowISO(), a.id, companyId]);
  return { activo_id: a.id, nombre: a.nombre, fecha, tipo, a_credito: !!aCredito, valor_contable: valorContable, precio_venta: precio, resultado, poliza_id: polizaId };
}

async function cuentaContableSimple(db, companyId, codigo) {
  const row = await db.get('SELECT id, code, name, type, sat_code FROM accounts WHERE company_id = ? AND code = ?', [companyId, codigo]);
  if (!row) { const e = new Error(`No existe la cuenta ${codigo} en el catálogo de la empresa`); e.status = 422; throw e; }
  return row;
}

/**
 * Recuperación del seguro DESPUÉS de haber dado de baja el activo por siniestro.
 *
 * Al dar de baja sin importe se reconoció la pérdida por todo el valor contable.
 * Cuando el seguro paga, se disminuye esa pérdida: cargo a la cuenta de cobro y
 * abono a la MISMA cuenta de pérdida que se usó en la baja. La pérdida neta del
 * activo es valor contable − recuperación.
 */
export async function recuperarSeguro(db, { companyId, activoId, fecha, monto, cuentaCobro, cuentaPerdida, userId = null, generarPoliza = true, ip = null }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha inválida');
  const a = await db.get('SELECT * FROM activos_fijos WHERE company_id = ? AND id = ?', [companyId, Number(activoId)]);
  if (!a) throw new Error('Activo no encontrado');
  if (a.tipo_baja !== 'siniestro') throw new Error('El activo no se dio de baja por siniestro');
  const n = Math.round(Number(monto) || 0);
  if (!(n > 0)) throw new Error('El monto de la recuperación debe ser mayor a cero');
  const valorContable = Number(a.monto) - Number(a.depreciacion_acumulada);
  if (n > valorContable) throw new Error(`La recuperación (${(n / 100).toFixed(2)}) no puede superar el valor contable (${(valorContable / 100).toFixed(2)})`);
  if (!cuentaCobro || !cuentaPerdida) throw new Error('Indique la cuenta de cobro y la cuenta de pérdida que se abonó en la baja');
  let polizaId = null;
  if (generarPoliza) {
    const p = await createPoliza(db, { companyId, userId, type: 'D', date: fecha, concept: `Recuperación de seguro: ${a.nombre}`,
      source: 'recuperacion_seguro', ip, lines: [
        { account_id: await cuentaId(db, companyId, cuentaCobro), debit: n, credit: 0, concept: `Cobro al seguro ${a.nombre}`, reference: fecha },
        { account_id: await cuentaId(db, companyId, cuentaPerdida), debit: 0, credit: n, concept: `Disminución de la pérdida por siniestro ${a.nombre}`, reference: fecha },
      ] });
    polizaId = p.polizaId;
  }
  const acumulada = Number(a.recuperacion_seguro) + n;
  await db.run('UPDATE activos_fijos SET recuperacion_seguro = ?, poliza_recuperacion_id = ?, updated_at = ? WHERE id = ? AND company_id = ?',
    [acumulada, polizaId, nowISO(), a.id, companyId]);
  return { activo_id: a.id, valor_contable: valorContable, recuperacion: n, recuperacion_acumulada: acumulada,
    perdida_neta: valorContable - acumulada, poliza_id: polizaId };
}
