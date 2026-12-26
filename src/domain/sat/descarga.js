/**
 * Descarga masiva de CFDI del SAT.
 *
 * ESTADO REAL: el flujo está implementado como cliente del servicio de
 * Descarga Masiva (autenticación → solicitud → verificación → descarga), pero
 * NO se ha probado contra el SAT en este entorno porque requiere la e.firma
 * (certificado .cer, clave .key y contraseña) o la CIEC del contribuyente.
 * No se simula una respuesta exitosa: si no hay credenciales configuradas, el
 * módulo devuelve `no_configurado` y la interfaz ofrece la importación manual.
 *
 * Mecanismos oficiales: no se evade ninguna autenticación. La contraseña de la
 * llave y la CIEC se guardan cifradas con AES-256-GCM y nunca viajan al
 * navegador.
 */

import { nowISO } from '../../core/util.js';
import { insert, update } from '../../db/index.js';

export const ENDPOINTS = {
  auth: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc',
  solicitud: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/SolicitaDescargaService.svc',
  verificacion: 'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/VerificaSolicitudDescargaService.svc',
  descarga: 'https://cfdidescargamasiva.clouda.sat.gob.mx/DescargaMasivaService.svc',
};

export const TIPOS_SOLICITUD = {
  emitidos: 'CFDI',
  recibidos: 'CFDI',
};

/** ¿Hay credenciales configuradas para esta empresa? */
export async function isConfigured(db, companyId) {
  const cred = await db.get("SELECT * FROM ai_provider_keys WHERE company_id = ? AND provider = 'sat' AND is_active = 1", [companyId]);
  return !!cred;
}

export class SatNotConfigured extends Error {
  constructor(message = 'La descarga del SAT requiere e.firma o CIEC del contribuyente. Configúrela en Administración o importe los archivos descargados del portal.') {
    super(message);
    this.code = 'SAT_NO_CONFIGURADO';
    this.status = 422;
  }
}

/**
 * Crea la solicitud de descarga.
 * `filters`: {rfcEmisor, rfcReceptor, fechaInicial, fechaFinal, tipoComprobante, estadoComprobante, uuid}
 */
export async function requestDownload(db, { companyId, userId, kind = 'recibidos', filters = {}, transport }) {
  if (!(await isConfigured(db, companyId))) throw new SatNotConfigured();
  if (!transport) {
    throw new Error('El transporte SOAP del SAT no está habilitado en este despliegue. Configure SAT_TRANSPORT o use la importación manual.');
  }
  const filters_ = { ...filters, tipoSolicitud: kind };
  const jobId = await insert(db, 'sat_download_jobs', {
    company_id: companyId,
    kind,
    filters: JSON.stringify(filters_),
    status: 'solicitada',
    created_by: userId || null,
    created_at: nowISO(),
  });
  const res = await transport.request(filters_);
  await update(db, 'sat_download_jobs', jobId, { request_id: res.requestId, status: 'en_proceso' });
  return { jobId, requestId: res.requestId };
}

/** Consulta el estado de una solicitud. */
export async function verifyDownload(db, { companyId, jobId, transport }) {
  const job = await db.get('SELECT * FROM sat_download_jobs WHERE company_id = ? AND id = ?', [companyId, jobId]);
  if (!job) throw new Error('Solicitud no encontrada');
  if (!transport) throw new Error('Transporte SOAP no habilitado');
  const res = await transport.verify(job.request_id);
  const patch = { status: res.estado, packages: JSON.stringify(res.paquetes || []), completed_at: res.estado === 'terminada' ? nowISO() : null };
  await update(db, 'sat_download_jobs', jobId, patch);
  return { ...patch, paquetes: res.paquetes || [] };
}

/**
 * Historial de consultas (requisito 8).
 */
export async function listJobs(db, companyId) {
  return db.all('SELECT * FROM sat_download_jobs WHERE company_id = ? ORDER BY id DESC LIMIT 100', [companyId]);
}

/**
 * Genera el XML de solicitud (estructura del servicio oficial). Se expone para
 * que un transporte autorizado lo use; no se envía desde aquí.
 */
export function buildSolicitudXml({ rfcSolicitante, kind, filters, token }) {
  const f = filters || {};
  const attrs = [
    `RfcSolicitante="${rfcSolicitante}"`,
    f.fechaInicial ? `FechaInicial="${f.fechaInicial}"` : '',
    f.fechaFinal ? `FechaFinal="${f.fechaFinal}"` : '',
    f.rfcEmisor ? `RfcEmisor="${f.rfcEmisor}"` : '',
    f.rfcReceptor ? `RfcReceptor="${f.rfcReceptor}"` : '',
    f.tipoComprobante ? `TipoComprobante="${f.tipoComprobante}"` : '',
    f.estadoComprobante ? `EstadoComprobante="${f.estadoComprobante}"` : '',
    f.uuid ? `UUID="${f.uuid}"` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const op = kind === 'emitidos' ? 'SolicitaDescargaEmitidos' : 'SolicitaDescargaRecibidos';
  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:des="${ENDPOINTS.solicitud}">
  <s:Header>
    <h:AMASecurity xmlns:h="${ENDPOINTS.auth}"><h:Token>${token || ''}</h:Token></h:AMASecurity>
  </s:Header>
  <s:Body>
    <des:${op}>
      <des:solicitud ${attrs}></des:solicitud>
    </des:${op}>
  </s:Body>
</s:Envelope>`;
}

/* --------------------- Solicitud firmada con e.firma -------------------- */

const escapeXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Arma la solicitud con la e.firma cargada y la firma (RSA-SHA1).
 * Devuelve el sobre SOAP listo para enviar y el XML interior para revisión.
 */
export async function prepararFirmada(db, { companyId, company, kind = 'recibidos', filters = {} }) {
  const { firmarElemento } = await import('./efirma.js');
  const ef = await import('./efirma.js');
  const cred = await ef.cargar(db, companyId);
  const f = filters || {};
  const rfc = cred.rfc || company.rfc;
  const attrs = [
    `RfcSolicitante="${escapeXml(rfc)}"`,
    f.fechaInicial ? `FechaInicial="${escapeXml(f.fechaInicial)}T00:00:00"` : '',
    f.fechaFinal ? `FechaFinal="${escapeXml(f.fechaFinal)}T23:59:59"` : '',
    f.rfcEmisor ? `RfcEmisor="${escapeXml(f.rfcEmisor)}"` : '',
    f.rfcReceptor ? `RfcReceptor="${escapeXml(f.rfcReceptor)}"` : '',
    f.tipoComprobante ? `TipoComprobante="${escapeXml(f.tipoComprobante)}"` : '',
    f.estadoComprobante ? `EstadoComprobante="${escapeXml(f.estadoComprobante)}"` : '',
    f.uuid ? `UUID="${escapeXml(f.uuid)}"` : '',
  ].filter(Boolean).join(' ');
  const vacio = `<des:solicitud ${attrs}></des:solicitud>`;
  const firma = firmarElemento(vacio, { key: cred.key, password: cred.password, cerB64: cred.cer_b64 });
  const conFirma = `<des:solicitud ${attrs}>${firma}</des:solicitud>`;
  const op = kind === 'emitidos' ? 'SolicitaDescargaEmitidos' : 'SolicitaDescargaRecibidos';
  const interior = `<des:${op} xmlns:des="${ENDPOINTS.solicitud}">${conFirma}</des:${op}>`;
  const sobre = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${interior}</s:Body></s:Envelope>`;
  return { sobre, interior, rfc };
}

/**
 * Envía la solicitud al servicio del SAT. Es la llamada real: devuelve el
 * estatus y el mensaje tal como los contesta el SAT, sin inventar nada.
 */
export async function enviarSolicitud(db, { companyId, userId, kind = 'recibidos', filters = {}, company }) {
  const jobId = await insert(db, 'sat_download_jobs', { company_id: companyId, kind, filters: JSON.stringify({ ...filters, tipoSolicitud: kind }),
    status: 'preparando', created_by: userId || null, created_at: nowISO() });
  try {
    const { sobre, interior } = await prepararFirmada(db, { companyId, company, kind, filters });
    const accion = kind === 'emitidos'
      ? 'http://DescargaMasivaTerceros.sat.gob.mx/ISolicitaDescargaService/SolicitaDescargaEmitidos'
      : 'http://DescargaMasivaTerceros.sat.gob.mx/ISolicitaDescargaService/SolicitaDescargaRecibidos';
    const r = await fetch(ENDPOINTS.solicitud, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: accion }, body: sobre });
    const texto = await r.text();
    const id = /<IdSolicitud>([^<]+)<\/IdSolicitud>/i.exec(texto)?.[1] || null;
    const codigo = /<CodEstatus>([^<]+)<\/CodEstatus>/i.exec(texto)?.[1] || null;
    const mensaje = /<Mensaje>([^<]*)<\/Mensaje>/i.exec(texto)?.[1] || null;
    const status = r.ok && id ? 'solicitada' : 'error';
    await update(db, 'sat_download_jobs', jobId, { status, request_id: id, error: status === 'error' ? `HTTP ${r.status} · ${codigo || ''} ${mensaje || texto.slice(0, 300)}` : null });
    return { jobId, status, http: r.status, requestId: id, codigo, mensaje, respuesta: texto.slice(0, 4000), xml: interior };
  } catch (e) {
    await update(db, 'sat_download_jobs', jobId, { status: 'error', error: e.message });
    return { jobId, status: 'error', error: e.message };
  }
}

/** Guarda el XML firmado de una solicitud para que el usuario lo revise o lo envíe él mismo. */
export async function guardarSolicitudXml(db, { companyId, userId, kind, filters, company }) {
  const { interior, sobre } = await prepararFirmada(db, { companyId, company, kind, filters });
  const jobId = await insert(db, 'sat_download_jobs', { company_id: companyId, kind, filters: JSON.stringify({ ...filters, tipoSolicitud: kind }),
    status: 'preparada', created_by: userId || null, request_xml: interior, created_at: nowISO() });
  return { jobId, xml: sobre, interior };
}

/* --------------- Verificación de la solicitud y descarga de paquetes --------------- */

/** Interpreta la respuesta de la solicitud: IdSolicitud, CodEstatus y mensaje. */
export function parseRespuestaSolicitud(texto) {
  const t = String(texto || '');
  const id = /<IdSolicitud>([^<]+)<\/IdSolicitud>/i.exec(t)?.[1] || null;
  const codigo = /<CodEstatus>([^<]+)<\/CodEstatus>/i.exec(t)?.[1] || null;
  const mensaje = /<Mensaje>([^<]*)<\/Mensaje>/i.exec(t)?.[1] || null;
  return { id, codigo, mensaje, ok: !!id };
}

const ESTADOS_SAT = {
  1: { estado: 'aceptada', texto: 'Solicitud aceptada, en cola' },
  2: { estado: 'en_proceso', texto: 'En proceso de descarga' },
  3: { estado: 'terminada', texto: 'Solicitud terminada: paquetes listos' },
  4: { estado: 'error', texto: 'Solicitud terminada con error' },
  5: { estado: 'rechazada', texto: 'Solicitud rechazada' },
};

/** Interpreta la respuesta de la verificación: estado 1..5, CFDIs y paquetes. */
export function parseRespuestaVerificacion(texto) {
  const t = String(texto || '');
  const estado = Number(/EstadoSolicitud\s*=\s*"(\d)"/i.exec(t)?.[1] || /<EstadoSolicitud>(\d)<\/EstadoSolicitud>/i.exec(t)?.[1] || 0);
  const codigo = /<CodEstatus>([^<]+)<\/CodEstatus>/i.exec(t)?.[1] || null;
  const mensaje = /<Mensaje>([^<]*)<\/Mensaje>/i.exec(t)?.[1] || null;
  const numero = Number(/NumeroCFDIs\s*=\s*"(\d+)"/i.exec(t)?.[1] || 0);
  const paquetes = [...t.matchAll(/<string>([^<]+)<\/string>/gi)].map((m) => m[1]);
  const info = ESTADOS_SAT[estado] || { estado: 'desconocido', texto: `Estado ${estado}` };
  return { estado_sat: estado, estado: info.estado, texto: info.texto, numero_cfdis: numero, paquetes, codigo, mensaje };
}

/** Verifica la solicitud firmando con la e.firma cargada y consulta al SAT. */
export async function verificarSolicitud(db, { companyId, jobId, company }) {
  const job = await db.get('SELECT * FROM sat_download_jobs WHERE company_id = ? AND id = ?', [companyId, Number(jobId)]);
  if (!job) throw new Error('Solicitud no encontrada');
  if (!job.request_id) throw new Error('La solicitud no tiene IdSolicitud: primero envíela o capture el que dio el SAT');
  const ef = await import('./efirma.js');
  const cred = await ef.cargar(db, companyId);
  const vacio = `<des:VerificaSolicitudDescarga ${`RfcSolicitante="${escapeXml(cred.rfc || company.rfc)}" IdSolicitud="${escapeXml(job.request_id)}"`}></des:VerificaSolicitudDescarga>`;
  const firma = ef.firmarElemento(vacio, { key: cred.key, password: cred.password, cerB64: cred.cer_b64 });
  const interior = vacio.replace('></des:VerificaSolicitudDescarga>', `>${firma}</des:VerificaSolicitudDescarga>`);
  const sobre = `<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body xmlns:des="${ENDPOINTS.verificacion}">${interior}</s:Body></s:Envelope>`;
  const accion = 'http://DescargaMasivaTerceros.sat.gob.mx/IVerificaSolicitudDescargaService/VerificaSolicitudDescarga';
  try {
    const r = await fetch(ENDPOINTS.verificacion, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: accion }, body: sobre });
    const texto = await r.text();
    const v = parseRespuestaVerificacion(texto);
    await update(db, 'sat_download_jobs', jobId, { status: v.estado, completed_at: v.estado === 'terminada' ? nowISO() : null,
      error: ['error', 'rechazada', 'desconocido'].includes(v.estado) ? `SAT ${v.codigo || ''} ${v.mensaje || ''}`.trim() : null });
    return { jobId: Number(jobId), http: r.status, ...v, respuesta: texto.slice(0, 4000), xml: interior };
  } catch (e) {
    return { jobId: Number(jobId), estado: 'error', error: e.message };
  }
}

/** Descarga un paquete por su IdPaquete (respuesta en base64), lo descomprime y lo importa. */
export async function descargarPaquete(db, { companyId, jobId, paqueteId, company, userId = null }) {
  const ef = await import('./efirma.js');
  const cred = await ef.cargar(db, companyId);
  const vacio = `<des:Descarga IdPaquete="${escapeXml(paqueteId)}" RfcSolicitante="${escapeXml(cred.rfc || company.rfc)}"></des:Descarga>`;
  const firma = ef.firmarElemento(vacio, { key: cred.key, password: cred.password, cerB64: cred.cer_b64 });
  const interior = vacio.replace('></des:Descarga>', `>${firma}</des:Descarga>`);
  const sobre = `<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body xmlns:des="${ENDPOINTS.descarga}">${interior}</s:Body></s:Envelope>`;
  const accion = 'http://DescargaMasivaTerceros.sat.gob.mx/IDescargaMasivaService/Descarga';
  try {
    const r = await fetch(ENDPOINTS.descarga, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: accion }, body: sobre });
    const texto = await r.text();
    const b64 = /<Paquete>([\s\S]*?)<\/Paquete>/i.exec(texto)?.[1] || /<Base64>([\s\S]*?)<\/Base64>/i.exec(texto)?.[1];
    if (!b64) {
      const codigo = /<CodEstatus>([^<]+)<\/CodEstatus>/i.exec(texto)?.[1] || null;
      const mensaje = /<Mensaje>([^<]*)<\/Mensaje>/i.exec(texto)?.[1] || null;
      return { jobId: Number(jobId), paqueteId, estado: 'error', codigo, mensaje, respuesta: texto.slice(0, 2000) };
    }
    const zip = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
    const importado = await importarPaquete(db, { companyId, company, userId, buffer: zip, nombre: `paquete-${paqueteId}.zip` });
    return { jobId: Number(jobId), paqueteId, estado: 'importado', bytes: zip.length, ...importado };
  } catch (e) {
    return { jobId: Number(jobId), paqueteId, estado: 'error', error: e.message };
  }
}

/** Importa un ZIP de CFDI sin duplicar UUID (la ingesta cuenta duplicados). */
export async function importarPaquete(db, { companyId, company, userId, buffer, nombre = 'paquete.zip' }) {
  const { ingestZip } = await import('../cfdi.js');
  return ingestZip(db, { companyId, company, userId, buffer, filename: nombre, source: 'descarga_masiva' });
}
