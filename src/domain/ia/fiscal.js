/**
 * Asesoría fiscal con fundamento verificable.
 *
 * La respuesta nunca se arma de memoria: cada cita debe existir en
 * `ai_kb_docs` con su clave, título y extracto textual. Si no hay documento
 * cargado que sostenga la respuesta, contesta «no tengo fundamento suficiente».
 */

export const AVISO_IA = 'Orientación generada por IA; revise con su contador o asesor fiscal antes de tomar decisiones.';

const SIN_FUNDAMENTO = 'No tengo fundamento suficiente en la base cargada para responder con una cita verificable.';

const normaliza = (t) => String(t || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

// Siglas que el filtro de longitud no debe descartar.
const SIGLAS = new Set(['iva', 'isr', 'cff', 'rmf', 'ptu', 'imss', 'ieps', 'sat', 'lss', 'infonavit', 'lieps', 'lft', 'ce']);
const SINONIMOS = { iva: ['valor', 'agregado'], isr: ['renta'], cff: ['fiscal'], rmf: ['miscelanea'] };

/** Palabras que identifican el tema de la pregunta. */
function terminos(pregunta) {
  const stop = new Set(['que', 'cual', 'como', 'cuando', 'donde', 'para', 'por', 'con', 'los', 'las', 'del', 'una', 'unos', 'unas', 'sobre', 'puedo', 'debo', 'hacer', 'esta', 'este', 'son', 'es', 'el', 'la', 'de', 'en', 'y', 'o', 'a', 'se', 'mi', 'mis']);
  const base = normaliza(pregunta)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => (w.length > 3 || SIGLAS.has(w)) && !stop.has(w));
  return base.flatMap((w) => [w, ...(SINONIMOS[w] || [])]);
}

/**
 * Busca en la base los documentos que sostienen la pregunta.
 * Sólo se consideran documentos cargados (nunca texto del modelo).
 */
export async function documentosRelevantes(db, pregunta, { companyId = null, limite = 3 } = {}) {
  // Textos de ley globales (company_id nulo) más los privados de la empresa
  // activa. Nunca los de otra empresa.
  const docs = companyId
    ? await db.all('SELECT * FROM ai_kb_docs WHERE company_id IS NULL OR company_id = ? ORDER BY clave', [companyId])
    : await db.all('SELECT * FROM ai_kb_docs WHERE company_id IS NULL ORDER BY clave');
  const palabras = terminos(pregunta);
  if (!palabras.length) return [];
  const puntuados = docs.map((d) => {
    const texto = normaliza(`${d.clave} ${d.titulo} ${d.texto}`);
    const aciertos = palabras.filter((p) => texto.includes(p)).length;
    // Una sigla en el título o la clave identifica la ley por sí sola.
    const encabezado = normaliza(`${d.clave} ${d.titulo}`);
    const porSigla = palabras.some((p) => SIGLAS.has(p) && encabezado.includes(p));
    return { doc: d, aciertos: aciertos + (porSigla ? 2 : 0) };
  // Una sola palabra en común no sostiene una respuesta: se exigen al menos dos.
  }).filter((x) => x.aciertos >= 2).sort((a, b) => b.aciertos - a.aciertos).slice(0, limite);
  return puntuados.map((x) => x.doc);
}

/** Extracto literal del documento alrededor de la primera palabra encontrada. */
function extracto(doc, pregunta, largo = 320) {
  const palabras = terminos(pregunta);
  const texto = String(doc.texto || '');
  const plano = normaliza(texto);
  let pos = -1;
  for (const p of palabras) {
    pos = plano.indexOf(p);
    if (pos !== -1) break;
  }
  if (pos === -1) return texto.slice(0, largo);
  const desde = Math.max(0, pos - 90);
  return texto.slice(desde, desde + largo).trim();
}

/**
 * Responde con citas verificadas. `citas` sale de los documentos encontrados;
 * si el modelo redacta, se le exige usar sólo estas citas.
 */
export async function responderFiscal(db, { pregunta, companyId = null, datos = null }) {
  const docs = await documentosRelevantes(db, pregunta, { companyId });
  if (!docs.length) {
    return { respuesta: SIN_FUNDAMENTO, citas: [], aviso: AVISO_IA, fundamento: false };
  }
  const citas = docs.map((d) => ({
    clave: d.clave,
    titulo: d.titulo,
    fuente: d.fuente || '',
    publicado: d.publicado || '',
    url: d.url || '',
    extracto: extracto(d, pregunta),
  }));
  const respuesta = [
    `Fundamento: ${citas.map((c) => `${c.titulo} (${c.clave})`).join('; ')}.`,
    citas[0].extracto,
    'La ley dice lo anterior; cualquier interpretación depende de los hechos del caso.',
    datos ? 'Se usaron las cifras de la empresa activa para el ejemplo.' : '',
  ].filter(Boolean).join('\n\n');
  return { respuesta, citas, aviso: AVISO_IA, fundamento: true };
}

/** Toda cita de una respuesta debe existir en la base; si no, se descarta. */
export function validarCitas(citas, docs) {
  const claves = new Set(docs.map((d) => d.clave));
  return citas.filter((c) => claves.has(c.clave));
}
