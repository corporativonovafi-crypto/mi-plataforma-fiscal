/**
 * Esquemas XSD de Contabilidad Electrónica que carga el usuario y revisión del
 * XML generado contra ellos.
 *
 * Revisa: elemento raíz y namespace; atributos obligatorios, declarados, tipo
 * (cadena, entero, decimal), longitud máxima y patrón; y cardinalidad de los
 * elementos hijos (minOccurs / maxOccurs). Sigue siendo un subconjunto del XSD:
 * no resuelve tipos por nombre, ni herencia, ni xs:choice, ni espacios de
 * nombres múltiples; el resultado no es «validado por el SAT».
 */

import crypto from 'node:crypto';
import { insert } from '../db/index.js';
import { nowISO } from '../core/util.js';

export const TIPOS = ['catalogo', 'balanza', 'polizas', 'auxfolios', 'auxctas'];

const localTag = (t) => String(t).replace(/^[^:]+:/, '');
const attrsDe = (tag) => {
  const out = {};
  for (const m of tag.matchAll(/([A-Za-z0-9_:.-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
};
const esCierre = (tag) => /^<\//.test(tag);
const esAuto = (tag) => /\/>$/.test(tag);

function analizarListaXsd(texto) {
  const xsd = String(texto || '');
  if (!/<(xsd?|xs):schema/i.test(xsd)) throw new Error('El archivo no es un esquema XSD (falta <xs:schema>)');
  const targetNamespace = /targetNamespace\s*=\s*"([^"]+)"/i.exec(xsd)?.[1] || null;
  const elementos = new Map();
  let root = null;
  const pila = [];
  const tokens = xsd.match(/<[^>]+>/g) || [];
  for (const tag of tokens) {
    if (/^<\?|^<!--|^<!/.test(tag)) continue;
    const cierre = esCierre(tag);
    const nombreLocal = localTag((/^<\/?\s*([^\s/>]+)/.exec(tag) || [])[1] || '');
    if (cierre) {
      // Cierra el último contexto abierto con ese nombre
      for (let i = pila.length - 1; i >= 0; i -= 1) {
        if (pila[i].tag === nombreLocal) { pila.length = i; break; }
      }
      continue;
    }
    const attrs = attrsDe(tag);
    const abre = !esAuto(tag);
    if (nombreLocal === 'element' && attrs.name) {
      const def = elementos.get(attrs.name) || { nombre: attrs.name, requeridos: new Set(), declarados: new Map(), hijos: new Map() };
      elementos.set(attrs.name, def);
      const padre = [...pila].reverse().find((c) => c.tag === 'element');
      if (padre && padre.def) {
        padre.def.hijos.set(attrs.name, { min: Number(attrs.minOccurs ?? 1), max: attrs.maxOccurs === 'unbounded' ? Infinity : Number(attrs.maxOccurs ?? 1) });
      } else if (!root) {
        root = attrs.name;
      }
      if (abre) pila.push({ tag: 'element', def });
      continue;
    }
    if (nombreLocal === 'attribute' && attrs.name) {
      const dueno = [...pila].reverse().find((c) => c.tag === 'element' && c.def);
      if (dueno) {
        const def = { use: attrs.use || 'optional', type: attrs.type ? localTag(attrs.type) : 'string', patron: null, maxLength: null };
        dueno.def.declarados.set(attrs.name, def);
        if (def.use === 'required') dueno.def.requeridos.add(attrs.name);
        if (abre) pila.push({ tag: 'attribute', def });
      }
      continue;
    }
    if (nombreLocal === 'pattern') {
      const attr = [...pila].reverse().find((c) => c.tag === 'attribute');
      const elem = [...pila].reverse().find((c) => c.tag === 'element');
      if (attr) attr.def.patron = attrs.value;
      else if (elem && attrs.value) elem.def.patron = attrs.value;
      continue;
    }
    if (nombreLocal === 'maxLength' || nombreLocal === 'length') {
      const attr = [...pila].reverse().find((c) => c.tag === 'attribute');
      if (attr) attr.def.maxLength = Number(attrs.value);
      continue;
    }
    if (abre) pila.push({ tag: nombreLocal });
  }
  if (!root) throw new Error('El XSD no declara un elemento raíz');
  return { targetNamespace, root, elementos };
}

/** API compatible: devuelve la forma plana que usa el resto del código. */
export function analizarXsd(texto) {
  const { targetNamespace, root, elementos } = analizarListaXsd(texto);
  const out = {};
  for (const [k, v] of elementos) out[k] = { requeridos: [...v.requeridos], declarados: [...v.declarados.keys()] };
  const rootDef = elementos.get(root);
  return { targetNamespace, root,
    requeridosRoot: rootDef ? [...rootDef.requeridos] : [],
    declaradosRoot: rootDef ? [...rootDef.declarados.keys()] : [],
    elementos: out,
    _mapa: elementos, // estructura completa por si se vuelve a revisar sin el texto
  };
}

/** Árbol del XML: nombre, atributos y hijos. */
export function parsearXml(xml) {
  const tokens = String(xml || '').replace(/<\?xml[^>]*\?>/, '').match(/<[^>]+>/g) || [];
  const raiz = { tag: '#doc', attrs: {}, hijos: [] };
  const pila = [raiz];
  for (const tag of tokens) {
    if (/^<!--|^<!\[CDATA\[|^<!/i.test(tag)) continue;
    if (esCierre(tag)) { if (pila.length > 1) pila.pop(); continue; }
    const nombre = localTag((/^<\s*([^\s/>]+)/.exec(tag) || [])[1] || '');
    const nodo = { tag: nombre, attrs: attrsDe(tag), hijos: [], completo: tag };
    pila[pila.length - 1].hijos.push(nodo);
    if (!esAuto(tag)) pila.push(nodo);
  }
  return raiz.hijos[0] || null;
}

const cumpleTipo = (valor, tipo) => {
  if (tipo === 'int' || tipo === 'integer') return /^-?\d+$/.test(valor);
  if (tipo === 'decimal') return /^-?\d+(\.\d+)?$/.test(valor);
  if (tipo === 'boolean') return /^(true|false|0|1)$/.test(valor);
  return true;
};

/** Revisión del XML contra el XSD analizado. */
export function revisarXml(xml, xsdTexto) {
  let xsd;
  if (typeof xsdTexto === 'string') xsd = analizarListaXsd(xsdTexto);
  else if (xsdTexto && xsdTexto.elementos instanceof Map) xsd = xsdTexto;
  else if (xsdTexto && xsdTexto._mapa instanceof Map) xsd = { targetNamespace: xsdTexto.targetNamespace, root: xsdTexto.root, elementos: xsdTexto._mapa };
  else xsd = analizarListaXsd(String(xsdTexto && xsdTexto.contenido ? xsdTexto.contenido : ''));
  const problemas = [];
  let revisados = 0;
  const raiz = parsearXml(xml);
  if (!raiz) return { ok: false, problemas: ['El XML no tiene elemento raíz'], revisados: 0, root: null, namespace: null };
  if (raiz.tag !== xsd.root) problemas.push(`El elemento raíz es <${raiz.tag}> y el XSD declara <${xsd.root}>`);
  const ns = /xmlns(?::[A-Za-z0-9]+)?\s*=\s*"([^"]+)"/.exec(String(xml))?.[1] || null;
  if (xsd.targetNamespace && !String(xml).includes(`"${xsd.targetNamespace}"`)) problemas.push(`El namespace del XML no es el del XSD (${xsd.targetNamespace})`);

  const revisarNodo = (nodo, esRaiz = false) => {
    if (!esRaiz) {
      revisados += 1;
      if (!xsd.elementos.has(nodo.tag)) problemas.push(`El elemento <${nodo.tag}> no existe en el XSD cargado`);
      else if (xsd.elementos.get(nodo.tag).patron && nodo.texto != null && !(new RegExp(`^(?:${xsd.elementos.get(nodo.tag).patron})$`).test(nodo.texto))) {
        problemas.push(`El contenido de <${nodo.tag}> no cumple el patrón del XSD`);
      }
    }
    const def = xsd.elementos.get(nodo.tag);
    if (def) {
      for (const req of def.requeridos) {
        if (!(req in nodo.attrs)) { problemas.push(`Falta el atributo obligatorio ${req} en <${nodo.tag}>`); revisados += 1; }
      }
      // Atributos: declarados, tipo, patrón y longitud
      for (const [a, valor] of Object.entries(nodo.attrs)) {
        if (a.startsWith('xmlns') || a.startsWith('xsi:')) continue;
        revisados += 1;
        const decl = def.declarados.get(a);
        if (!decl) { problemas.push(`El atributo ${a} no está declarado para <${nodo.tag}> en el XSD`); continue; }
        if (!cumpleTipo(valor, decl.type)) problemas.push(`El atributo ${a}="${valor}" de <${nodo.tag}> no es de tipo ${decl.type}`);
        if (decl.maxLength != null && String(valor).length > decl.maxLength) problemas.push(`El atributo ${a} de <${nodo.tag}> excede la longitud máxima ${decl.maxLength} (tiene ${String(valor).length})`);
        if (decl.patron && !(new RegExp(`^(?:${decl.patron})$`).test(String(valor)))) problemas.push(`El atributo ${a}="${valor}" de <${nodo.tag}> no cumple el patrón del XSD`);
      }
      // Cardinalidad de hijos declarados
      for (const [hijo, regla] of def.hijos) {
        const cuenta = nodo.hijos.filter((h) => h.tag === hijo).length;
        revisados += 1;
        if (cuenta < regla.min) problemas.push(`<${nodo.tag}> debe tener al menos ${regla.min} <${hijo}> y tiene ${cuenta}`);
        if (regla.max !== Infinity && cuenta > regla.max) problemas.push(`<${nodo.tag}> permite cuando mucho ${regla.max} <${hijo}> y tiene ${cuenta}`);
      }
    }
    for (const h of nodo.hijos) revisarNodo(h, false);
  };
  revisarNodo(raiz, true);
  return { ok: problemas.length === 0, problemas: [...new Set(problemas)].slice(0, 40), revisados, root: raiz.tag, namespace: ns };
}

export async function guardarXsd(db, { tipo, contenido, version, userId }) {
  if (!TIPOS.includes(tipo)) throw new Error(`Tipo no válido (${TIPOS.join(', ')})`);
  const xsd = analizarXsd(contenido); // falla si no es un XSD
  const texto = String(contenido);
  const sha = crypto.createHash('sha256').update(texto).digest('hex');
  await db.run('DELETE FROM ce_xsd WHERE tipo = ?', [tipo]);
  const id = await insert(db, 'ce_xsd', { tipo, version: version || null, content: texto, sha256: sha, bytes: texto.length, uploaded_by: userId || null, created_at: nowISO() });
  return { id, tipo, bytes: texto.length, sha256: sha, root: xsd.root, targetNamespace: xsd.targetNamespace, elementos: Object.keys(xsd.elementos).length };
}

export async function listarXsd(db) {
  return db.all('SELECT tipo, version, bytes, sha256, uploaded_by, created_at FROM ce_xsd ORDER BY tipo');
}

export async function validarContra(db, { tipo, xml }) {
  const row = await db.get('SELECT * FROM ce_xsd WHERE tipo = ?', [tipo]);
  if (!row) return { ok: false, cargado: false, problemas: [`No hay XSD cargado para ${tipo}`], revisados: 0 };
  const xsd = analizarListaXsd(row.content);
  return { cargado: true, sha256: row.sha256, xsdRoot: xsd.root, ...revisarXml(xml, xsd) };
}
