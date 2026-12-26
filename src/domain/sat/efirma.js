/**
 * e.firma del contribuyente para la descarga masiva de CFDI.
 *
 * La llave privada (.key) y su contraseña se guardan cifradas con APP_SECRET
 * (AES-256-GCM, igual que las llaves de proveedor de IA) y nunca vuelven al
 * navegador. El certificado (.cer) es público y sólo se usa para tomar RFC,
 * vigencia y para incrustarlo en la firma.
 *
 * La firma es XMLDSig con RSA-SHA1, que es lo que pide el SAT: se calcula el
 * SHA-1 del elemento `<des:solicitud>` y se firma el SignedInfo.
 */

import crypto from 'node:crypto';
import { insert, update } from '../../db/index.js';
import { nowISO } from '../../core/util.js';
import { encryptSecret, decryptSecret } from '../ai.js';
import { parseCer } from '../sellos.js';

const PEM_KEY = (b64) => `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${String(b64).replace(/\s+/g, '').match(/.{1,64}/g).join('\n')}\n-----END ENCRYPTED PRIVATE KEY-----\n`;
const PEM_CERT = (b64) => `-----BEGIN CERTIFICATE-----\n${String(b64).replace(/\s+/g, '').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;

export async function guardar(db, { companyId, userId, cer, key, password }) {
  if (!cer || !key || !password) throw new Error('Se requieren el certificado .cer, la llave .key y la contraseña');
  const info = parseCer(Buffer.isBuffer(cer) ? cer : Buffer.from(cer));
  // Se prueba abrir la llave de una vez: si la contraseña no sirve, se avisa aquí.
  abrirLlave(key, password);
  const datos = { company_id: companyId, rfc: info.rfc, cer_b64: Buffer.from(cer).toString('base64'),
    key_cifrada: encryptSecret(Buffer.from(key).toString('base64')), password_cifrada: encryptSecret(String(password)),
    vigencia_inicio: info.inicio, vigencia_fin: info.fin, created_by: userId || null, created_at: nowISO(), updated_at: nowISO() };
  const previa = await db.get('SELECT id FROM sat_efirma WHERE company_id = ?', [companyId]);
  if (previa) { await db.run('DELETE FROM sat_efirma WHERE id = ?', [previa.id]); }
  const id = await insert(db, 'sat_efirma', datos);
  return { id, rfc: info.rfc, vigencia_fin: info.fin };
}

export async function estado(db, companyId) {
  const row = await db.get('SELECT * FROM sat_efirma WHERE company_id = ?', [companyId]);
  if (!row) return { configurada: false };
  const hoy = nowISO().slice(0, 10);
  const dias = Math.ceil((new Date(row.vigencia_fin) - new Date(hoy)) / 86400000);
  return { configurada: true, rfc: row.rfc, vigencia_inicio: row.vigencia_inicio, vigencia_fin: row.vigencia_fin, vencida: dias < 0, dias_restantes: dias };
}

export async function cargar(db, companyId) {
  const row = await db.get('SELECT * FROM sat_efirma WHERE company_id = ?', [companyId]);
  if (!row) throw new Error('No hay e.firma cargada para esta empresa');
  return { rfc: row.rfc, cer: Buffer.from(row.cer_b64, 'base64'), key: Buffer.from(decryptSecret(row.key_cifrada), 'base64'),
    password: decryptSecret(row.password_cifrada), cer_b64: row.cer_b64, vigencia_fin: row.vigencia_fin };
}

/** Abre la llave privada (.key del SAT = PKCS#8 cifrado en DER). */
export function abrirLlave(key, password) {
  const der = Buffer.isBuffer(key) ? key : Buffer.from(key);
  try {
    return crypto.createPrivateKey({ key: PEM_KEY(der.toString('base64')), format: 'pem', passphrase: String(password) });
  } catch (e) {
    const err = new Error(`No se pudo abrir la llave privada con esa contraseña (${e.message}). Verifique la contraseña de la e.firma o cargue la llave en formato PKCS#8.`);
    err.status = 422;
    throw err;
  }
}

/**
 * Firma el elemento `<des:solicitud>` y devuelve la firma XMLDSig (RSA-SHA1)
 * lista para incrustarse como hijo de la solicitud.
 */
export function firmarElemento(xmlElemento, { key, password, cerB64 = null }) {
  const yaAbierta = key && typeof key === 'object' && typeof key.sign === 'function';
  const privada = yaAbierta ? key : abrirLlave(key, password);
  const digest = crypto.createHash('sha1').update(xmlElemento, 'utf8').digest('base64');
  const signedInfo = '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">'
    + '<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>'
    + '<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>'
    + `<Reference URI=""><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/></Transforms>`
    + `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/><DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;
  const valor = crypto.sign('RSA-SHA1', Buffer.from(signedInfo, 'utf8'), privada).toString('base64');
  const keyInfo = cerB64 ? `<KeyInfo><X509Data><X509Certificate>${cerB64}</X509Certificate></X509Data></KeyInfo>` : '';
  return `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">${signedInfo}<SignatureValue>${valor}</SignatureValue>${keyInfo}</Signature>`;
}

export function verificarFirma(cerPem, signedInfo, signatureB64) {
  return crypto.verify('RSA-SHA1', Buffer.from(signedInfo, 'utf8'), crypto.createPublicKey(cerPem), Buffer.from(signatureB64, 'base64'));
}

export { PEM_CERT };
