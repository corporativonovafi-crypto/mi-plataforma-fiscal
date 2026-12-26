/**
 * División de una ley en artículos y transitorios.
 *
 * Regla: sólo se corta al INICIO DE LÍNEA con el encabezado del artículo —
 * «Artículo 27.-», «Artículo 1o.-A.-», «Artículo 18-J.-»—, nunca en las
 * menciones internas («en los términos del artículo 5o.»). La letra forma
 * parte de la clave: LIVA-1O, LIVA-1O-A, LIVA-1O-B.
 */

const TRANSITORIO = /^\s*(?:Art[ií]culo\s+)?(Primero|Segundo|Tercero|Cuarto|Quinto|Sexto|S\u00e9ptimo|Octavo|Noveno|D\u00e9cimo)\b/i;
const REGLA_RMF = /^\s*(\d+(?:\.\d+){1,4})\.?\s+\S/;

/**
 * Lee el encabezado «Artículo 1o.-A.-», «Artículo 27.-», «Artículo 18-J.-».
 * Devuelve la clave del artículo (1O, 1O-A, 18-J) o null si la línea no es
 * un encabezado. La letra del ordinal y la letra del artículo se conservan.
 */
export function claveDeEncabezado(linea) {
  // El encabezado empieza con «Artículo» y A MAYÚSCULA. Una línea que empieza
  // con «artículo» en minúscula es la continuación de una frase: al copiar de
  // un PDF el renglón se corta donde sea («...conforme al / artículo 5o. de
  // esta Ley»), y ahí NO empieza un artículo nuevo.
  const m = /^\s*Art[ií]culo\s+(\d+)/.exec(linea);
  if (!m) return null;
  let resto = linea.slice(m[0].length);
  const ordinal = /^\s*[oO](?![A-Za-z\u00c0-\u00ff])/.exec(resto);
  if (ordinal) resto = resto.slice(ordinal[0].length);
  const separador = /^[\s.\-\u2013]*/.exec(resto);
  const teniaSeparador = /[.\-\u2013]/.test(separador[0]);
  resto = resto.slice(separador[0].length);
  // La letra del artículo va seguida de «.», «-» o ambos: «A.-», «A.», «J.-».
  const letra = /^([A-Z])\s*(?:\.\s*-|\.(?=\s|$)|-)/.exec(resto);
  const numero = ordinal ? `${m[1]}O` : m[1];
  if (letra) return `${numero}-${letra[1]}`;
  // Cita dentro de una frase: «Artículo 5o. de esta Ley», «Artículo 5o. del
  // Código», «Artículo 5o. de la Ley». No es encabezado aunque empiece renglón.
  if (CITA.test(resto.replace(/^[\s.\-\u2013]*/, ''))) return null;
  // Un encabezado sin letra termina en «.-», «.», «-» o en fin de línea.
  if (teniaSeparador || /^\s*$/.test(linea.slice(m[0].length))) return numero;
  return null;
}

/** Palabras que delatan una cita y no un encabezado. */
const CITA = /^(de\s+esta\s+Ley|de\s+la\s+Ley|del\s+C\u00f3digo|de\s+este\s+C\u00f3digo|de\s+la\s+presente|del\s+presente|de\s+este\s+ordenamiento|de\s+dicha\s+Ley)\b/i;

/**
 * Devuelve [{ clave, titulo, texto }]. `ley` es el prefijo (CFF, LIVA, RMF…).
 */
export function dividirLey(texto, ley = 'LEY') {
  const lineas = String(texto || '').replace(/\r/g, '').split('\n');
  const partes = [];
  let actual = null;
  let enTransitorios = false;
  const usadas = new Set();

  const cerrar = () => {
    if (actual && actual.texto.trim()) partes.push({ ...actual, texto: actual.texto.trim() });
    actual = null;
  };

  for (const linea of lineas) {
    const limpia = linea.trim();
    if (/^transitorios?\b/i.test(limpia)) {
      cerrar();
      enTransitorios = true;
      continue;
    }
    if (enTransitorios) {
      const t = TRANSITORIO.exec(linea);
      if (t) {
        cerrar();
        const clave = `${ley}-TRANS-${t[1].toUpperCase()}`;
        actual = { clave, titulo: `${ley} transitorio ${t[1]}`, texto: linea + '\n' };
        continue;
      }
      if (actual) { actual.texto += linea + '\n'; continue; }
      // Preámbulo de transitorios: se guarda como documento aparte.
      if (limpia) {
        actual = { clave: `${ley}-TRANS`, titulo: `${ley} transitorios`, texto: linea + '\n' };
      }
      continue;
    }

    const claveArt = claveDeEncabezado(linea);
    if (claveArt) {
      cerrar();
      let unica = claveArt;
      if (usadas.has(unica)) {
        let k = 2;
        while (usadas.has(`${claveArt}-${k}`)) k += 1;
        unica = `${claveArt}-${k}`;
      }
      usadas.add(unica);
      actual = { clave: `${ley}-${unica}`, titulo: `${ley} artículo ${unica}`, texto: linea + '\n' };
      continue;
    }
    if (ley === 'RMF') {
      const r = REGLA_RMF.exec(linea);
      if (r) {
        cerrar();
        actual = { clave: `${ley}-${r[1]}`, titulo: `RMF regla ${r[1]}`, texto: linea + '\n' };
        continue;
      }
    }
    if (actual) actual.texto += linea + '\n';
  }
  cerrar();
  return partes;
}
