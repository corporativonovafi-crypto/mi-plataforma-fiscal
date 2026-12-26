/**
 * DIOT — Declaración Informativa de Operaciones con Terceros.
 *
 * Layout implementado: 54 campos por renglón, separados por pipe, vigente para
 * ejercicios 2025 en adelante (Instructivo SAT "Archivo de carga masiva DIOT",
 * enero 2025, secciones 3.1 a 3.5): 7 campos de identificación del tercero,
 * 10 de valor de actos, 10 de IVA acreditable, 20 de IVA no acreditable y 7 de
 * datos adicionales (el último es el manifiesto, siempre "01").
 *
 * Reglas aplicadas:
 *  - Montos en PESOS ENTEROS, sin decimales ni separadores.
 *  - No se incluyen CFDI cancelados, de nómina, de traslado ni complementos.
 *  - PPD: se reporta en el mes del pago (complemento), no en el de emisión.
 *  - Se distingue lo facturado de lo pagado; nunca se toma el total facturado
 *    como monto pagado.
 */

import { insert } from '../../db/index.js';
import { nowISO } from '../../core/util.js';
import { saveFile } from '../../core/storage.js';
import { isValidRfc } from '../../core/util.js';

/** Definición de los 54 campos, en orden. Sirve también de documentación. */
export const DIOT_FIELDS = [
  'tipo_tercero',
  'tipo_operacion',
  'rfc',
  'num_id_fiscal',
  'nombre_extranjero',
  'pais',
  'lugar_jurisdiccion',
  'valor_fn',
  'devoluciones_fn',
  'valor_fs',
  'devoluciones_fs',
  'valor_16',
  'devoluciones_16',
  'valor_import_aduana_16',
  'devoluciones_import_aduana_16',
  'valor_import_intangibles_16',
  'devoluciones_import_intangibles_16',
  'iva_acred_exclusivo_fn',
  'iva_acred_proporcion_fn',
  'iva_acred_exclusivo_fs',
  'iva_acred_proporcion_fs',
  'iva_acred_exclusivo_16',
  'iva_acred_proporcion_16',
  'iva_acred_exclusivo_aduana',
  'iva_acred_proporcion_aduana',
  'iva_acred_exclusivo_intangibles',
  'iva_acred_proporcion_intangibles',
  'iva_noacred_proporcion_fn',
  'iva_noacred_no_cumple_fn',
  'iva_noacred_exentas_fn',
  'iva_noacred_no_objeto_fn',
  'iva_noacred_proporcion_fs',
  'iva_noacred_no_cumple_fs',
  'iva_noacred_exentas_fs',
  'iva_noacred_no_objeto_fs',
  'iva_noacred_proporcion_16',
  'iva_noacred_no_cumple_16',
  'iva_noacred_exentas_16',
  'iva_noacred_no_objeto_16',
  'iva_noacred_proporcion_aduana',
  'iva_noacred_no_cumple_aduana',
  'iva_noacred_exentas_aduana',
  'iva_noacred_no_objeto_aduana',
  'iva_noacred_proporcion_intangibles',
  'iva_noacred_no_cumple_intangibles',
  'iva_noacred_exentas_intangibles',
  'iva_noacred_no_objeto_intangibles',
  'iva_retenido',
  'import_exentos',
  'exentos',
  'tasa_0',
  'no_objeto_nacional',
  'no_objeto_sin_establecimiento',
  'manifiesto',
];

export const DIOT_TIPO_OPERACION = {
  '04': [
    ['02', 'Enajenación de bienes'],
    ['03', 'Prestación de servicios profesionales'],
    ['06', 'Uso o goce temporal de bienes'],
    ['08', 'Importación por transferencia virtual'],
    ['85', 'Otros'],
  ],
  '05': [
    ['02', 'Enajenación de bienes'],
    ['03', 'Prestación de servicios profesionales'],
    ['07', 'Importación de bienes o servicios'],
  ],
  '15': [['87', 'Operaciones globales']],
};

const pesos = (cents) => Math.round(Number(cents || 0) / 100);

/**
 * Construye el desglose por tercero a partir de los CFDI recibidos.
 * @param {'pagado'|'facturado'} mode
 */
export async function buildDiot(db, companyId, { year, month, mode = 'pagado' }) {
  const y = Number(year);
  const m = Number(month);
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${y}-${String(m).padStart(2, '0')}-${last}`;

  const cfdis = await db.all(
    `SELECT * FROM cfdi WHERE company_id = ? AND is_issued = 0 AND type IN ('I','E') AND estado_sat = 'vigente'
        AND substr(fecha,1,10) BETWEEN ? AND ? ORDER BY fecha, uuid`,
    [companyId, from, to],
  );
  const warnings = [];
  const records = new Map();

  for (const c of cfdis) {
    let reportable = Number(c.total);
    let paidInPeriod = 0;
    if (c.metodo_pago === 'PPD') {
      const pays = await db.all('SELECT * FROM cfdi_payments WHERE company_id = ? AND related_uuid = ?', [companyId, c.uuid]);
      paidInPeriod = pays.filter((p) => String(p.fecha_pago).slice(0, 7) === `${y}-${String(m).padStart(2, '0')}`).reduce((a, p) => a + Number(p.monto), 0);
      if (mode === 'pagado') {
        if (!pays.length) {
          warnings.push(`El CFDI ${c.uuid} es PPD y no tiene complemento de pago: no se incluye en el reporte por pagos.`);
          continue;
        }
        reportable = paidInPeriod;
        if (!reportable) continue;
      }
    } else {
      paidInPeriod = Number(c.total);
    }

    const key = c.rfc_emisor;
    if (!records.has(key)) {
      records.set(key, {
        ...Object.fromEntries(DIOT_FIELDS.map((f) => [f, 0])),
        tipo_tercero: '04',
        tipo_operacion: '85',
        rfc: c.rfc_emisor,
        num_id_fiscal: '',
        nombre_extranjero: '',
        pais: '',
        lugar_jurisdiccion: '',
        manifiesto: '01',
        name: c.nombre_emisor,
        cfdi_count: 0,
        invoiced_amount: 0,
        paid_amount: 0,
        warnings: [],
      });
    }
    const rec = records.get(key);

    const tp = await db.get('SELECT * FROM third_parties WHERE company_id = ? AND rfc = ? ORDER BY id LIMIT 1', [companyId, c.rfc_emisor]);
    if (tp?.is_foreign || /^XEXX/.test(c.rfc_emisor)) {
      rec.tipo_tercero = '05';
      rec.tipo_operacion = '85';
      rec.num_id_fiscal = tp?.foreign_tax_id || '';
      rec.nombre_extranjero = tp?.name || c.nombre_emisor;
      rec.pais = tp?.country || 'ZZZ';
      rec.lugar_jurisdiccion = 'No especificado';
    }

    // Desglose por tasa con los impuestos del CFDI.
    const taxes = await db.all(`SELECT * FROM cfdi_taxes WHERE cfdi_id = ? AND scope = 'traslado' AND tax = '002'`, [c.id]);
    const factor = Number(reportable) / Math.max(Number(c.total) || 1, 1); // proporción si es pago parcial
    const apply = (cents) => Math.round(cents * factor);

    if (taxes.length) {
      for (const t of taxes) {
        if (String(t.factor) === 'Exento') {
          rec.exentos += apply(Number(t.base));
        } else if (Number(t.rate_e4) === 1600) {
          rec.valor_16 += apply(Number(t.base));
          rec.iva_acred_exclusivo_16 += apply(Number(t.amount));
        } else if (Number(t.rate_e4) === 800) {
          // La tasa 8% corresponde a la región fronteriza norte (campos 8 y 18).
          rec.valor_fn += apply(Number(t.base));
          rec.iva_acred_exclusivo_fn += apply(Number(t.amount));
        } else if (Number(t.rate_e4) === 0) {
          rec.tasa_0 += apply(Number(t.base));
        }
      }
    } else {
      // Sin impuestos: exento o no objeto según ObjetoImp de los conceptos.
      const items = await db.all('SELECT * FROM cfdi_items WHERE cfdi_id = ?', [c.id]);
      const noObjeto = items.filter((i) => String(i.objeto_imp) === '01').reduce((a, i) => a + Number(i.importe), 0);
      const resto = Number(c.subtotal) - Number(c.descuento || 0) - noObjeto;
      rec.no_objeto_nacional += apply(noObjeto);
      if (resto > 0) rec.exentos += apply(resto);
    }
    rec.iva_retenido += apply(Number(c.iva_retenido) || 0);
    if (Number(c.descuento) && rec.valor_16 > 0) {
      // El descuento se informa como devolución del mismo bloque de tasa.
      rec.devoluciones_16 += Math.min(apply(Number(c.descuento)), rec.valor_16);
    }
    rec.cfdi_count += 1;
    rec.invoiced_amount += Number(c.total);
    rec.paid_amount += paidInPeriod;
    if (c.metodo_pago === 'PPD' && mode === 'facturado') {
      rec.warnings.push('Incluye CFDI PPD por su total facturado; el SAT espera el pago del periodo.');
    }
  }

  const rows = [...records.values()].sort((a, b) => String(a.rfc).localeCompare(String(b.rfc)));
  const errors = [];
  for (const r of rows) {
    if (r.tipo_tercero !== '05' && !isValidRfc(r.rfc)) errors.push(`RFC con formato inválido: ${r.rfc}`);
    if (!r.tipo_operacion) errors.push(`Falta tipo de operación para ${r.rfc}`);
    if (!r.manifiesto) errors.push(`Falta manifiesto para ${r.rfc}`);
  }
  if (rows.length > 40000) errors.push('El archivo excede 40,000 registros; divida el periodo.');

  return { rows, warnings, errors, period: { year: y, month: m }, mode };
}

/**
 * Convierte los registros al TXT de 54 campos.
 * Los importes viven en centavos en todo el sistema; el SAT pide PESOS ENTEROS,
 * así que aquí se divide entre 100 y se redondea. Es el único punto de conversión.
 */
export function renderDiotTxt(rows) {
  return rows
    .map((r) =>
      DIOT_FIELDS.map((f) => {
        const v = r[f];
        if (v === '' || v === null || v === undefined) return '';
        if (typeof v === 'number') return String(Math.round(v / 100));
        return String(v).replace(/[|\r\n]/g, ' ');
      }).join('|'),
    )
    .join('\r\n');
}

/** Genera, guarda y registra la declaración. */
export async function generateDiot(db, company, { year, month, mode = 'pagado', userId }) {
  const built = await buildDiot(db, company.id, { year, month, mode });
  const txt = renderDiotTxt(built.rows);
  const buffer = Buffer.from(txt, 'utf8');
  const validation = {
    ok: built.errors.length === 0,
    errors: built.errors,
    warnings: built.warnings,
    fields: 54,
    records: built.rows.length,
    layout: 'DIOT 2025+ (54 campos, pipe)',
  };
  const fileId = await saveFile(db, {
    companyId: company.id,
    kind: 'reporte',
    name: `DIOT_${company.rfc}_${year}${String(month).padStart(2, '0')}.txt`,
    mime: 'text/plain',
    data: buffer,
    userId,
  });

  const totals = built.rows.reduce(
    (a, r) => ({
      base16: a.base16 + r.valor_16,
      iva16: a.iva16 + r.iva_acred_exclusivo_16,
      ivaRetenido: a.ivaRetenido + r.iva_retenido,
      exentos: a.exentos + r.exentos,
      tasa0: a.tasa0 + r.tasa_0,
      noObjeto: a.noObjeto + r.no_objeto_nacional,
    }),
    { base16: 0, iva16: 0, ivaRetenido: 0, exentos: 0, tasa0: 0, noObjeto: 0 },
  );

  let decl = await db.get('SELECT * FROM diot_declarations WHERE company_id = ? AND year = ? AND month = ?', [company.id, Number(year), Number(month)]);
  if (decl) {
    await db.run('UPDATE diot_declarations SET status=?, totals=?, file_id=?, validation=?, generated_by=?, updated_at=? WHERE id=?', [
      validation.ok ? 'generada' : 'con_errores',
      JSON.stringify(totals),
      fileId,
      JSON.stringify(validation),
      userId || null,
      nowISO(),
      decl.id,
    ]);
    await db.run('DELETE FROM diot_records WHERE declaration_id = ?', [decl.id]);
  } else {
    decl = {
      id: await insert(db, 'diot_declarations', {
        company_id: company.id,
        year: Number(year),
        month: Number(month),
        status: validation.ok ? 'generada' : 'con_errores',
        totals: JSON.stringify(totals),
        file_id: fileId,
        validation: JSON.stringify(validation),
        generated_by: userId || null,
        created_at: nowISO(),
        updated_at: nowISO(),
      }),
    };
  }
  for (const r of built.rows) {
    await insert(db, 'diot_records', {
      company_id: company.id,
      declaration_id: decl.id,
      tipo_tercero: r.tipo_tercero,
      tipo_operacion: r.tipo_operacion,
      rfc: r.rfc,
      foreign_id: r.num_id_fiscal || null,
      name: r.name || null,
      base_16: r.valor_16,
      iva_16: r.iva_acred_exclusivo_16,
      base_8: r.valor_fn,
      iva_8: r.iva_acred_exclusivo_fn,
      base_0: r.tasa_0,
      exento: r.exentos,
      no_objeto: r.no_objeto_nacional,
      ret_iva: r.iva_retenido,
      ret_isr: 0,
      invoiced_amount: r.invoiced_amount,
      paid_amount: r.paid_amount,
      cfdi_count: r.cfdi_count,
      warnings: JSON.stringify(r.warnings || []),
      created_at: nowISO(),
    });
  }

  return { fileId, declarationId: decl.id, txt, rows: built.rows, validation, totals };
}
