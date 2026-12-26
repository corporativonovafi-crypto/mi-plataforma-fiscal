/**
 * Reportes contables derivados de las pólizas contabilizadas.
 *
 * Todo se calcula sobre `polizas.status = 'contabilizada'`: los borradores y
 * las pólizas sólo autorizadas no afectan cifras. Es la única fuente de verdad
 * para balanza, auxiliares y estados financieros, de modo que el balance y el
 * estado de posición financiera son la misma presentación con otro formato.
 */

import { monthRange } from '../core/util.js';

/**
 * Filtro del periodo 13 (ajustes de cierre): queda fuera SÓLO para las cuentas
 * de resultado. Si se colara, el estado de resultados del año saldría en cero
 * justo después de cerrar. Las cuentas de balance sí lo incluyen, porque el
 * asiento de cierre traspasa el resultado a 305.01/305.02 y el de apertura a
 * 304.01/304.02; excluirlo dejaba el balance descuadrado.
 *
 * Requiere que la consulta tenga la tabla `accounts` con alias `a` y `polizas`
 * con alias `p`.
 */
const filtroAjustes = (incluirAjustes) => (incluirAjustes
  ? ''
  : `AND (p.period_id IS NULL OR a.type NOT IN ('ingresos','costos','gastos','rif')
          OR (SELECT month FROM periods WHERE id = p.period_id) <> 13)`);

/** Saldos por cuenta en un rango, más el saldo inicial. */
export async function accountBalances(db, companyId, { from, to, incluirAjustes = false }) {
  const filtroCierre = filtroAjustes(incluirAjustes);
  const initialRows = await db.all(
    `SELECT l.account_id, SUM(l.debit) AS d, SUM(l.credit) AS c
       FROM poliza_lines l
       JOIN polizas p ON p.id = l.poliza_id
       JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = ? AND p.status = 'contabilizada' AND p.date < ? ${filtroCierre}
      GROUP BY l.account_id`,
    [companyId, from],
  );
  const periodRows = await db.all(
    `SELECT l.account_id, SUM(l.debit) AS d, SUM(l.credit) AS c
       FROM poliza_lines l
       JOIN polizas p ON p.id = l.poliza_id
       JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ? ${filtroCierre}
      GROUP BY l.account_id`,
    [companyId, from, to],
  );
  const accounts = await db.all('SELECT * FROM accounts WHERE company_id = ? ORDER BY code', [companyId]);
  const accMap = new Map(accounts.map((a) => [Number(a.id), a]));
  const initial = new Map(initialRows.map((r) => [Number(r.account_id), Number(r.d || 0) - Number(r.c || 0)]));
  const period = new Map(periodRows.map((r) => [Number(r.account_id), { d: Number(r.d || 0), c: Number(r.c || 0) }]));

  const out = [];
  for (const acc of accounts) {
    const ini = initial.get(Number(acc.id)) || 0;
    const per = period.get(Number(acc.id)) || { d: 0, c: 0 };
    if (!ini && !per.d && !per.c) continue;
    const finalSigned = ini + per.d - per.c;
    out.push({
      account_id: acc.id,
      code: acc.code,
      name: acc.name,
      type: acc.type,
      nature: acc.nature,
      sat_code: acc.sat_code,
      level: acc.level,
      is_postable: acc.is_postable,
      initial: ini,
      debit: per.d,
      credit: per.c,
      final: finalSigned,
      // Saldo en el sentido de su naturaleza (positivo = normal).
      balance: acc.nature === 'A' ? -finalSigned : finalSigned,
    });
  }
  const totals = out.reduce(
    (a, r) => ({ initial: a.initial + r.initial, debit: a.debit + r.debit, credit: a.credit + r.credit }),
    { initial: 0, debit: 0, credit: 0 },
  );
  return { rows: out, totals };
}

/**
 * Balanza de comprobación. Por omisión incluye los ajustes del periodo 13: es
 * el libro, y sin ellos la balanza no cuadra cuando ya se cerró el ejercicio.
 */
export async function balanza(db, companyId, { from, to, incluirAjustes = true }) {
  const data = await accountBalances(db, companyId, { from, to, incluirAjustes });
  const rows = data.rows.map((r) => ({
    ...r,
    saldo_deudor: r.final > 0 ? r.final : 0,
    saldo_acreedor: r.final < 0 ? -r.final : 0,
  }));
  const totals = rows.reduce(
    (a, r) => ({
      initial: a.initial + r.initial,
      debit: a.debit + r.debit,
      credit: a.credit + r.credit,
      saldo_deudor: a.saldo_deudor + r.saldo_deudor,
      saldo_acreedor: a.saldo_acreedor + r.saldo_acreedor,
    }),
    { initial: 0, debit: 0, credit: 0, saldo_deudor: 0, saldo_acreedor: 0 },
  );
  return {
    rows,
    totals,
    balanced: totals.debit === totals.credit,
    cuadre: { cargos: totals.debit, abonos: totals.credit, diferencia: totals.debit - totals.credit },
  };
}

/** Auxiliar de una cuenta con saldo acumulado y vínculos. */
export async function auxiliar(db, companyId, { accountId, from, to, costCenterId, includeChildren = false, incluirAjustes = false }) {
  const filtroCierre = filtroAjustes(incluirAjustes);
  const account = await db.get('SELECT * FROM accounts WHERE company_id = ? AND id = ?', [companyId, accountId]);
  if (!account) throw new Error('Cuenta no encontrada');
  let codes = [account.code];
  if (includeChildren) {
    const all = await db.all('SELECT id, code FROM accounts WHERE company_id = ?', [companyId]);
    codes = all.filter((a) => a.code.startsWith(account.code)).map((a) => a.code);
  }
  const filterCodes = codes.map(() => '?').join(',');
  const initialRow = await db.get(
    `SELECT SUM(l.debit) AS d, SUM(l.credit) AS c FROM poliza_lines l JOIN polizas p ON p.id = l.poliza_id
      WHERE l.company_id = ? AND p.status = 'contabilizada' AND p.date < ? AND l.account_code IN (${filterCodes})`,
    [companyId, from, ...codes],
  );
  let running = Number(initialRow?.d || 0) - Number(initialRow?.c || 0);
  const params = [companyId, from, to, ...codes];
  let costFilter = '';
  if (costCenterId) {
    costFilter = ' AND l.cost_center_id = ?';
    params.push(costCenterId);
  }
  const rows = await db.all(
    `SELECT l.*, p.type AS poliza_type, p.number, p.date, p.concept AS poliza_concept, p.status AS poliza_status
       FROM poliza_lines l
       JOIN polizas p ON p.id = l.poliza_id
       JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ? ${filtroCierre}
        AND l.account_code IN (${filterCodes})${costFilter}
      ORDER BY p.date, p.type, p.number, l.line_no`,
    params,
  );
  const out = rows.map((r) => {
    running += Number(r.debit || 0) - Number(r.credit || 0);
    return {
      poliza_id: r.poliza_id,
      poliza_type: r.poliza_type,
      number: r.number,
      date: r.date,
      concept: r.concept || r.poliza_concept,
      account_code: r.account_code,
      account_name: r.account_name,
      debit: Number(r.debit || 0),
      credit: Number(r.credit || 0),
      balance: running,
      reference: r.reference,
      beneficiary: r.beneficiary,
      rfc: r.rfc,
      cfdi_uuid: r.cfdi_uuid,
      cost_center_id: r.cost_center_id,
      bank_transaction_id: r.bank_transaction_id,
    };
  });
  return { account, initial: Number(initialRow?.d || 0) - Number(initialRow?.c || 0), rows: out, final: running };
}

/** Libro diario: pólizas contabilizadas con sus partidas. */
export async function libroDiario(db, companyId, { from, to, type }) {
  const params = [companyId, from, to];
  let extra = '';
  if (type) {
    extra = ' AND p.type = ?';
    params.push(type);
  }
  const polizas = await db.all(
    `SELECT p.* FROM polizas p WHERE p.company_id = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?${extra}
      ORDER BY p.date, p.type, p.number`,
    params,
  );
  const ids = polizas.map((p) => p.id);
  const lines = ids.length
    ? await db.all(`SELECT * FROM poliza_lines WHERE poliza_id IN (${ids.map(() => '?').join(',')}) ORDER BY poliza_id, line_no`, ids)
    : [];
  const byPoliza = new Map();
  for (const l of lines) {
    if (!byPoliza.has(l.poliza_id)) byPoliza.set(l.poliza_id, []);
    byPoliza.get(l.poliza_id).push(l);
  }
  return polizas.map((p) => ({ ...p, lines: byPoliza.get(p.id) || [] }));
}

/** Libro mayor: movimientos agrupados por cuenta. */
export async function libroMayor(db, companyId, { from, to }) {
  const data = await accountBalances(db, companyId, { from, to });
  const accounts = data.rows.filter((r) => r.debit || r.credit);
  const out = [];
  for (const a of accounts) {
    out.push({ account: a, movements: (await auxiliar(db, companyId, { accountId: a.account_id, from, to })).rows });
  }
  return out;
}

/* ------------------------- Estados financieros -------------------------- */

const byType = (rows, type) => rows.filter((r) => r.type === type);

/** Estado de resultados del periodo. */
export async function estadoResultados(db, companyId, { from, to, incluirAjustes = false }) {
  const { rows } = await accountBalances(db, companyId, { from, to, incluirAjustes });
  const ingresos = byType(rows, 'ingresos').map((r) => ({ ...r, amount: r.balance }));
  const costos = byType(rows, 'costos').map((r) => ({ ...r, amount: r.balance }));
  const gastos = byType(rows, 'gastos').map((r) => ({ ...r, amount: r.balance }));
  const rif = byType(rows, 'rif').map((r) => ({ ...r, amount: r.balance }));

  const sum = (list) => list.reduce((a, r) => a + Number(r.amount || 0), 0);
  const ingresosNetos = sum(ingresos);
  const costoTotal = sum(costos);
  const utilidadBruta = ingresosNetos - costoTotal;

  const admin = gastos.filter((g) => /ADMINISTR/.test(g.name.toUpperCase()));
  const venta = gastos.filter((g) => /VENTA|COMERCIAL|MERCADO/.test(g.name.toUpperCase()));
  const otrosGastos = gastos.filter((g) => !admin.includes(g) && !venta.includes(g));
  const gastosAdmin = sum(admin);
  const gastosVenta = sum(venta);
  const gastosOtros = sum(otrosGastos);
  const gastosOperacion = gastosAdmin + gastosVenta + gastosOtros;
  const resultadoOperacion = utilidadBruta - gastosOperacion;

  const rifNeto = sum(rif); // positivo = gasto financiero neto
  const antesImpuestos = resultadoOperacion - rifNeto;
  const impuestosAccounts = gastos.filter((g) => /ISR|IMPUESTO|PTU/.test(g.name.toUpperCase()));
  const impuestos = sum(impuestosAccounts);
  const utilidadNeta = antesImpuestos - impuestos;

  return {
    period: { from, to },
    sections: [
      { key: 'ingresos', label: 'Ingresos', accounts: ingresos, total: ingresosNetos },
      { key: 'costos', label: 'Costos', accounts: costos, total: costoTotal },
    ],
    subtotals: { ingresosNetos, costoTotal, utilidadBruta },
    gastos: {
      administracion: { accounts: admin, total: gastosAdmin },
      venta: { accounts: venta, total: gastosVenta },
      otros: { accounts: otrosGastos, total: gastosOtros },
      total: gastosOperacion,
    },
    rif: { accounts: rif, total: rifNeto },
    result: {
      resultadoOperacion,
      antesImpuestos,
      impuestos,
      utilidadNeta,
      tipo: utilidadNeta >= 0 ? 'Utilidad' : 'Pérdida',
    },
  };
}

/**
 * Corto o largo plazo según el Anexo 24: sube por la jerarquía del agrupador
 * hasta 100.01/200.01 (corto) o 100.02/200.02 (largo). Devuelve null cuando la
 * cuenta no tiene agrupador o el catálogo oficial no está cargado.
 */
export function categoriaDeAgrupador(satCode, padres) {
  let code = satCode;
  for (let i = 0; code && i < 12; i += 1) {
    if (code === '100.01' || code === '200.01') return 'corto';
    if (code === '100.02' || code === '200.02') return 'largo';
    code = padres.get(code) || null;
  }
  return null;
}

/** Balance general / estado de posición financiera (misma cifra, dos vistas). */
export async function balanceGeneral(db, companyId, { to, from, incluirAjustes = false }) {
  const start = from || `${String(to).slice(0, 4)}-01-01`;
  const { rows } = await accountBalances(db, companyId, { from: start, to, incluirAjustes });
  const activo = rows.filter((r) => r.type === 'activo');
  const pasivo = rows.filter((r) => r.type === 'pasivo');
  const capital = rows.filter((r) => r.type === 'capital');

  const sumBalance = (list) => list.reduce((a, r) => a + r.balance, 0);
  const totalActivo = sumBalance(activo);
  const totalPasivo = sumBalance(pasivo);
  const capitalContable = sumBalance(capital);

  // Resultado del ejercicio: ingresos - costos - gastos - RIF (con su signo natural).
  const er = await estadoResultados(db, companyId, { from: start, to });
  const resultadoEjercicio = er.result.utilidadNeta;
  const totalCapital = capitalContable + resultadoEjercicio;
  const ecuacion = totalPasivo + totalCapital;

  // Corto o largo plazo lo dice el Anexo 24, no la posición en el catálogo:
  // 100.01/200.01 son corto plazo; 100.02/200.02, largo plazo. Se sube por la
  // jerarquía del agrupador de cada cuenta.
  const padres = new Map(
    (await db.all('SELECT code, parent_code FROM sat_account_groups')).map((g) => [g.code, g.parent_code]),
  );
  const categoria = (satCode) => categoriaDeAgrupador(satCode, padres);
  const clasificar = (list) => {
    const corto = [];
    const largo = [];
    const sinAgrupador = [];
    for (const r of list) {
      const cat = categoria(r.sat_code);
      if (cat === 'corto') corto.push(r);
      else if (cat === 'largo') largo.push(r);
      else sinAgrupador.push(r);
    }
    // Sin agrupador no se adivina por el nombre: se deja a la vista en corto
    // plazo y el reporte lo advierte.
    return { corto: [...corto, ...sinAgrupador], largo, sinAgrupador };
  };
  const a = clasificar(activo);
  const p = clasificar(pasivo);

  return {
    period: { from: start, to },
    activo: {
      circulante: { accounts: a.corto, total: sumBalance(a.corto) },
      noCirculante: { accounts: a.largo, total: sumBalance(a.largo) },
      total: totalActivo,
    },
    pasivo: {
      cortoPlazo: { accounts: p.corto, total: sumBalance(p.corto) },
      largoPlazo: { accounts: p.largo, total: sumBalance(p.largo) },
      total: totalPasivo,
    },
    sinAgrupador: [...a.sinAgrupador, ...p.sinAgrupador].map((r) => ({ code: r.code, name: r.name })),
    capital: { accounts: capital, total: capitalContable, resultadoEjercicio, totalConResultado: totalCapital },
    ecuacion: {
      activo: totalActivo,
      pasivoMasCapital: ecuacion,
      diferencia: totalActivo - ecuacion,
      cumple: Math.abs(totalActivo - ecuacion) <= 1,
    },
  };
}

/** Análisis: comparativo mensual, vertical, horizontal e indicadores. */
export async function analisisFinanciero(db, companyId, { year, accountType = 'gastos' }) {
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const { from, to } = monthRange(year, m);
    const { rows } = await accountBalances(db, companyId, { from, to });
    const sel = rows.filter((r) => r.type === accountType);
    months.push({ month: m, from, to, total: sel.reduce((a, r) => a + r.balance, 0), accounts: sel });
  }
  const totalYear = months.reduce((a, m) => a + m.total, 0);
  const vertical = months.map((m) => ({ month: m.month, total: m.total, pct: totalYear ? Math.round((m.total / totalYear) * 1000) / 10 : 0 }));
  const horizontal = months.map((m, i) => {
    const prev = i > 0 ? months[i - 1].total : null;
    return {
      month: m.month,
      total: m.total,
      prev,
      variation: prev === null ? null : m.total - prev,
      variationPct: prev ? Math.round(((m.total - prev) / Math.abs(prev)) * 1000) / 10 : null,
    };
  });
  return { year, accountType, months, totalYear, vertical, horizontal };
}

/** Indicadores básicos a partir del balance y el estado de resultados. */
/**
 * Indicador con denominador seguro: cero o negativo no produce un valor
 * interpretable, así que se devuelve null y la interfaz muestra «—».
 */
export function indicadorSeguro(a, b) {
  return Number(b) > 0 ? Math.round((a / b) * 1000) / 1000 : null;
}

export async function indicadores(db, companyId, { to, from }) {
  const bg = await balanceGeneral(db, companyId, { to, from });
  const er = await estadoResultados(db, companyId, { from: bg.period.from, to });
  const activoCirc = bg.activo.circulante.total;
  const pasivoCirc = bg.pasivo.cortoPlazo.total;
  const div = indicadorSeguro;
  return {
    liquidez: div(activoCirc, pasivoCirc),
    endeudamiento: div(bg.pasivo.total, bg.activo.total),
    apalancamiento: div(bg.pasivo.total, bg.capital.totalConResultado),
    margenBruto: div(er.subtotals.utilidadBruta, er.subtotals.ingresosNetos),
    margenOperacion: div(er.result.resultadoOperacion, er.subtotals.ingresosNetos),
    margenNeto: div(er.result.utilidadNeta, er.subtotals.ingresosNetos),
    roa: div(er.result.utilidadNeta, bg.activo.total),
    roe: div(er.result.utilidadNeta, bg.capital.totalConResultado),
  };
}
