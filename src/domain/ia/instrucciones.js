/**
 * Bloque 6 · IA contable por instrucciones (sin proveedor externo: intérprete
 * determinista con "tool calling" simulado).
 *
 * El contador escribe una instrucción en español («pagamos renta de marzo por
 * 25,000 con transferencia»). El intérprete extrae importe, fecha, tercero y
 * tipo; busca la cuenta de gasto en el catálogo por palabras clave; si falta el
 * importe o la cuenta es dudosa, pregunta en vez de inventar. La propuesta se
 * guarda como póliza en BORRADOR: nada se contabiliza solo.
 *
 * Requiere consentimiento de la empresa y suma al contador de consumo.
 */

import { insert } from '../../db/index.js';
import { nowISO } from '../../core/util.js';
import { createPoliza } from '../polizas.js';

/** Palabras clave → expresión para buscar la cuenta del catálogo. */
export const CLAVES = [
  ['renta', /renta|arrendamiento/i, /arrend|renta/i],
  ['energia', /luz|energ[ií]a|cfe|electricidad/i, /energ|electric/i],
  ['telefono', /tel[eé]fono|internet|celular|telmex|telcel/i, /tel[eé]f|comunicac/i],
  ['sueldos', /sueldo|n[oó]mina|salario/i, /sueld|salario/i],
  ['honorarios', /honorario|asesor[ií]a|contabilidad|consultor/i, /honorario|profesional|asesor/i],
  ['software', /software|suscripci[oó]n|programa|licencia/i, /software|programa|licencia/i],
  ['combustible', /gasolina|combustible|di[eé]sel/i, /combustible|gasolina/i],
  ['publicidad', /publicidad|marketing|anuncio|volanteo/i, /publicidad|mercado/i],
  ['papeleria', /papeler[ií]a|impresi[oó]n|copia|t[oó]ner|toner/i, /papel/i],
  ['mantenimiento', /mantenimiento|reparaci[oó]n/i, /mantenim|reparac/i],
  ['fletes', /flete|transport|mensajer[ií]a/i, /flete|transport/i],
  ['alimentos', /alimento|comida|cafeter[ií]a|restaurante/i, /alimento|consumo/i],
  ['venta', /venta|factur|ingreso|cobro|servicio prestado/i, /ingreso|venta/i],
  ['gastos', /gastos?\b/i, /gasto/i],
];

export async function consentimiento(db, companyId) {
  return db.get('SELECT * FROM ai_consent WHERE company_id = ? ORDER BY id DESC LIMIT 1', [companyId]);
}

export async function otorgarConsentimiento(db, { companyId, userId, payload = 'Se leen los CFDI, pólizas y catálogo de la empresa para proponer pólizas en borrador. Nada se envía a terceros.' }) {
  const id = await insert(db, 'ai_consent', { company_id: companyId, user_id: userId, accepted_at: nowISO(), payload, created_at: nowISO() });
  return { id, aceptado: true };
}

export async function revocarConsentimiento(db, companyId) {
  await db.run('DELETE FROM ai_consent WHERE company_id = ?', [companyId]);
  return { aceptado: false };
}

/** Contador de consumo: una llamada por instrucción, por usuario y mes. */
export async function registrarUso(db, { companyId, userId, tokens = 0 }) {
  const periodo = nowISO().slice(0, 7);
  const row = await db.get('SELECT * FROM ai_usage WHERE company_id = ? AND user_id = ? AND period = ?', [companyId, userId, periodo]);
  if (row) {
    await db.run('UPDATE ai_usage SET calls = calls + 1, tokens = tokens + ?, updated_at = ? WHERE id = ?', [tokens, nowISO(), row.id]);
    return { calls: Number(row.calls) + 1 };
  }
  await insert(db, 'ai_usage', { company_id: companyId, user_id: userId, period: periodo, tokens, calls: 1, created_at: nowISO(), updated_at: nowISO() });
  return { calls: 1 };
}

export async function consumoPlataforma(db) {
  const rows = await db.all(
    `SELECT u.company_id, c.legal_name, c.rfc, SUM(u.calls) AS llamadas, SUM(u.tokens) AS tokens, COUNT(DISTINCT u.user_id) AS usuarios
       FROM ai_usage u JOIN companies c ON c.id = u.company_id GROUP BY u.company_id, c.legal_name, c.rfc ORDER BY llamadas DESC`);
  return rows.map((r) => ({ ...r, llamadas: Number(r.llamadas), tokens: Number(r.tokens), usuarios: Number(r.usuarios) }));
}

/** Extrae importe, fecha, RFC y tipo de la instrucción. */
export function interpretarTexto(texto) {
  const t = String(texto || '').trim();
  const monto = /(?:\$|\bpor\b|\bde\b)\s*([\d]{1,3}(?:[,\s]\d{3})*(?:\.\d{1,2})?|[\d]+(?:\.\d{1,2})?)/i.exec(t);
  const crudo = monto ? Number(monto[1].replace(/[,\s]/g, '')) : null;
  const fecha = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(t);
  const rfc = /\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b/.exec(t.toUpperCase());
  // «pagué gastos de venta» es un gasto: el verbo de pago manda sobre la palabra venta.
  const paga = /\bpag(?:u[eé]|amos|[oó])\b|\bcompr[eé]\b|\btransferencia\b/i.test(t);
  const esIngreso = /venta|factur|ingreso|cobr|dep[oó]sito/i.test(t) && !paga;
  const esPago = /pag|transferencia|spei|cheque|liquid/i.test(t);
  return {
    texto: t,
    monto: crudo ? Math.round(crudo * 100) : null,
    fecha: fecha ? `${fecha[3]}-${fecha[2].padStart(2, '0')}-${fecha[1].padStart(2, '0')}` : nowISO().slice(0, 10),
    rfc: rfc ? rfc[1] : null,
    tipo: esIngreso ? 'ingreso' : esPago ? 'gasto' : 'gasto',
    clave: (CLAVES.find(([, re]) => re.test(t)) || [null])[0],
  };
}

async function cuentaPorClave(db, companyId, clave, tipo) {
  // 1. Lo que el contador ya corrigió manda: regla aprendida para ese concepto.
  if (clave) {
    const regla = await db.get('SELECT cuenta_code FROM ai_reglas WHERE company_id = ? AND palabra = ?', [companyId, clave]);
    if (regla) {
      const cuenta = await db.get('SELECT id, code, name FROM accounts WHERE company_id = ? AND code = ? AND is_postable = 1', [companyId, regla.cuenta_code]);
      if (cuenta) return { hits: [cuenta], cuentas: [cuenta], aprendida: true };
    }
  }
  const fila = CLAVES.find(([k]) => k === clave);
  if (!fila) return null;
  const [, , busca] = fila;
  const cuentas = await db.all('SELECT id, code, name FROM accounts WHERE company_id = ? AND is_postable = 1 AND is_active = 1' +
    " AND type = ?", [companyId, tipo === 'ingreso' ? 'ingresos' : 'gastos']);
  const hits = cuentas.filter((c) => busca.test(c.name) || busca.test(c.code));
  return { hits, cuentas };
}

/** Propone una póliza en borrador a partir de la instrucción. */
export async function proponer(db, { companyId, userId, texto, ip = null }) {
  const cons = await consentimiento(db, companyId);
  if (!cons) {
    const e = new Error('La empresa no ha aceptado el consentimiento de la IA contable'); e.status = 422; throw e;
  }
  const d = interpretarTexto(texto);
  if (!d.texto) throw new Error('Escriba la instrucción');
  if (!d.monto) {
    const id = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
      resultado: JSON.stringify(d), poliza_id: null, estado: 'pregunta', pregunta: '¿De qué importe es la operación?', created_at: nowISO() });
    await registrarUso(db, { companyId, userId });
    return { id, estado: 'pregunta', pregunta: '¿De qué importe es la operación?', datos: d };
  }
  const tipoCuenta = d.tipo === 'ingreso' ? 'ingreso' : 'gasto';
  const r = await cuentaPorClave(db, companyId, d.clave, tipoCuenta);
  if (!r || !r.hits.length) {
    // Sin cuenta con ese nombre en el catálogo: se propone la cuenta genérica
    // del tipo y se avisa, en lugar de inventar una cuenta que no existe.
    const generica = await db.get("SELECT id, code, name FROM accounts WHERE company_id = ? AND is_postable = 1 AND is_active = 1 AND type = ? ORDER BY code LIMIT 1",
      [companyId, tipoCuenta === 'ingreso' ? 'ingresos' : 'gastos']);
    if (generica) {
      const bancoG = await db.get("SELECT id, code, name FROM accounts WHERE company_id = ? AND is_postable = 1 AND is_active = 1 AND type = 'activo' ORDER BY (CASE WHEN lower(name) LIKE '%banco%' THEN 0 ELSE 1 END), code LIMIT 1", [companyId]);
      const lineasG = d.tipo === 'ingreso'
        ? [{ account_id: bancoG.id, debit: d.monto, credit: 0, concept: d.texto }, { account_id: generica.id, debit: 0, credit: d.monto, concept: d.texto }]
        : [{ account_id: generica.id, debit: d.monto, credit: 0, concept: d.texto }, { account_id: bancoG.id, debit: 0, credit: d.monto, concept: d.texto }];
      const pg = await createPoliza(db, { companyId, userId, type: d.tipo === 'ingreso' ? 'I' : 'E', date: d.fecha, concept: d.texto, source: 'ia_instruccion', ip, lines: lineasG });
      const idg = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
        resultado: JSON.stringify({ ...d, cuenta: generica.code, cuenta_nombre: generica.name, banco: bancoG.code, generica: true }),
        poliza_id: pg.polizaId, estado: 'propuesta', pregunta: null, created_at: nowISO() });
      await registrarUso(db, { companyId, userId });
      return { id: idg, estado: 'propuesta', poliza_id: pg.polizaId, cuenta: `${generica.code} ${generica.name}`, contrapartida: `${bancoG.code} ${bancoG.name}`,
        monto: d.monto, fecha: d.fecha, generica: true,
        explicacion: `No hay una cuenta con el nombre de ese concepto: se usó la genérica ${generica.code} ${generica.name} contra ${bancoG.code} ${bancoG.name}. Corrija la cuenta antes de autorizar.` };
    }
    const id = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
      resultado: JSON.stringify(d), poliza_id: null, estado: 'pregunta',
      pregunta: `No encontré una cuenta de ${tipoCuenta} para «${d.clave || 'ese concepto'}». ¿A qué cuenta lo registro?`, created_at: nowISO() });
    await registrarUso(db, { companyId, userId });
    return { id, estado: 'pregunta', pregunta: `No encontré una cuenta de ${tipoCuenta} para ese concepto. ¿A qué cuenta lo registro?`, datos: d };
  }
  if (r.hits.length > 1) {
    const opciones = r.hits.map((h) => `${h.code} ${h.name}`).join('; ');
    const id = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
      resultado: JSON.stringify(d), poliza_id: null, estado: 'pregunta', pregunta: `¿Cuál cuenta uso? ${opciones}`, created_at: nowISO() });
    await registrarUso(db, { companyId, userId });
    return { id, estado: 'pregunta', pregunta: `¿Cuál cuenta uso? ${opciones}`, datos: d };
  }
  const cuenta = r.hits[0];
  // Contrapartida: banco para ingresos y para gastos pagados; por pagar si dice "por pagar".
  const banco = await db.get("SELECT id, code, name FROM accounts WHERE company_id = ? AND is_postable = 1 AND is_active = 1 AND type = 'activo' ORDER BY (CASE WHEN lower(name) LIKE '%banco%' THEN 0 ELSE 1 END), code LIMIT 1", [companyId]);
  if (!banco) throw new Error('El catálogo no tiene una cuenta de bancos para la contrapartida');
  const lines = d.tipo === 'ingreso'
    ? [{ account_id: banco.id, debit: d.monto, credit: 0, concept: d.texto }, { account_id: cuenta.id, debit: 0, credit: d.monto, concept: d.texto }]
    : [{ account_id: cuenta.id, debit: d.monto, credit: 0, concept: d.texto }, { account_id: banco.id, debit: 0, credit: d.monto, concept: d.texto }];
  let poliza = null;
  try {
    poliza = await createPoliza(db, { companyId, userId, type: d.tipo === 'ingreso' ? 'I' : 'E', date: d.fecha, concept: d.texto,
      source: 'ia_instruccion', ip, lines });
  } catch (e) {
    // Periodo cerrado o fecha inválida: se guarda la propuesta y se explica.
    const id = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
      resultado: JSON.stringify({ ...d, cuenta: cuenta.code }), poliza_id: null, estado: 'pregunta', pregunta: e.message, created_at: nowISO() });
    await registrarUso(db, { companyId, userId });
    return { id, estado: 'pregunta', pregunta: e.message, datos: d };
  }
  const id = await insert(db, 'ai_instrucciones', { company_id: companyId, user_id: userId, texto: d.texto, intencion: d.tipo,
    resultado: JSON.stringify({ ...d, cuenta: cuenta.code, cuenta_nombre: cuenta.name, banco: banco.code }), poliza_id: poliza.polizaId,
    estado: 'propuesta', pregunta: null, created_at: nowISO() });
  await registrarUso(db, { companyId, userId });
  return { id, estado: 'propuesta', poliza_id: poliza.polizaId, cuenta: `${cuenta.code} ${cuenta.name}`, contrapartida: `${banco.code} ${banco.name}`,
    monto: d.monto, fecha: d.fecha, explicacion: `Cargo a ${cuenta.code} ${cuenta.name} y abono a ${banco.code} ${banco.name}. La póliza queda en borrador.` };
}

export async function listar(db, companyId, limit = 30) {
  const rows = await db.all('SELECT * FROM ai_instrucciones WHERE company_id = ? ORDER BY id DESC LIMIT ?', [companyId, limit]);
  return rows.map((r) => ({ ...r, resultado: (() => { try { return JSON.parse(r.resultado || '{}'); } catch { return {}; } })() }));
}

export async function aceptar(db, { companyId, id }) {
  const row = await db.get('SELECT * FROM ai_instrucciones WHERE company_id = ? AND id = ?', [companyId, Number(id)]);
  if (!row) throw new Error('Instrucción no encontrada');
  await db.run("UPDATE ai_instrucciones SET estado = 'aceptada' WHERE id = ? AND company_id = ?", [row.id, companyId]);
  return { id: row.id, estado: 'aceptada', poliza_id: row.poliza_id };
}

export async function descartar(db, { companyId, id }) {
  const row = await db.get('SELECT * FROM ai_instrucciones WHERE company_id = ? AND id = ?', [companyId, Number(id)]);
  if (!row) throw new Error('Instrucción no encontrada');
  if (row.poliza_id) {
    const pol = await db.get('SELECT status FROM polizas WHERE id = ? AND company_id = ?', [row.poliza_id, companyId]);
    if (pol && pol.status === 'borrador') {
      // La instrucción apunta a la póliza: se suelta la referencia antes de borrarla.
      await db.run('UPDATE ai_instrucciones SET poliza_id = NULL WHERE id = ? AND company_id = ?', [row.id, companyId]);
      await db.run('DELETE FROM poliza_lines WHERE poliza_id = ? AND company_id = ?', [row.poliza_id, companyId]);
      await db.run('DELETE FROM polizas WHERE id = ? AND company_id = ?', [row.poliza_id, companyId]);
    }
  }
  await db.run("UPDATE ai_instrucciones SET estado = 'descartada' WHERE id = ? AND company_id = ?", [row.id, companyId]);
  return { id: row.id, estado: 'descartada' };
}

/**
 * El contador contesta la pregunta de la IA con una cuenta: se guarda la regla
 * (concepto → cuenta) y se vuelve a proponer con el mismo texto.
 */
export async function responder(db, { companyId, userId, id, cuenta, ip = null }) {
  const ins = await db.get('SELECT * FROM ai_instrucciones WHERE company_id = ? AND id = ?', [companyId, Number(id)]);
  if (!ins) throw new Error('Instrucción no encontrada');
  const codigo = String(cuenta || '').trim();
  if (!codigo) throw new Error('Escriba la cuenta con la que se contabiliza');
  const acc = await db.get('SELECT id, code, name FROM accounts WHERE company_id = ? AND code = ? AND is_postable = 1', [companyId, codigo]);
  if (!acc) throw new Error(`La cuenta ${codigo} no existe en el catálogo o no es de movimiento`);
  let datos = {};
  try { datos = JSON.parse(ins.resultado || '{}'); } catch { datos = {}; }
  if (datos.clave) {
    // Una regla por concepto: la última corrección es la que vale.
    await db.run('DELETE FROM ai_reglas WHERE company_id = ? AND palabra = ?', [companyId, datos.clave]);
    await insert(db, 'ai_reglas', { company_id: companyId, palabra: datos.clave, cuenta_code: acc.code, created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  } else {
    throw new Error('La instrucción no tiene un concepto identificable para aprenderlo; corrija la póliza a mano');
  }
  await db.run("UPDATE ai_instrucciones SET estado = 'descartada' WHERE id = ? AND company_id = ?", [ins.id, companyId]);
  const nueva = await proponer(db, { companyId, userId, texto: ins.texto, ip });
  return { ...nueva, regla: { concepto: datos.clave, cuenta: acc.code, nombre: acc.name } };
}

export async function reglas(db, companyId) {
  return db.all('SELECT palabra, cuenta_code, created_at FROM ai_reglas WHERE company_id = ? ORDER BY palabra', [companyId]);
}
