/**
 * Bloque 5 · PLD/FT · Actividades vulnerables.
 *
 * Los umbrales son oficiales y cambian: viven en `pld_umbrales` (en UMA) y los
 * carga el superadministrador con su fuente y vigencia. El valor de la UMA se
 * toma de `indices_economicos` (clave UMA). Aquí:
 *  1. la empresa elige su actividad vulnerable;
 *  2. se detectan operaciones en efectivo desde los CFDI del periodo;
 *  3. se acumulan por tercero y se marcan las que alcanzan el umbral;
 *  4. se arma el calendario de avisos (vence el día 17 del mes siguiente) y se
 *     registra su presentación con folio y acuse;
 *  5. se guarda el expediente del cliente (identificación, comprobante, PEP).
 */

import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export async function guardarUmbral(db, { actividad, descripcion, umbralUma, fuente, vigenciaDesde, vigenciaHasta = null }) {
  if (!actividad) throw new Error('Indique la actividad vulnerable');
  const u = Number(umbralUma);
  if (!(u > 0)) throw new Error('El umbral en UMA debe ser mayor a cero');
  const id = await insert(db, 'pld_umbrales', { actividad: String(actividad).trim(), descripcion: descripcion || null, umbral_uma: u,
    fuente: fuente || null, vigencia_desde: vigenciaDesde || null, vigencia_hasta: vigenciaHasta });
  return { id, actividad, umbral_uma: u };
}

export async function listarUmbrales(db) {
  return db.all('SELECT * FROM pld_umbrales ORDER BY actividad, vigencia_desde DESC');
}

export async function valorUma(db, fecha) {
  const row = await db.get("SELECT valor FROM indices_economicos WHERE clave = 'UMA' AND fecha <= ? ORDER BY fecha DESC LIMIT 1", [String(fecha)]);
  if (!row) throw new Error('No hay valor de la UMA cargado para esa fecha');
  return Number(row.valor);
}

export async function configurar(db, { companyId, actividad, umbralUma = null, notas }) {
  if (!actividad) throw new Error('Elija la actividad vulnerable');
  await db.run('DELETE FROM pld_config WHERE company_id = ?', [companyId]);
  const id = await insert(db, 'pld_config', { company_id: companyId, actividad, umbral_uma: umbralUma ? Number(umbralUma) : null, notas: notas || null, created_at: nowISO(), updated_at: nowISO() });
  return { id, actividad };
}

export async function config(db, companyId) {
  return db.get('SELECT * FROM pld_config WHERE company_id = ?', [companyId]);
}

/** Umbral vigente en pesos (centavos) para la actividad. */
export async function umbralEnPesos(db, companyId, fecha) {
  const c = await config(db, companyId);
  if (!c) throw new Error('Configure primero la actividad vulnerable de la empresa');
  const uma = await valorUma(db, fecha);
  let umbralUma = c.umbral_uma;
  if (!umbralUma) {
    const fila = await db.get(
      `SELECT umbral_uma FROM pld_umbrales WHERE actividad = ? AND (vigencia_desde IS NULL OR vigencia_desde <= ?)
         AND (vigencia_hasta IS NULL OR vigencia_hasta >= ?) ORDER BY vigencia_desde DESC LIMIT 1`, [c.actividad, fecha, fecha]);
    if (!fila) throw new Error(`No hay umbral cargado para la actividad ${c.actividad} a esa fecha`);
    umbralUma = fila.umbral_uma;
  }
  return { actividad: c.actividad, uma, umbral_uma: Number(umbralUma), umbral_pesos: Math.round(Number(umbralUma) * uma * 100) };
}

/** Operaciones en efectivo detectadas en los CFDI del periodo (forma de pago 01). */
export async function detectarDesdeCfdi(db, { companyId, periodo }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo || ''))) throw new Error('Periodo inválido, use AAAA-MM');
  const u = await umbralEnPesos(db, companyId, `${periodo}-28`);
  const cfdis = await db.all(
    `SELECT id, uuid, fecha, total, forma_pago, is_issued, rfc_emisor, nombre_emisor, rfc_receptor, nombre_receptor
       FROM cfdi WHERE company_id = ? AND estado_sat = 'vigente' AND substr(fecha, 1, 7) = ? AND forma_pago = '01'`,
    [companyId, periodo]);
  let nuevas = 0;
  for (const c of cfdis) {
    const ya = await db.get('SELECT id FROM pld_operaciones WHERE company_id = ? AND cfdi_uuid = ?', [companyId, c.uuid]);
    if (ya) { // se actualiza el importe por si cambió
      await db.run('UPDATE pld_operaciones SET monto = ?, relevante = ?, fecha = ? WHERE id = ? AND company_id = ?',
        [Number(c.total), Number(c.total) >= u.umbral_pesos ? 1 : 0, String(c.fecha).slice(0, 10), ya.id, companyId]);
      continue;
    }
    const emitido = Number(c.is_issued) === 1;
    await insert(db, 'pld_operaciones', { company_id: companyId, fecha: String(c.fecha).slice(0, 10), periodo,
      tercero: emitido ? c.nombre_receptor : c.nombre_emisor, rfc: emitido ? c.rfc_receptor : c.rfc_emisor,
      monto: Number(c.total), moneda: 'MXN', forma_pago: 'efectivo', cfdi_uuid: c.uuid, origen: 'cfdi',
      relevante: Number(c.total) >= u.umbral_pesos ? 1 : 0, created_at: nowISO() });
    nuevas += 1;
  }
  // Las manuales del periodo también se recalifican contra el umbral vigente.
  await db.run('UPDATE pld_operaciones SET relevante = CASE WHEN monto >= ? THEN 1 ELSE 0 END WHERE company_id = ? AND periodo = ?',
    [u.umbral_pesos, companyId, periodo]);
  return { periodo, cfdis_en_efectivo: cfdis.length, nuevas, umbral: u };
}

export async function acumulado(db, companyId, periodo) {
  const rows = await db.all(
    `SELECT rfc, MAX(tercero) AS tercero, SUM(monto) AS monto, COUNT(*) AS operaciones, MAX(relevante) AS relevante
       FROM pld_operaciones WHERE company_id = ? AND periodo = ? GROUP BY rfc ORDER BY monto DESC`, [companyId, periodo]);
  const total = rows.reduce((s, r) => s + Number(r.monto), 0);
  // La regla de acumulación es por tercero y por mes: el umbral se compara
  // contra el total del mes, no contra cada operación por separado.
  const u = await umbralEnPesos(db, companyId, `${periodo}-28`);
  return { periodo, umbral_pesos: u.umbral_pesos, total,
    terceros: rows.map((r) => ({ ...r, monto: Number(r.monto), operaciones: Number(r.operaciones),
      relevante: Number(r.monto) >= u.umbral_pesos || Number(r.relevante) === 1 ? 1 : 0 })) };
}

export async function operacionManual(db, { companyId, fecha, tercero, rfc, monto, formaPago = 'efectivo' }) {
  const m = Math.round(Number(monto) || 0);
  if (!(m > 0)) throw new Error('El monto debe ser mayor a cero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha inválida');
  const periodo = String(fecha).slice(0, 7);
  const u = await umbralEnPesos(db, companyId, fecha);
  const id = await insert(db, 'pld_operaciones', { company_id: companyId, fecha, periodo, tercero: tercero || null, rfc: (rfc || '').toUpperCase() || null,
    monto: m, moneda: 'MXN', forma_pago: formaPago, cfdi_uuid: null, origen: 'manual', relevante: m >= u.umbral_pesos ? 1 : 0, created_at: nowISO() });
  return { id, relevante: m >= u.umbral_pesos, umbral_pesos: u.umbral_pesos };
}

export function fechaLimiteAviso(periodo) {
  const [a, m] = String(periodo).split('-').map(Number);
  const siguiente = m === 12 ? [a + 1, 1] : [a, m + 1];
  return `${siguiente[0]}-${String(siguiente[1]).padStart(2, '0')}-17`;
}

export async function calendario(db, companyId, periodo) {
  const acu = await acumulado(db, companyId, periodo);
  const u = await umbralEnPesos(db, companyId, `${periodo}-28`);
  const requiere = acu.terceros.some((t) => t.relevante === 1);
  const limite = fechaLimiteAviso(periodo);
  let aviso = await db.get('SELECT * FROM pld_avisos WHERE company_id = ? AND periodo = ?', [companyId, periodo]);
  if (!aviso) {
    const id = await insert(db, 'pld_avisos', { company_id: companyId, periodo, acumulado: acu.total, umbral: u.umbral_pesos,
      operaciones: acu.terceros.reduce((s, t) => s + t.operaciones, 0), fecha_limite: limite, presentado: 0,
      created_at: nowISO(), updated_at: nowISO() });
    aviso = await db.get('SELECT * FROM pld_avisos WHERE id = ?', [id]);
  } else {
    await db.run('UPDATE pld_avisos SET acumulado = ?, umbral = ?, operaciones = ?, fecha_limite = ?, updated_at = ? WHERE id = ? AND company_id = ?',
      [acu.total, u.umbral_pesos, acu.terceros.reduce((s, t) => s + t.operaciones, 0), limite, nowISO(), aviso.id, companyId]);
    aviso = await db.get('SELECT * FROM pld_avisos WHERE id = ?', [aviso.id]);
  }
  const vencido = !aviso.presentado && limite < nowISO().slice(0, 10);
  return { ...aviso, requiere_aviso: requiere, vencido, dias_restantes: Math.floor((new Date(limite) - new Date(nowISO().slice(0, 10))) / 86400000) };
}

export async function presentarAviso(db, { companyId, periodo, folio, acuse = null, fecha = null }) {
  const aviso = await db.get('SELECT * FROM pld_avisos WHERE company_id = ? AND periodo = ?', [companyId, periodo]);
  if (!aviso) throw new Error('Primero genere el calendario del periodo');
  if (!folio) throw new Error('Escriba el folio del aviso presentado');
  await db.run('UPDATE pld_avisos SET presentado = 1, folio = ?, acuse = ?, fecha_presentacion = ?, updated_at = ? WHERE id = ? AND company_id = ?',
    [folio, acuse, fecha || nowISO().slice(0, 10), nowISO(), aviso.id, companyId]);
  return { periodo, folio };
}

export async function guardarExpediente(db, { companyId, rfc, nombre, identificacion, comprobanteDomicilio, pep = false, riesgo = null, notas = null }) {
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(String(rfc || '').toUpperCase())) throw new Error('RFC inválido');
  const r = String(rfc).toUpperCase();
  const previo = await db.get('SELECT id FROM pld_expedientes WHERE company_id = ? AND rfc = ?', [companyId, r]);
  const datos = { company_id: companyId, rfc: r, nombre: nombre || null, identificacion: identificacion ? 1 : 0,
    comprobante_domicilio: comprobanteDomicilio ? 1 : 0, pep: pep ? 1 : 0, riesgo: riesgo || null, notas: notas || null, updated_at: nowISO() };
  if (previo) { await db.run('DELETE FROM pld_expedientes WHERE id = ?', [previo.id]); }
  const id = await insert(db, 'pld_expedientes', { ...datos, created_at: nowISO() });
  return { id, rfc: r };
}

export async function listarExpedientes(db, companyId) {
  const rows = await db.all('SELECT * FROM pld_expedientes WHERE company_id = ? ORDER BY rfc', [companyId]);
  return rows.map((r) => ({ ...r, completo: Number(r.identificacion) === 1 && Number(r.comprobante_domicilio) === 1 }));
}

/* ------------------- Archivo del aviso e informe en ceros ------------------- */

const csvCampo = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * Datos del aviso del periodo para capturarlo en el portal del SPPLD.
 * Se entrega en CSV y en XML de apoyo: el portal no se automatiza, el archivo
 * sirve para no teclear de memoria y como papel de trabajo del expediente.
 */
export async function archivoAviso(db, companyId, periodo) {
  const cfg = await config(db, companyId);
  if (!cfg) throw new Error('Configure primero la actividad vulnerable de la empresa');
  const empresa = await db.get('SELECT legal_name, rfc FROM companies WHERE id = ?', [companyId]);
  const acu = await acumulado(db, companyId, periodo);
  const u = await umbralEnPesos(db, companyId, `${periodo}-28`);
  const relevantes = acu.terceros.filter((t) => Number(t.relevante) === 1);
  const enCeros = relevantes.length === 0;
  const [anio, mes] = String(periodo).split('-');

  const csv = [
    'campos: RFC,Denominacion,ActividadVulnerable,Periodo,Anio,Mes,UmbralUMA,UmbralPesos,OperacionesRelevantes,AcumuladoTotal',
    [`"${empresa.rfc}"`, csvCampo(empresa.legal_name), csvCampo(cfg.actividad), csvCampo(periodo), anio, mes,
      u.umbral_uma, (u.umbral_pesos / 100).toFixed(2), relevantes.length, (acu.total / 100).toFixed(2)].join(','),
    '',
    'terceros: RFC,Nombre,Operaciones,Acumulado,AlcanzaUmbral',
    ...acu.terceros.map((t) => [`"${t.rfc || ''}"`, csvCampo(t.tercero), t.operaciones, (t.monto / 100).toFixed(2), t.relevante ? 'SI' : 'NO'].join(',')),
  ].join('\n');

  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<aviso_pld>',
    `  <rfc>${empresa.rfc}</rfc>`,
    `  <denominacion>${empresa.legal_name}</denominacion>`,
    `  <actividad>${cfg.actividad}</actividad>`,
    `  <periodo>${periodo}</periodo>`,
    `  <umbral_uma>${u.umbral_uma}</umbral_uma>`,
    `  <umbral_pesos>${(u.umbral_pesos / 100).toFixed(2)}</umbral_pesos>`,
    `  <en_ceros>${enCeros ? 'SI' : 'NO'}</en_ceros>`,
    `  <acumulado>${(acu.total / 100).toFixed(2)}</acumulado>`,
    '  <terceros>',
    ...relevantes.map((t) => `    <tercero rfc="${t.rfc || ''}" operaciones="${t.operaciones}" acumulado="${(t.monto / 100).toFixed(2)}"/>`),
    '  </terceros>',
    '</aviso_pld>',
  ].join('\n');

  return { periodo, actividad: cfg.actividad, umbral_pesos: u.umbral_pesos, umbral_uma: u.umbral_uma, operaciones: acu.terceros.reduce((s, t) => s + t.operaciones, 0),
    terceros: acu.terceros.length, relevantes: relevantes.length, acumulado: acu.total, en_ceros: enCeros, csv, xml };
}

/** Informe en ceros en PDF: el periodo se revisó y no hubo operaciones que avisar. */
export async function informeCeros(db, companyId, periodo) {
  const { renderPdf } = await import('../export/pdf.js');
  const a = await archivoAviso(db, companyId, periodo);
  const empresa = await db.get('SELECT legal_name, rfc FROM companies WHERE id = ?', [companyId]);
  return renderPdf({
    title: 'Informe en ceros · Actividades vulnerables',
    subtitle: `Periodo ${periodo} · ${a.actividad}`,
    company: empresa.legal_name, rfc: empresa.rfc, period: periodo,
    columns: [{ header: 'Concepto', key: 'c' }, { header: 'Valor', key: 'v', align: 'right' }],
    rows: [
      ['Operaciones revisadas en el periodo', String(a.operaciones)],
      ['Terceros con operación', String(a.terceros)],
      ['Terceros que alcanzan el umbral', String(a.relevantes)],
      ['Acumulado del periodo', `$${(a.acumulado / 100).toFixed(2)}`],
      ['Umbral vigente', `$${(a.umbral_pesos / 100).toFixed(2)} (${a.umbral_uma} UMA)`],
    ],
    summary: [a.en_ceros
      ? 'Se revisaron las operaciones del periodo y ninguna alcanzó el umbral ni hubo operaciones que avisar: corresponde informe en ceros.'
      : 'El periodo tiene operaciones que alcanzan el umbral: no corresponde informe en ceros, debe presentarse el aviso.'],
    footerNote: 'Documento de trabajo generado por la plataforma. La presentación ante el SPPLD la hace el usuario en el portal.',
    generatedAt: new Date(),
  });
}
