/**
 * E1-a · Vigencia de sellos (CSD) y e.firma (FIEL) leyendo el .cer.
 *
 * El .cer es un certificado X.509 en DER: se recorre ASN.1 a mano (sin
 * dependencias) para sacar número de serie, RFC, nombre y fechas. La .key no
 * se pide nunca. El semáforo avisa a 60, 30 y 7 días y al vencer.
 */

const OID = { CN: '2.5.4.3', SERIAL: '2.5.4.5', X500: '2.5.4.45', OU: '2.5.4.11', O: '2.5.4.10' };

function leerTlv(buf, pos) {
  const tag = buf[pos];
  let len = buf[pos + 1];
  let off = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i += 1) len = (len * 256) + buf[off + i];
    off += n;
  }
  return { tag, start: off, len, end: off + len };
}

function hijos(buf, nodo) {
  const out = [];
  let p = nodo.start;
  while (p < nodo.end) {
    const t = leerTlv(buf, p);
    if (t.end > nodo.end) break;
    out.push(t);
    p = t.end;
  }
  return out;
}

function texto(buf, nodo) {
  const b = buf.subarray(nodo.start, nodo.end);
  if (nodo.tag === 0x1e) return Buffer.from(b).swap16 ? b.toString('utf16le') : String(b);
  return b.toString('utf8');
}

function aIso(t) {
  const s = t.replace('Z', '');
  if (/^\d{12}/.test(s)) { // UTCTime YYMMDDHHMMSS
    const yy = Number(s.slice(0, 2));
    const anio = yy >= 50 ? 1900 + yy : 2000 + yy;
    return `${anio}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  }
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; // GeneralizedTime
}

function oidDe(b) {
  const bytes = Array.from(b);
  const partes = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let acc = 0;
  for (let i = 1; i < bytes.length; i += 1) {
    acc = acc * 128 + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) { partes.push(acc); acc = 0; }
  }
  return partes.join('.');
}

export function parseCer(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf[0] !== 0x30) throw new Error('El archivo no parece un certificado .cer (DER)');
  const cert = leerTlv(buf, 0);
  const [tbs] = hijos(buf, cert);
  const campos = hijos(buf, tbs);
  let i = 0;
  if (campos[0] && campos[0].tag === 0xa0) i = 1; // versión explícita
  const serie = buf.subarray(campos[i].start, campos[i].end).toString('hex').toUpperCase().replace(/^0+/, '');
  const iVal = campos.findIndex((c) => c.tag === 0x30 && c !== campos[0]);
  // Validez: la primera SEQUENCE después del emisor que contiene dos fechas.
  let validez = null;
  for (const c of campos) {
    if (c.tag !== 0x30) continue;
    const dentro = hijos(buf, c);
    if (dentro.length === 2 && [0x17, 0x18].includes(dentro[0].tag)) { validez = dentro; break; }
  }
  if (!validez) throw new Error('El certificado no trae fechas de vigencia');
  const inicio = aIso(texto(buf, validez[0]));
  const fin = aIso(texto(buf, validez[1]));

  // Materia del sujeto: último SEQUENCE con SETs de (OID, valor) antes de la llave pública.
  const datos = {};
  for (const c of campos) {
    if (c.tag !== 0x30) continue;
    for (const rdn of hijos(buf, c)) {
      if (rdn.tag !== 0x31) continue;
      for (const par of hijos(buf, rdn)) {
        const [o, v] = hijos(buf, par);
        if (!o || !v) continue;
        const nombre = oidDe(buf.subarray(o.start, o.end));
        if (nombre === OID.CN) datos.cn = texto(buf, v);
        if (nombre === OID.X500 || nombre === OID.SERIAL) datos.rfc = texto(buf, v).split('/')[0].trim().toUpperCase();
        if (nombre === OID.OU) datos.ou = texto(buf, v);
        if (nombre === OID.O) datos.o = texto(buf, v);
      }
    }
  }
  if (!datos.rfc && datos.cn) {
    const m = /([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})/.exec(datos.cn.toUpperCase());
    if (m) datos.rfc = m[1];
  }
  if (!datos.rfc) throw new Error('El certificado no trae RFC en el sujeto');
  return { rfc: datos.rfc, nombre: datos.cn || datos.o || '', serie, inicio, fin };
}

/** Semáforo: días restantes contra hoy. */
export function estadoVigencia(fin, hoy) {
  const dias = Math.floor((new Date(fin) - new Date(hoy)) / 86400000);
  if (dias < 0) return { dias, estado: 'vencido', alerta: 'vencido' };
  if (dias <= 7) return { dias, estado: 'critico', alerta: '7' };
  if (dias <= 30) return { dias, estado: 'atencion', alerta: '30' };
  if (dias <= 60) return { dias, estado: 'aviso', alerta: '60' };
  return { dias, estado: 'vigente', alerta: null };
}

export async function registrar(db, { companyId, userId, buffer, tipo = 'CSD', archivo = null }) {
  const c = parseCer(buffer);
  if (!/^[A-ZÑET&]{3,4}\d{6}[A-Z0-9]{3}$/.test(c.rfc)) throw new Error('RFC extraído no válido: ' + c.rfc);
  const { insert } = await import('../db/index.js');
  const { nowISO } = await import('../core/util.js');
  const id = await insert(db, 'certificados', { company_id: companyId, tipo, rfc: c.rfc, nombre: c.nombre, serie: c.serie,
    inicio: c.inicio, fin: c.fin, archivo, created_by: userId, created_at: nowISO(), updated_at: nowISO() });
  return { id, ...c, tipo };
}

export async function tablero(db, companyId, hoy) {
  const rows = await db.all('SELECT id, tipo, rfc, nombre, serie, inicio, fin FROM certificados WHERE company_id = ? ORDER BY fin', [companyId]);
  return rows.map((r) => ({ ...r, ...estadoVigencia(r.fin, hoy) }));
}
