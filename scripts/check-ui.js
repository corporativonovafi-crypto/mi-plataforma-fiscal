/**
 * Verificación de contrato entre la interfaz y la API.
 *
 * No sustituye una prueba visual, pero detecta los errores que más rompen una
 * SPA: rutas que el cliente llama y el servidor no expone, vistas del menú sin
 * implementación, y selectores de elementos que no existen en el marcado.
 *
 *   node scripts/check-ui.js
 */

import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const appBase = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const appVistas = fs.readFileSync(path.join(root, 'public', 'vistas-plataforma.js'), 'utf8');
// Las pantallas nuevas viven en su propio módulo: se analizan igual.
const app = `${appBase}\n${appVistas}`;
const indexHtml = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const api = fs.readFileSync(path.join(root, 'src', 'api.js'), 'utf8');

const problems = [];
const warnings = [];

/* 1. Rutas del servidor ------------------------------------------------ */

const serverRoutes = new Set();
for (const m of api.matchAll(/companyRoute\('(get|post|put|patch|del)',\s*'([^']*)'/g)) {
  serverRoutes.add(`${m[1].toUpperCase()} /api/c/:cid${m[2]}`);
}
for (const m of api.matchAll(/router\.(get|post|put|patch|del)\('([^']*)'/g)) {
  serverRoutes.add(`${m[1].toUpperCase()} ${m[2]}`);
}
// Rutas del panel de plataforma: se registran con el helper admin().
for (const m of api.matchAll(/admin\('(get|post|put|patch|del)',\s*'([^']*)'/g)) {
  serverRoutes.add(`${m[1].toUpperCase()} /api/admin${m[2]}`);
}

/* 2. Rutas que llama el cliente ---------------------------------------- */

const clientCalls = [];
for (const m of app.matchAll(/api\(\s*[`'"](\/c\/\$\{[^}]+\}[^`'"]*|\/[a-z][^`'"]*)[`'"]/g)) {
  clientCalls.push(m[1]);
}
for (const m of app.matchAll(/cpath\(\s*[`'"]([^`'"]*)[`'"]/g)) {
  clientCalls.push(`/c/:cid${m[1]}`);
}
for (const m of app.matchAll(/download\(\s*cpath\(\s*[`'"]([^`'"]*)[`'"]/g)) {
  clientCalls.push(`/c/:cid${m[1]}`);
}

/** Convierte una ruta concreta en patrón con parámetros. */
function toPattern(route) {
  let r = route.replace(/\$\{[^}]+\}/g, ':x');
  r = r.split('?')[0];
  if (!r.startsWith('/api')) r = `/api${r}`;
  r = r.replace(/\.(txt|xlsx|pdf|csv|xml)$/g, '.$1');
  r = r.replace(/\/\d+/g, '/:x');
  r = r.replace(/\/(export)/g, '/$1');
  return r;
}

function matchesServer(route) {
  const p = toPattern(route);
  const methodPrefix = '';
  for (const sr of serverRoutes) {
    const [method, pattern] = sr.split(' ');
    const sp = pattern.replace(/:[A-Za-z0-9_]+/g, ':x');
    if (sp === p) return sr;
    // rutas con segmento opcional de formato
    if (sp.replace(/:x$/, ':x') === p) return sr;
  }
  // coincidencia por prefijo para rutas con comodines finales
  for (const sr of serverRoutes) {
    const [method, pattern] = sr.split(' ');
    const sp = pattern.replace(/:[A-Za-z0-9_]+/g, ':x');
    const base = sp.split(':x')[0];
    if (base.length > 6 && p.startsWith(base)) return sr;
  }
  return null;
}

const unique = [...new Set(clientCalls)];
for (const call of unique) {
  if (!matchesServer(call)) problems.push(`Ruta llamada por el cliente sin endpoint en el servidor: ${call}`);
}

/* 3. Vistas del menú ---------------------------------------------------- */

const menuIds = [...app.matchAll(/\['([a-z_0-9-]+)', '[^']+', '[^']+'\]/g)].map((m) => m[1]);
const viewIds = [...new Set([...app.matchAll(/VIEWS\.([a-z_0-9-]+)\s*=/g)].map((m) => m[1]))];
// Los esqueletos registran su vista en un ciclo (`for (const id of IDS_ESQUELETO)`),
// así que se leen de su conjunto y no de una asignación literal.
const bloqueEsq = (app.match(/const IDS_ESQUELETO = new Set\(\[([\s\S]*?)\]\)/g) || []).join(' ');
const idsEsqueleto = [...bloqueEsq.matchAll(/'([a-z_0-9-]+)'/g)].map((m) => m[1]);
for (const id of idsEsqueleto) if (!viewIds.includes(id)) viewIds.push(id);
for (const id of menuIds) if (!viewIds.includes(id)) problems.push(`Vista del menú sin implementación: ${id}`);
for (const id of viewIds) if (!menuIds.includes(id)) warnings.push(`Vista implementada fuera del menú: ${id}`);

/* 4. Selectores de elementos -------------------------------------------- */

// Todos los id definidos en cualquier cadena de la app, el HTML y los estilos.
const defined = new Set();
for (const m of app.matchAll(/id="([A-Za-z0-9_-]+)"/g)) defined.add(m[1]);
for (const m of app.matchAll(/<input[^>]*id="([A-Za-z0-9_-]+)"/g)) defined.add(m[1]);
for (const m of indexHtml.matchAll(/id="([A-Za-z0-9_-]+)"/g)) defined.add(m[1]);

const used = new Set();
for (const m of app.matchAll(/\$\('#([A-Za-z0-9_-]+)'/g)) used.add(m[1]);
for (const m of app.matchAll(/\$\$\('#([A-Za-z0-9_-]+)'/g)) used.add(m[1]);

for (const id of used) {
  if (!defined.has(id)) problems.push(`Selector #${id} usado pero no definido en el marcado`);
}

/* 4.b CSRF: toda escritura debe pasar por api() ------------------------- */

const usaCsrf = /X-CSRF-Token/.test(app) && /state\.csrf/.test(app);
if (!usaCsrf) problems.push('El cliente no envía X-CSRF-Token: toda escritura fallaría con 403');

// fetch() directo con método mutante = escritura sin CSRF.
const fetchMutante = [...app.matchAll(/fetch\([^;]{0,400}?method:\s*['"](POST|PUT|PATCH|DELETE)['"]/g)];
if (fetchMutante.length) {
  problems.push(`Hay ${fetchMutante.length} fetch() directo(s) con método mutante; deben usar api()`);
}

// Cada llamada api() con método mutante cuenta; se informa para la evidencia.
const llamadasMutantes = [...app.matchAll(/api\([^;]{0,300}?method:\s*['"](POST|PUT|PATCH|DELETE)['"]/g)].length;
const formData = [...app.matchAll(/uploadFiles\(/g)].length;

/* 5. Equilibrio de plantillas ------------------------------------------- */

const backticks = (app.match(/`/g) || []).length;
if (backticks % 2 !== 0) problems.push('Número impar de backticks: plantilla sin cerrar');

/* 6. Contadores informativos -------------------------------------------- */

const stats = {
  rutasServidor: serverRoutes.size,
  llamadasCliente: unique.length,
  vistasMenu: menuIds.length,
  vistasImplementadas: viewIds.length,
  idsDefinidos: defined.size,
  idsUsados: used.size,
  llamadasMutantes,
  cargasFormData: formData,
  lineasApp: appBase.split('\n').length,
  lineasVistasPlataforma: appVistas.split('\n').length,
};

console.log('Verificación de contrato UI ↔ API');
console.log(JSON.stringify(stats, null, 2));
if (warnings.length) {
  console.log('\nAvisos:');
  warnings.forEach((w) => console.log('  ·', w));
}
if (problems.length) {
  console.log(`\nPROBLEMAS (${problems.length}):`);
  problems.forEach((p) => console.log('  ✗', p));
  process.exit(1);
}
console.log('\nSin problemas de contrato.');
