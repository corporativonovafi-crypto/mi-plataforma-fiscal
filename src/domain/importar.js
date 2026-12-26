/**
 * Importación de pólizas históricas de CONTPAQi y de Excel.
 *
 * - Lector inverso del TXT (P, M1, AM/AD) en Windows-1252.
 * - Sólo existen cuatro tipos: 1 Ingresos, 2 Egresos, 3 Diario, 4 Orden.
 *   Si el archivo trae otro, la importación se DETIENE antes de guardar y
 *   devuelve los tipos encontrados para que el usuario los asigne. Nunca se
 *   asigna en silencio.
 * - Un renglón con error no detiene el resto: se reporta línea, campo y valor.
 * - No se inventan cuentas: si la cuenta no existe, la póliza no se importa.
 */

import { insert } from '../db/index.js';
import { nowISO, toISODate } from '../core/util.js';
import { audit } from '../core/storage.js';

/** Tipo numérico de CONTPAQi -> tipo del sistema. */
export const MAPA_ESTANDAR = { 1: 'I', 2: 'E', 3: 'D', 4: 'O' };
const LETRAS = ['I', 'E', 'D', 'O'];

const slice = (raw, pos, len) => raw.slice(pos, pos + len);

function fechaISO(yyyymmdd) {
  const s = String(yyyymmdd || '').trim();
  if (!/^\d{8}$/.test(s)) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(4, 6));
  const d = Number(s.slice(6, 8));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const importe = (texto) => {
  const s = String(texto || '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
};

/**
 * Cuenta los TipoPol presentes en el archivo. Se usa antes de importar para
 * decidir si hace falta pedir el mapeo al usuario.
 */
export function analizarTipos(buffer) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('latin1') : String(buffer);
  const encontrados = new Map();
  for (const raw of text.split(/\r\n|\n/)) {
    if (raw[0] === 'P' && (raw.length < 2 || raw[1] === ' ')) {
      const t = raw.slice(12, 16).trim();
      encontrados.set(t, (encontrados.get(t) || 0) + 1);
    }
  }
  const desconocidos = [...encontrados.keys()].filter((t) => !MAPA_ESTANDAR[t]);
  return {
    tipos: [...encontrados.entries()].map(([tipo, polizas]) => ({ tipo, polizas })),
    desconocidos,
    requiereMapeo: desconocidos.length > 0,
  };
}

/**
 * Lee un TXT de CONTPAQi.
 * `mapaTipos` permite traducir tipos fuera de 1-4 (p. ej. {6:'D'}).
 */
export function parseContpaqiTxt(buffer, { mapaTipos = {} } = {}) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('latin1') : String(buffer);
  const mapa = { ...MAPA_ESTANDAR, ...mapaTipos };
  const polizas = [];
  const errores = [];
  const avisos = [];
  const stats = { lineas: 0, P: 0, M1: 0, AM: 0, AD: 0, ignoradas: 0, partidasCero: 0 };
  let actual = null;

  const err = (linea, campo, valor, mensaje) =>
    errores.push({ linea, campo, valor: String(valor ?? '').slice(0, 60), mensaje });
  const warn = (linea, campo, valor, mensaje) =>
    avisos.push({ linea, campo, valor: String(valor ?? '').slice(0, 60), mensaje });

  text.split(/\r\n|\n/).forEach((raw, idx) => {
    const linea = idx + 1;
    if (!raw.trim()) return;
    stats.lineas += 1;

    if (raw[0] === 'P' && (raw.length < 2 || raw[1] === ' ')) {
      stats.P += 1;
      const fecha = fechaISO(slice(raw, 3, 8));
      const tipoNum = slice(raw, 12, 4).trim();
      const folio = Number(slice(raw, 17, 9).trim());
      const concepto = slice(raw, 40, 100).trimEnd();
      const tipo = mapa[tipoNum];

      if (!fecha) err(linea, 'fecha', slice(raw, 3, 8), 'Fecha inválida (se espera AAAAMMDD)');
      if (!tipo) err(linea, 'tipoPoliza', tipoNum, `Tipo de póliza ${tipoNum || '(vacío)'} no permitido; asigne 1, 2, 3 o 4`);
      if (!Number.isInteger(folio) || folio <= 0) err(linea, 'folio', slice(raw, 17, 9), 'Folio inválido');
      if (!concepto) err(linea, 'concepto', concepto, 'Concepto vacío');

      actual = { linea, type: tipo || null, tipoNumero: tipoNum, number: folio, date: fecha, concept: concepto, lines: [], uuids: [] };
      polizas.push(actual);
      return;
    }

    if (raw.startsWith('M1')) {
      stats.M1 += 1;
      if (!actual) {
        err(linea, 'registro', 'M1', 'Partida sin póliza: falta el registro P anterior');
        stats.ignoradas += 1;
        return;
      }
      const cuenta = slice(raw, 3, 30).trim();
      const tipoMovto = slice(raw, 65, 1);
      const valor = importe(slice(raw, 67, 20));

      if (!cuenta) err(linea, 'cuenta', cuenta, 'Cuenta vacía');
      else if (!/^\d+$/.test(cuenta)) err(linea, 'cuenta', cuenta, 'La cuenta debe ser numérica');
      if (tipoMovto !== '0' && tipoMovto !== '1') err(linea, 'tipoMovto', tipoMovto, 'Debe ser 0 (cargo) o 1 (abono)');
      if (valor === null) err(linea, 'importe', slice(raw, 67, 20), 'Importe con formato inválido');
      else if (valor === 0) {
        stats.partidasCero += 1;
        warn(linea, 'importe', slice(raw, 67, 20), 'Partida con importe cero');
      }

      actual.lines.push({
        linea,
        account_code: cuenta,
        debit: tipoMovto === '0' ? valor || 0 : 0,
        credit: tipoMovto === '1' ? valor || 0 : 0,
        reference: slice(raw, 34, 30).trim() || null,
        concept: slice(raw, 120, 100).trimEnd() || null,
      });
      return;
    }

    if (raw.startsWith('AM') || raw.startsWith('AD')) {
      const tipo = raw.slice(0, 2);
      stats[tipo] += 1;
      const uuid = slice(raw, 3, 36).trim().toUpperCase();
      if (!actual) {
        err(linea, 'registro', tipo, 'Asociación sin póliza');
        stats.ignoradas += 1;
        return;
      }
      if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(uuid)) {
        err(linea, 'uuid', uuid, 'UUID con formato inválido');
        return;
      }
      actual.uuids.push(uuid);
      return;
    }

    stats.ignoradas += 1;
    err(linea, 'tipoRegistro', raw.slice(0, 2), 'Registro no reconocido; se ignora');
  });

  for (const p of polizas) {
    if (!p.lines.length) {
      err(p.linea, 'partidas', 0, `La póliza ${p.tipoNumero || '?'}-${p.number} no tiene partidas`);
      continue;
    }
    if (p.lines.length < 2) err(p.linea, 'partidas', p.lines.length, `La póliza ${p.tipoNumero}-${p.number} tiene una sola partida`);
    p.total_debit = p.lines.reduce((a, l) => a + l.debit, 0);
    p.total_credit = p.lines.reduce((a, l) => a + l.credit, 0);
    if (p.total_debit !== p.total_credit) {
      err(p.linea, 'cuadre', `${(p.total_debit / 100).toFixed(2)} vs ${(p.total_credit / 100).toFixed(2)}`, `La póliza ${p.tipoNumero}-${p.number} no cuadra`);
    }
  }

  return { polizas, errores, avisos, stats };
}

/**
 * Importa las pólizas. Se detiene sin escribir si hay tipos fuera de 1-4 que el
 * usuario no haya mapeado.
 */
export async function importContpaqi(
  db,
  { companyId, userId, buffer, post = false, ip, maxErrores = 500, mapaTipos = null, crearPeriodos = true },
) {
  const analisis = analizarTipos(buffer);
  const mapaEfectivo = mapaTipos || {};
  const sinMapear = analisis.desconocidos.filter((t) => !mapaEfectivo[t]);
  if (sinMapear.length) {
    return {
      detenido: true,
      motivo: 'tipos_sin_mapear',
      tipos: analisis.tipos,
      desconocidos: analisis.desconocidos,
      mensaje: `El archivo trae tipos de póliza que no existen en el sistema (${sinMapear.join(', ')}). Asigne cada uno a Ingresos, Egresos, Diario u Orden antes de importar.`,
      importadas: 0,
      partidas: 0,
      cfdiLigados: 0,
      omitidas: 0,
      errores: [],
      avisos: [],
    };
  }

  const parsed = parseContpaqiTxt(buffer, { mapaTipos });
  const errores = [...parsed.errores];
  const avisos = [...parsed.avisos];
  const accounts = await db.all('SELECT id, code, name, type FROM accounts WHERE company_id = ?', [companyId]);
  const byCode = new Map(accounts.map((a) => [a.code, a]));

  let importadas = 0;
  let partidas = 0;
  let cfdiLigados = 0;
  let omitidas = 0;

  for (const p of parsed.polizas) {
    const faltantes = p.lines.map((l) => l.account_code).filter((c) => !byCode.has(c));
    if (faltantes.length) {
      omitidas += 1;
      for (const c of [...new Set(faltantes)]) {
        errores.push({
          linea: p.linea,
          campo: 'cuenta',
          valor: c,
          mensaje: `La cuenta ${c} no existe en el catálogo; la póliza ${p.tipoNumero}-${p.number} no se importa`,
        });
      }
      continue;
    }
    if (!p.date || !p.type || !p.number) {
      omitidas += 1;
      continue;
    }
    // Póliza de orden: sólo cuentas de orden, y viceversa.
    const impropias = p.lines
      .map((l) => byCode.get(l.account_code))
      .filter((a) => (p.type === 'O' ? a.type !== 'orden' : a.type === 'orden'));
    if (impropias.length) {
      omitidas += 1;
      errores.push({
        linea: p.linea,
        campo: 'cuenta',
        valor: impropias[0].code,
        mensaje: `La póliza ${p.tipoNumero}-${p.number} mezcla cuentas de orden con cuentas de balance o resultados`,
      });
      continue;
    }
    const existente = await db.get('SELECT id FROM polizas WHERE company_id = ? AND type = ? AND number = ? AND date = ?', [
      companyId,
      p.type,
      p.number,
      p.date,
    ]);
    if (existente) {
      omitidas += 1;
      continue;
    }
    let period = await db.get('SELECT id FROM periods WHERE company_id = ? AND year = ? AND month = ?', [
      companyId,
      Number(p.date.slice(0, 4)),
      Number(p.date.slice(5, 7)),
    ]);
    if (!period && crearPeriodos) {
      const id = await insert(db, 'periods', {
        company_id: companyId,
        year: Number(p.date.slice(0, 4)),
        month: Number(p.date.slice(5, 7)),
        status: 'abierto',
        opened_at: nowISO(),
        created_at: nowISO(),
        updated_at: nowISO(),
      });
      period = { id };
    }
    if (!period) {
      omitidas += 1;
      errores.push({ linea: p.linea, campo: 'fecha', valor: p.date, mensaje: 'No existe el periodo contable de esa fecha' });
      continue;
    }

    await db.tx(async (tx) => {
      const id = await insert(tx, 'polizas', {
        company_id: companyId,
        period_id: period.id,
        type: p.type,
        number: p.number,
        date: p.date,
        concept: p.concept || `Póliza importada ${p.type}-${p.number}`,
        status: post ? 'contabilizada' : 'borrador',
        total_debit: p.total_debit,
        total_credit: p.total_credit,
        source: 'importada',
        origin_ref: `contpaqi:${p.linea}`,
        version: 1,
        created_by: userId || null,
        posted_at: post ? nowISO() : null,
        created_at: nowISO(),
        updated_at: nowISO(),
      });

      let n = 0;
      for (const l of p.lines) {
        n += 1;
        const acc = byCode.get(l.account_code);
        await insert(tx, 'poliza_lines', {
          company_id: companyId,
          poliza_id: id,
          line_no: n,
          account_id: acc.id,
          account_code: acc.code,
          account_name: acc.name,
          debit: l.debit,
          credit: l.credit,
          reference: l.reference,
          concept: l.concept,
          created_at: nowISO(),
        });
        partidas += 1;
      }

      for (const uuid of [...new Set(p.uuids)]) {
        const cfdi = await tx.get('SELECT id, total FROM cfdi WHERE company_id = ? AND uuid = ?', [companyId, uuid]);
        if (!cfdi) continue;
        await insert(tx, 'poliza_cfdi', {
          company_id: companyId,
          poliza_id: id,
          cfdi_id: cfdi.id,
          amount: Number(cfdi.total),
          relation: 'importado',
          created_at: nowISO(),
        });
        await tx.run('UPDATE cfdi SET estado_contable = ? WHERE id = ?', ['contabilizada', cfdi.id]);
        cfdiLigados += 1;
      }
    });
    importadas += 1;
  }

  await audit(db, {
    companyId,
    userId,
    entity: 'poliza',
    entityId: null,
    action: 'importar_historico',
    after: { importadas, partidas, cfdiLigados, omitidas, errores: errores.length },
    ip,
  });

  return {
    detenido: false,
    importadas,
    partidas,
    cfdiLigados,
    omitidas,
    errores: errores.slice(0, maxErrores),
    totalErrores: errores.length,
    avisos: avisos.slice(0, maxErrores),
    totalAvisos: avisos.length,
    stats: parsed.stats,
  };
}

/** Pólizas desde filas de Excel con mapeo configurable. */
export function parsePolizasRows(rows, mapping) {
  const errores = [];
  const polizas = new Map();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.some((c) => String(c ?? '').trim())) continue;
    const get = (k) => (mapping[k] === undefined ? '' : String(r[mapping[k]] ?? '').trim());
    const tipoRaw = get('tipo').toUpperCase();
    const tipo = LETRAS.includes(tipoRaw) ? tipoRaw : MAPA_ESTANDAR[tipoRaw] || null;
    const numero = Number(get('numero'));
    const fecha = toISODate(get('fecha'));
    if (!tipo) errores.push({ linea: i + 1, campo: 'tipo', valor: get('tipo'), mensaje: 'Tipo inválido (I, E, D u O)' });
    if (!Number.isInteger(numero) || numero <= 0) errores.push({ linea: i + 1, campo: 'numero', valor: get('numero'), mensaje: 'Número inválido' });
    if (!fecha) errores.push({ linea: i + 1, campo: 'fecha', valor: get('fecha'), mensaje: 'Fecha inválida' });
    const debito = importe(get('cargo')) || 0;
    const credito = importe(get('abono')) || 0;
    if (!debito && !credito) errores.push({ linea: i + 1, campo: 'importe', valor: `${get('cargo')}|${get('abono')}`, mensaje: 'Sin cargo ni abono' });
    if (!tipo || !fecha || !numero) continue;

    const key = `${tipo}-${numero}-${fecha}`;
    if (!polizas.has(key)) polizas.set(key, { type: tipo, number: numero, date: fecha, concept: get('concepto'), lines: [], uuids: [] });
    const p = polizas.get(key);
    p.lines.push({
      account_code: get('cuenta'),
      debit: debito,
      credit: credito,
      reference: get('referencia') || null,
      concept: get('concepto') || null,
    });
    if (get('uuid')) p.uuids.push(get('uuid').toUpperCase());
  }
  for (const p of polizas.values()) {
    p.total_debit = p.lines.reduce((a, l) => a + l.debit, 0);
    p.total_credit = p.lines.reduce((a, l) => a + l.credit, 0);
    if (p.total_debit !== p.total_credit) {
      errores.push({ linea: 0, campo: 'cuadre', valor: `${p.total_debit / 100} vs ${p.total_credit / 100}`, mensaje: `La póliza ${p.type}-${p.number} no cuadra` });
    }
  }
  return { polizas: [...polizas.values()], errores };
}
