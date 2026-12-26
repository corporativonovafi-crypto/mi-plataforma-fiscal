/**
 * Contabilidad electrónica SAT — generación de XML y validación técnica.
 *
 * Los nombres de elementos y atributos provienen de los esquemas publicados
 * por el SAT para Contabilidad Electrónica 1.3:
 *   .../esquemas/ContabilidadE/1_3/CatalogoCuentas/CatalogoCuentas_1_3.xsd
 *   .../esquemas/ContabilidadE/1_3/BalanzaComprobacion/BalanzaComprobacion_1_3.xsd
 *   .../esquemas/ContabilidadE/1_3/PolizasPeriodo/PolizasPeriodo_1_3.xsd
 *
 * ALCANCE REAL Y HONESTO:
 *  - Catálogo, balanza y pólizas se generan con la estructura documentada y se
 *    validan estructuralmente (atributos obligatorios, formatos, cuadre).
 *  - La validación contra el XSD oficial requiere el archivo .xsd del SAT, que
 *    no se redistribuye aquí. Mientras no se cargue, el resultado se marca
 *    `xsdValidated: false` y la interfaz lo muestra antes de descargar.
 *  - Auxiliar de folios y auxiliares de cuentas se generan con la estructura
 *    publicada, pero se marcan `requiresXsdConfirmation: true`.
 *  - El archivo NO está sellado: el sello requiere el CSD del contribuyente y
 *    se aplica en el proceso de envío. Aquí se entrega sin sello, con los
 *    atributos de sello omitidos (son opcionales en el esquema).
 */

import path from 'node:path';
import fs from 'node:fs';
import { insert } from '../../db/index.js';
import { nowISO, xmlEscape } from '../../core/util.js';
import { saveFile } from '../../core/storage.js';
import { balanza as calcBalanza, accountBalances } from '../reportes.js';

const NS = {
  catalogo: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas',
  balanza: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion',
  polizas: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo',
  auxfolios: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios',
  auxctas: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarCuentas',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
};
const XSD = {
  catalogo: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas/CatalogoCuentas_1_3.xsd',
  balanza: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion/BalanzaComprobacion_1_3.xsd',
  polizas: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo/PolizasPeriodo_1_3.xsd',
  auxfolios: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios/AuxiliarFolios_1_3.xsd',
  auxctas: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarCuentas/AuxiliarCuentas_1_3.xsd',
};

const money2 = (cents) => (Number(cents || 0) / 100).toFixed(2);
const pad2 = (n) => String(n).padStart(2, '0');
const attr = (name, value) => (value === undefined || value === null || value === '' ? '' : ` ${name}="${xmlEscape(value)}"`);

/** Cabecera XML común. */
function header() {
  return '<?xml version="1.0" encoding="UTF-8"?>\n';
}

/* --------------------------- Catálogo de cuentas ------------------------- */

export async function buildCatalogoXml(db, company, { year, month }) {
  const accounts = await db.all('SELECT * FROM accounts WHERE company_id = ? AND is_active = 1 ORDER BY code', [company.id]);
  const errors = [];
  const warnings = [];
  const ctas = [];
  for (const a of accounts) {
    if (!a.sat_code) warnings.push(`La cuenta ${a.code} ${a.name} no tiene código agrupador; el SAT lo requiere.`);
    if (!/^\d+$/.test(String(a.code))) warnings.push(`La cuenta ${a.code} contiene caracteres no numéricos; verifique que sea válido para el SAT.`);
    if (!['D', 'A'].includes(a.nature)) errors.push(`La cuenta ${a.code} no tiene naturaleza D/A válida.`);
    const parent = a.parent_id ? await db.get('SELECT code FROM accounts WHERE id = ?', [a.parent_id]) : null;
    ctas.push(
      `      <catalogocuentas:Cta${attr('CodAgrup', a.sat_code || '')}${attr('NumCta', a.code)}${attr('Desc', a.name)}${attr('SubCtaDe', parent?.code)}${attr('Nivel', a.level)}${attr('Natur', a.nature)}/>`,
    );
  }
  if (!ctas.length) errors.push('El catálogo no tiene cuentas activas.');

  const xml =
    header() +
    `<catalogocuentas:Catalogo xmlns:catalogocuentas="${NS.catalogo}" xmlns:xsi="${NS.xsi}" xsi:schemaLocation="${NS.catalogo} ${XSD.catalogo}"` +
    attr('Version', '1.3') +
    attr('RFC', company.rfc) +
    attr('Mes', pad2(month)) +
    attr('Anio', year) +
    attr('TotalCtas', ctas.length) +
    '>\n' +
    '  <catalogocuentas:Ctas>\n' +
    ctas.join('\n') +
    '\n  </catalogocuentas:Ctas>\n</catalogocuentas:Catalogo>\n';

  return {
    kind: 'catalogo',
    xml,
    filename: `CatalogoCuentas_${company.rfc}_${year}${pad2(month)}.xml`,
    validation: { ok: errors.length === 0, errors, warnings, xsdValidated: false, requiresXsdConfirmation: false, accounts: ctas.length },
  };
}

/* --------------------------- Balanza de comprobación -------------------- */

export async function buildBalanzaXml(db, company, { year, month, tipoEnvio = 'N' }) {
  const from = `${year}-${pad2(month)}-01`;
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const to = `${year}-${pad2(month)}-${last}`;
  const data = await calcBalanza(db, company.id, { from, to });
  const errors = [];
  const warnings = [];
  if (!data.balanced) errors.push(`La balanza no cuadra: cargos ${money2(data.totals.debit)} vs abonos ${money2(data.totals.credit)}.`);

  const accounts = await db.all('SELECT code, sat_code FROM accounts WHERE company_id = ?', [company.id]);
  const withCode = new Set(accounts.filter((a) => a.sat_code).map((a) => a.code));
  const missing = data.rows.filter((r) => !withCode.has(r.code));
  if (missing.length) warnings.push(`${missing.length} cuenta(s) con movimientos no tienen código agrupador.`);

  const ctas = data.rows.map((r) => {
    const ini = Number(r.initial) / 100;
    const fin = Number(r.final) / 100;
    return `      <BCE:Cta${attr('NumCta', r.code)}${attr('SaldoIni', ini.toFixed(2))}${attr('Debe', (Number(r.debit) / 100).toFixed(2))}${attr('Haber', (Number(r.credit) / 100).toFixed(2))}${attr('SaldoFin', fin.toFixed(2))}/>`;
  });

  const xml =
    header() +
    `<BCE:Balanza xmlns:BCE="${NS.balanza}" xmlns:xsi="${NS.xsi}" xsi:schemaLocation="${NS.balanza} ${XSD.balanza}"` +
    attr('Version', '1.3') +
    attr('RFC', company.rfc) +
    attr('Mes', pad2(month)) +
    attr('Anio', year) +
    attr('TipoEnvio', tipoEnvio) +
    '>\n' +
    '  <BCE:Ctas>\n' +
    ctas.join('\n') +
    '\n  </BCE:Ctas>\n</BCE:Balanza>\n';

  return {
    kind: 'balanza',
    xml,
    filename: `Balanza_${company.rfc}_${year}${pad2(month)}.xml`,
    validation: {
      ok: errors.length === 0,
      errors,
      warnings,
      xsdValidated: false,
      requiresXsdConfirmation: false,
      totals: data.totals,
      accounts: ctas.length,
    },
  };
}

/* -------------------------------- Pólizas ------------------------------- */

export async function buildPolizasXml(db, company, { year, month, tipoSolicitud = 'AF', numOrden = '' }) {
  const from = `${year}-${pad2(month)}-01`;
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const to = `${year}-${pad2(month)}-${last}`;
  const polizas = await db.all(
    `SELECT * FROM polizas WHERE company_id = ? AND status = 'contabilizada' AND date BETWEEN ? AND ? ORDER BY date, type, number`,
    [company.id, from, to],
  );
  const errors = [];
  const warnings = [];
  if (!polizas.length) warnings.push('No hay pólizas contabilizadas en el periodo.');

  const blocks = [];
  for (const p of polizas) {
    const lines = await db.all('SELECT * FROM poliza_lines WHERE poliza_id = ? ORDER BY line_no', [p.id]);
    const debit = lines.reduce((a, l) => a + Number(l.debit || 0), 0);
    const credit = lines.reduce((a, l) => a + Number(l.credit || 0), 0);
    if (debit !== credit) errors.push(`La póliza ${p.type}-${p.number} no cuadra (${money2(debit)} vs ${money2(credit)}).`);
    if (lines.length < 2) errors.push(`La póliza ${p.type}-${p.number} tiene menos de dos transacciones.`);
    const tx = lines.map((l) => {
      const concept = (l.concept || p.concept || '').slice(0, 300);
      return `        <PLZ:Transaccion${attr('Cuenta', l.account_code)}${attr('DesCta', l.account_name)}${attr('Concepto', concept)}${attr('Debe', money2(l.debit))}${attr('Haber', money2(l.credit))}/>`;
    });
    blocks.push(
      `    <PLZ:Poliza${attr('NumUnIdenPol', `${p.type}-${p.number}`)}${attr('Fecha', p.date)}${attr('Concepto', p.concept)}>\n${tx.join('\n')}\n    </PLZ:Poliza>`,
    );
  }

  const xml =
    header() +
    `<PLZ:Polizas xmlns:PLZ="${NS.polizas}" xmlns:xsi="${NS.xsi}" xsi:schemaLocation="${NS.polizas} ${XSD.polizas}"` +
    attr('Version', '1.3') +
    attr('RFC', company.rfc) +
    attr('Mes', pad2(month)) +
    attr('Anio', year) +
    attr('TipoSolicitud', tipoSolicitud) +
    attr('NumOrden', tipoSolicitud === 'AF' || tipoSolicitud === 'FC' ? numOrden : '') +
    '>\n' +
    blocks.join('\n') +
    '\n</PLZ:Polizas>\n';

  return {
    kind: 'polizas',
    xml,
    filename: `Polizas_${company.rfc}_${year}${pad2(month)}.xml`,
    validation: {
      ok: errors.length === 0,
      errors,
      warnings,
      xsdValidated: false,
      requiresXsdConfirmation: false,
      polizas: blocks.length,
    },
  };
}

/* --------------------------- Auxiliar de folios ------------------------- */

export async function buildAuxFoliosXml(db, company, { year, month }) {
  const from = `${year}-${pad2(month)}-01`;
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const to = `${year}-${pad2(month)}-${last}`;
  const rows = await db.all(
    `SELECT c.uuid, c.fecha, c.rfc_emisor, c.nombre_emisor, c.rfc_receptor, c.nombre_receptor, c.total, c.is_issued, c.type, c.estado_sat
       FROM cfdi c WHERE c.company_id = ? AND substr(c.fecha,1,10) BETWEEN ? AND ? AND c.type IN ('I','E')
      ORDER BY c.fecha, c.uuid`,
    [company.id, from, to],
  );
  const warnings = [];
  if (!rows.length) warnings.push('No hay CFDI de ingreso o egreso en el periodo.');

  const det = rows.map((r, i) => {
    const rfc = Number(r.is_issued) === 1 ? r.rfc_receptor : r.rfc_emisor;
    const nombre = Number(r.is_issued) === 1 ? r.nombre_receptor : r.nombre_emisor;
    return `      <AUD:AuxFol${attr('Id', i + 1)}${attr('Fecha', String(r.fecha).slice(0, 10))}${attr('RFC', rfc)}${attr('Nombre', nombre)}${attr('NumFolio', r.uuid)}${attr('MontoTotal', money2(r.total))}${attr('TipoContribuyente', Number(r.is_issued) === 1 ? 'C' : 'P')}/>`;
  });

  const xml =
    header() +
    `<AUD:BCE_AuxiliarFolios xmlns:AUD="${NS.auxfolios}" xmlns:xsi="${NS.xsi}" xsi:schemaLocation="${NS.auxfolios} ${XSD.auxfolios}"` +
    attr('Version', '1.3') +
    attr('RFC', company.rfc) +
    attr('Mes', pad2(month)) +
    attr('Anio', year) +
    '>\n  <AUD:DetAuxFol>\n' +
    det.join('\n') +
    '\n  </AUD:DetAuxFol>\n</AUD:BCE_AuxiliarFolios>\n';

  return {
    kind: 'auxfolios',
    xml,
    filename: `AuxiliarFolios_${company.rfc}_${year}${pad2(month)}.xml`,
    validation: {
      ok: true,
      errors: [],
      warnings: [...warnings, 'La estructura del auxiliar de folios debe confirmarse contra el XSD oficial antes de enviarse.'],
      xsdValidated: false,
      requiresXsdConfirmation: true,
      records: det.length,
    },
  };
}

/* -------------------------- Auxiliar de cuentas ------------------------- */

export async function buildAuxCtasXml(db, company, { year, month }) {
  const from = `${year}-${pad2(month)}-01`;
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const to = `${year}-${pad2(month)}-${last}`;
  const { rows } = await accountBalances(db, company.id, { from, to });
  const warnings = [];
  const ctas = [];
  for (const r of rows) {
    if (!r.debit && !r.credit && !r.initial) continue;
    const lines = await db.all(
      `SELECT l.debit, l.credit, p.date, p.concept, p.type, p.number FROM poliza_lines l
         JOIN polizas p ON p.id = l.poliza_id
        WHERE l.company_id = ? AND l.account_code = ? AND p.status = 'contabilizada' AND p.date BETWEEN ? AND ?
        ORDER BY p.date, p.type, p.number`,
      [company.id, r.code, from, to],
    );
    const det = lines
      .map((l) => `          <AUX:Cta${attr('Fecha', l.date)}${attr('Concepto', l.concept)}${attr('Debe', money2(l.debit))}${attr('Haber', money2(l.credit))}/>`)
      .join('\n');
    ctas.push(
      `      <AUX:Cta${attr('NumCta', r.code)}${attr('SaldoIni', money2(r.initial))}${attr('Debe', money2(r.debit))}${attr('Haber', money2(r.credit))}${attr('SaldoFin', money2(r.final))}>\n        <AUX:DetCta>\n${det}\n        </AUX:DetCta>\n      </AUX:Cta>`,
    );
  }
  const xml =
    header() +
    `<AUX:BCE_AuxiliarCtas xmlns:AUX="${NS.auxctas}" xmlns:xsi="${NS.xsi}" xsi:schemaLocation="${NS.auxctas} ${XSD.auxctas}"` +
    attr('Version', '1.3') +
    attr('RFC', company.rfc) +
    attr('Mes', pad2(month)) +
    attr('Anio', year) +
    '>\n  <AUX:Ctas>\n' +
    ctas.join('\n') +
    '\n  </AUX:Ctas>\n</AUX:BCE_AuxiliarCtas>\n';

  return {
    kind: 'auxcuenta',
    xml,
    filename: `AuxiliarCtas_${company.rfc}_${year}${pad2(month)}.xml`,
    validation: {
      ok: true,
      errors: [],
      warnings: ['La estructura del auxiliar de cuentas debe confirmarse contra el XSD oficial antes de enviarse.'],
      xsdValidated: false,
      requiresXsdConfirmation: true,
      accounts: ctas.length,
    },
  };
}

/** Genera, guarda y registra el archivo. */
export async function generate(db, company, { kind, year, month, userId, tipoEnvio, tipoSolicitud, numOrden }) {
  const builders = {
    catalogo: buildCatalogoXml,
    balanza: buildBalanzaXml,
    polizas: buildPolizasXml,
    auxfolios: buildAuxFoliosXml,
    auxcuenta: buildAuxCtasXml,
  };
  const builder = builders[kind];
  if (!builder) throw new Error(`Tipo de archivo no soportado: ${kind}`);
  const out = await builder(db, company, { year, month, tipoEnvio, tipoSolicitud, numOrden });
  const buffer = Buffer.from(out.xml, 'utf8');

  // Validador técnico mínimo independiente del esquema: XML bien formado y
  // ausencia de caracteres de control.
  const technical = [];
  if (!/^<\?xml/.test(out.xml)) technical.push('Falta la declaración XML.');
  if ((out.xml.match(/</g) || []).length !== (out.xml.match(/>/g) || []).length) technical.push('Etiquetas desbalanceadas.');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(out.xml)) technical.push('El XML contiene caracteres de control inválidos.');
  if (technical.length) {
    out.validation.ok = false;
    out.validation.errors.push(...technical);
  }

  const fileId = await saveFile(db, {
    companyId: company.id,
    kind: 'reporte',
    name: out.filename,
    mime: 'application/xml',
    data: buffer,
    userId,
  });

  const existing = await db.get('SELECT id FROM electronic_accounting WHERE company_id = ? AND year = ? AND month = ? AND kind = ?', [
    company.id,
    year,
    month,
    kind,
  ]);
  const record = {
    company_id: company.id,
    year: Number(year),
    month: Number(month),
    kind,
    status: out.validation.ok ? 'generado' : 'con_errores',
    file_id: fileId,
    validation: JSON.stringify(out.validation),
    generated_by: userId || null,
    created_at: nowISO(),
  };
  if (existing) await db.run('UPDATE electronic_accounting SET status=?, file_id=?, validation=?, generated_by=?, created_at=? WHERE id=?', [
    record.status,
    record.file_id,
    record.validation,
    record.generated_by,
    record.created_at,
    existing.id,
  ]);
  else await insert(db, 'electronic_accounting', record);

  return { ...out, fileId };
}

/** Validador de catálogo: detecta cuentas sin agrupador o jerarquías rotas. */
export async function validateCatalogo(db, companyId) {
  const accounts = await db.all('SELECT * FROM accounts WHERE company_id = ? AND is_active = 1', [companyId]);
  const errors = [];
  const warnings = [];
  const codes = new Set(accounts.map((a) => a.code));
  for (const a of accounts) {
    if (!a.sat_code) errors.push(`Cuenta ${a.code}: sin código agrupador`);
    if (a.parent_id) {
      const parent = accounts.find((p) => Number(p.id) === Number(a.parent_id));
      if (!parent) errors.push(`Cuenta ${a.code}: la cuenta superior no está activa`);
      else if (Number(parent.level) >= Number(a.level)) errors.push(`Cuenta ${a.code}: el nivel no es mayor al de su superior`);
    }
    if (a.is_postable && !codes.has(a.code)) warnings.push(`Cuenta ${a.code}: inconsistente`);
  }
  return { ok: errors.length === 0, errors, warnings, total: accounts.length };
}

export default { generate, buildCatalogoXml, buildBalanzaXml, buildPolizasXml, buildAuxFoliosXml, buildAuxCtasXml, validateCatalogo };
