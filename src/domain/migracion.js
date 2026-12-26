/**
 * Migración desde CONTPAQi.
 *
 * Pasos: catálogo de cuentas, saldos iniciales (póliza de apertura), pólizas
 * históricas y comprobación cuenta por cuenta. Nada se escribe a medias: la
 * balanza que no cuadra se rechaza mostrando la diferencia.
 */

import { insert } from '../db/index.js';
import { parseDelimited } from './bancos.js';
import { importAccounts } from './catalogo.js';
import { createPoliza } from './polizas.js';
import { balanza } from './reportes.js';
import { nowISO } from '../core/util.js';

/** Lee la primera hoja/CSV y devuelve filas con encabezados normalizados. */
export function filasDeArchivo(buffer, nombre = '') {
  if (/\.xlsx$/i.test(nombre)) {
    // Import dinámico: el lector de XLSX es pesado y sólo se usa aquí.
    return import('../export/xlsx.js').then(({ readXlsx }) => readXlsx(buffer).sheets[0]?.rows || []);
  }
  const texto = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const sep = texto.includes('\t') ? '\t' : texto.includes(';') ? ';' : ',';
  return Promise.resolve(parseDelimited(texto, sep));
}

const num = (v) => {
  const s = String(v ?? '').trim().replace(/\s/g, '');
  if (!s) return 0;
  // Formato mexicano: 1,234.56  |  1.234,56
  const limpio = s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')
    ? s.replace(/\./g, '').replace(',', '.')
    : s.replace(/,/g, '');
  const n = Number(limpio.replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Importa el catálogo exportado de CONTPAQi (Excel o TXT). */
export async function importarCatalogo(db, { companyId, userId, buffer, nombre }) {
  const filas = await filasDeArchivo(buffer, nombre);
  if (!filas.length) {
    const err = new Error('El archivo no tiene filas.');
    err.status = 422;
    throw err;
  }
  const csv = filas.map((r) => r.join(',')).join('\n');
  const r = await importAccounts(db, { companyId, userId, rows: csv });
  return { ...r, filas: filas.length - 1 };
}

/**
 * Genera la póliza de apertura con la balanza de cierre de CONTPAQi.
 * Filas: código, nombre, saldo (deudor positivo; acreedor negativo) o
 * columnas cargo/abono. Si la suma no es cero, no se escribe nada.
 */
export async function importarBalanza(db, { companyId, userId, buffer, nombre, fecha, concepto }) {
  const filas = await filasDeArchivo(buffer, nombre);
  if (!filas.length) {
    const err = new Error('El archivo no tiene filas.');
    err.status = 422;
    throw err;
  }
  const header = filas[0].map((h) => String(h).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim());
  const idx = (names, fallback) => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i !== -1) return i;
    }
    return fallback;
  };
  const cCodigo = idx(['codigo', 'cuenta', 'no. cuenta', 'num cta'], 0);
  const cNombre = idx(['nombre', 'descripcion', 'cuenta nombre'], 1);
  const cSaldo = idx(['saldo', 'saldo final', 'saldo al cierre'], -1);
  const cDeudor = idx(['deudor', 'cargos', 'debe'], -1);
  const cAcreedor = idx(['acreedor', 'abonos', 'haber'], -1);

  const movimientos = [];
  for (const fila of filas.slice(1)) {
    const codigo = String(fila[cCodigo] ?? '').trim();
    if (!codigo) continue;
    const saldo = cSaldo !== -1 ? num(fila[cSaldo]) : num(fila[cDeudor]) - num(fila[cAcreedor]);
    if (Math.abs(saldo) < 0.005) continue;
    movimientos.push({ codigo, nombre: String(fila[cNombre] ?? codigo), saldo: Math.round(saldo * 100) });
  }

  const total = movimientos.reduce((a, m) => a + m.saldo, 0);
  if (total !== 0) {
    const err = new Error(`La balanza no cuadra: la diferencia es ${(total / 100).toFixed(2)}. No se generó la póliza.`);
    err.status = 422;
    err.diferencia = total / 100;
    throw err;
  }

  const faltantes = [];
  const lineas = [];
  for (const m of movimientos) {
    const cuenta = await db.get('SELECT id, code, is_postable FROM accounts WHERE company_id = ? AND code = ?', [companyId, m.codigo]);
    if (!cuenta) { faltantes.push(m.codigo); continue; }
    if (!cuenta.is_postable) { faltantes.push(`${m.codigo} (agrupadora)`); continue; }
    lineas.push({ account_id: cuenta.id, debit: m.saldo > 0 ? m.saldo : 0, credit: m.saldo < 0 ? -m.saldo : 0 });
  }
  if (faltantes.length) {
    const err = new Error(`Faltan ${faltantes.length} cuenta(s) en el catálogo: ${faltantes.slice(0, 8).join(', ')}. Importe primero el catálogo.`);
    err.status = 422;
    err.faltantes = faltantes;
    throw err;
  }
  if (!lineas.length) {
    const err = new Error('La balanza no trae saldos distintos de cero.');
    err.status = 422;
    throw err;
  }

  const poliza = await createPoliza(db, {
    companyId,
    userId,
    type: 'D',
    date: fecha || new Date().toISOString().slice(0, 10),
    concept: concepto || 'PÓLIZA DE APERTURA — MIGRACIÓN DESDE CONTPAQI',
    lines: lineas,
  });

  return {
    cuentas: lineas.length,
    polizaId: poliza.polizaId ?? poliza.id,
    total: lineas.reduce((a, l) => a + l.debit, 0) / 100,
  };
}

/** Compara la balanza del archivo contra la de la plataforma, cuenta por cuenta. */
export async function compararBalanza(db, { companyId, buffer, nombre, to }) {
  const filas = await filasDeArchivo(buffer, nombre);
  const header = filas[0].map((h) => String(h).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim());
  const idx = (names, fallback) => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i !== -1) return i;
    }
    return fallback;
  };
  const cCodigo = idx(['codigo', 'cuenta'], 0);
  const cSaldo = idx(['saldo', 'saldo final'], -1);
  const cDeudor = idx(['deudor', 'cargos'], -1);
  const cAcreedor = idx(['acreedor', 'abonos'], -1);

  const esperado = new Map();
  for (const fila of filas.slice(1)) {
    const codigo = String(fila[cCodigo] ?? '').trim();
    if (!codigo) continue;
    const saldo = cSaldo !== -1 ? num(fila[cSaldo]) : num(fila[cDeudor]) - num(fila[cAcreedor]);
    esperado.set(codigo, Math.round(saldo * 100));
  }

  const actual = new Map();
  for (const r of (await balanza(db, companyId, { from: '1900-01-01', to: to || '2100-12-31' })).rows) {
    actual.set(r.code, Math.round(Number(r.final ?? r.saldo ?? 0)));
  }

  const codigos = new Set([...esperado.keys(), ...actual.keys()]);
  const diferencias = [];
  for (const code of [...codigos].sort()) {
    const a = esperado.get(code) || 0;
    const b = actual.get(code) || 0;
    if (a !== b) diferencias.push({ code, contpaqi: a / 100, plataforma: b / 100, diferencia: (b - a) / 100 });
  }
  return { cuentas: codigos.size, diferencias, cuadra: diferencias.length === 0 };
}
