/**
 * Aplicación de una sola página.
 *
 * La estructura (barra lateral, encabezado, barra de acciones y área de trabajo)
 * se construye UNA vez y no se vuelve a montar al navegar: sólo cambia el
 * contenido del área de trabajo. Es la regla de interfaz del proyecto.
 */

import { init as initPlataforma } from './vistas-plataforma.js';
import { init as initCaptura } from './captura-polizas.js';

const state = {
  user: null,
  companies: [],
  company: null,
  role: null,
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  view: 'dashboard',
  cache: {},
  // Token CSRF de la sesión: se envía en toda petición que modifica datos.
  csrf: null,
};

/* ------------------------------- Utilidades ------------------------------ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const money = (cents) => {
  const n = Number(cents || 0) / 100;
  return n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const num = (v) => Number(v || 0).toLocaleString('es-MX');
// Captura en pesos: se convierte a centavos enteros antes de enviar.
const aCentavos = (v) => Math.round(Number(String(v ?? '').replace(/[^0-9.-]/g, '') || 0) * 100);
const dateMX = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
};
const dtMX = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  // El contenedor puede no existir en pantallas de acceso: se crea al vuelo.
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.className = 'toasts';
    document.body.appendChild(host);
  }
  host.appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 7000 : 4000);
}

/* --------------------------------- API ---------------------------------- */

async function api(path, { method = 'GET', body, form, _reintento = false } = {}) {
  const mutante = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase());
  const opts = { method, headers: {}, credentials: 'same-origin' };
  // El token va también en las cargas FormData: sólo se omite el Content-Type,
  // nunca la cabecera CSRF.
  if (mutante && state.csrf) opts.headers['X-CSRF-Token'] = state.csrf;
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, opts);

  // Si el token caducó, se pide uno nuevo y se reintenta UNA vez.
  if (res.status === 403 && mutante && !_reintento) {
    try {
      const me = await fetch('/api/me', { credentials: 'same-origin' });
      if (me.ok) {
        const j = await me.json();
        state.csrf = j?.data?.csrf || state.csrf;
      }
    } catch {
      /* si /me falla, el reintento dará el error real */
    }
    return api(path, { method, body, form, _reintento: true });
  }

  if (res.status === 401) {
    state.user = null;
    renderLogin();
    throw new Error('Sesión expirada');
  }
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) {
    if (!res.ok) throw new Error(`Error ${res.status}`);
    return res;
  }
  const json = await res.json();
  if (!res.ok || json.ok === false) {
    const err = new Error(json.error || `Error ${res.status}`);
    err.details = json.details;
    err.status = res.status;
    throw err;
  }
  return json.data;
}

const cpath = (p) => `/c/${state.company.id}${p}`;

async function download(path, filename) {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {}
    toast(msg, 'err');
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revocar de inmediato cancelaba la descarga en algunos navegadores: el
  // objeto se libera cuando el navegador ya tomó el archivo.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* ------------------------------- Login ---------------------------------- */

function renderLogin() {
  document.body.innerHTML = `
  <div class="login-wrap">
    <form class="login-card" id="loginForm">
      <h1>Plataforma Contable</h1>
      <p class="sub">Contabilidad, CFDI, bancos y automatización mensual</p>
      <label for="email">Correo</label>
      <input id="email" type="email" autocomplete="username" required>
      <label for="password">Contraseña</label>
      <input id="password" type="password" autocomplete="current-password" required>
      <label style="display:flex;align-items:center;gap:6px;margin-top:12px;font-weight:400">
        <input type="checkbox" id="remember" style="width:auto"> Mantener sesión iniciada (30 días)
      </label>
      <button class="btn primary" type="submit">Entrar</button>
      <div class="login-error" id="loginError"></div>
      <div style="margin-top:12px;display:flex;justify-content:space-between;font-size:12px">
        <a href="#" id="linkOlvide" style="color:#16688f">Olvidé mi contraseña</a>
        <span class="muted">Acceso por invitación</span>
      </div>
      <div class="login-note">Acceso por sesión segura. La información se guarda en la base de datos del servidor, nunca en este navegador.</div>
    </form>
  </div>`;
  $('#linkOlvide').addEventListener('click', (e) => {
    e.preventDefault();
    PLAT.renderOlvide();
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginError').textContent = '';
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: { email: $('#email').value, password: $('#password').value, remember: $('#remember').checked },
      });
      state.user = data.user;
      state.companies = data.companies;
      state.csrf = data.csrf;
      if (!data.companies.length) {
        $('#loginError').textContent = 'El usuario no tiene empresas asignadas.';
        return;
      }
      await boot();
    } catch (err) {
      $('#loginError').textContent = err.message;
    }
  });
}

/* -------------------------------- Shell --------------------------------- */

const MENU = [
  ['clientes', 'Mis clientes', 'Empresa'],
  ['dashboard', 'Dashboard', 'Empresa'],
  ['empresas', 'Datos, periodos y cierre', 'Empresa'],
  ['catalogo', 'Catálogo de cuentas', 'Catálogos'],
  ['sat_catalogo', 'Código agrupador SAT', 'Catálogos'],
  ['terceros', 'Terceros (clientes y proveedores)', 'Catálogos'],
  ['centros', 'Centros de costos', 'Catálogos'],
  ['bancos_catalogo', 'Cuentas bancarias', 'Catálogos'],
  ['polizas', 'Pólizas', 'Movimientos'],
  ['captura', 'Capturar póliza', 'Movimientos'],
  ['mapeo', 'Mapeo de cuentas', 'Catálogos'],
  ['contabilizador', 'Contabilizador', 'Movimientos'],
  ['provisiones', 'Provisiones', 'Movimientos'],
  ['conciliacion', 'Conciliación bancaria', 'Movimientos'],
  ['cfdi', 'CFDI', 'Documentos'],
  ['visor', 'Visor de CFDI', 'Documentos'],
  ['cumplimiento', 'Cumplimiento', 'Impuestos'],
  ['expediente', 'Expediente mensual', 'Impuestos'],
  ['sat', 'Descarga SAT', 'Documentos'],
  ['bancos', 'Estados de cuenta', 'Documentos'],
  ['reportes', 'Balanza', 'Reportes'],
  ['auxiliares', 'Auxiliares', 'Reportes'],
  ['diario', 'Libro diario', 'Reportes'],
  ['mayor', 'Libro mayor', 'Reportes'],
  ['financieros', 'Estados financieros', 'Reportes'],
  ['antiguedad', 'Antigüedad de saldos', 'Reportes'],
  ['ivaef', 'IVA en flujo de efectivo', 'Impuestos'],
  ['moneda', 'Moneda extranjera', 'Fiscal'],
  ['pagospro', 'Pagos provisionales ISR', 'Fiscal'],
  ['ce', 'Contabilidad electrónica', 'Fiscal'],
  ['diot', 'DIOT', 'Fiscal'],
  ['herramientas', 'Importar y exportar', 'Herramientas'],
  ['respaldos', 'Respaldos', 'Herramientas'],
  ['ia', 'Asistente contable IA', 'Herramientas'],
  ['iacontable', 'Contabilizar por instrucciones', 'Herramientas'],
  ['admin', 'Usuarios y bitácora', 'Administración'],
  ['indices', 'Índices oficiales', 'Administración'],
  ['leyes', 'Leyes fiscales', 'Administración'],
  ['plataforma', 'Plataforma', 'Administración'],
  // Esqueletos: aparecen en el menú con «Próximamente». Describen lo que harán,
  // no guardan ni calculan nada y sus rutas responden 501 (docs/MAPA_PRODUCTO.md).
  ['depreciacion', 'Depreciación de activos', 'Fiscal'],
  ['perdidas', 'Pérdidas fiscales', 'Fiscal'],
  ['saldosfavor', 'Saldos a favor', 'Fiscal'],
  ['cufin', 'CUFIN y CUCA', 'Fiscal'],
  ['isn', 'Impuesto sobre nómina', 'Fiscal'],
  ['ema', 'Emisiones EMA y EBA', 'Fiscal'],
  ['pld', 'Actividades vulnerables', 'PLD'],
  ['nomina_trabajadores', 'Trabajadores y expediente', 'Nómina'],
  ['nomina_altas', 'Altas, bajas y salario', 'Nómina'],
  ['nomina_contratos', 'Contratos', 'Nómina'],
  ['nomina_firmada', 'Nómina firmada', 'Nómina'],
  ['nomina_finiquitos', 'Finiquitos', 'Nómina'],
  ['nomina_creditos', 'Créditos Fonacot e Infonavit', 'Nómina'],
  ['nomina_incapacidades', 'Incapacidades', 'Nómina'],
  ['nomina_polizas', 'Pólizas de nómina y cruces', 'Nómina'],
  ['fac_emitir', 'Emitir CFDI 4.0', 'Facturación'],
  ['fac_cancelar', 'Cancelación de CFDI', 'Facturación'],
  ['fac_catalogos', 'Catálogos del SAT', 'Facturación'],
  ['fac_csd', 'CSD por empresa', 'Facturación'],
  ['fac_correo', 'Envío por correo', 'Facturación'],
];

/**
 * Menú en secciones plegables. Sólo hay una sección abierta a la vez: con 28
 * entradas el menú no cabe desplegado en 1280x720 sin desplazarse, y la
 * estructura fija prohíbe que el armazón se mueva.
 */
// Entradas que sólo ve el superadministrador de la plataforma.
const SUPERADMIN_ONLY = new Set(['plataforma', 'leyes']);
const menuPara = (user) => MENU.filter(([id]) => !SUPERADMIN_ONLY.has(id) || user?.is_superadmin);

function renderMenu(menuVisible = MENU) {
  const grupos = [];
  for (const [id, label, g] of menuVisible) {
    let actual = grupos.find((x) => x.g === g);
    if (!actual) { actual = { g, items: [] }; grupos.push(actual); }
    actual.items.push([id, label]);
  }
  const delVista = (menuVisible.find((x) => x[0] === state.view) || [])[2];
  const abierto = state.navOpen || delVista || grupos[0]?.g;
  let n = 0;
  $('#nav').innerHTML = grupos.map(({ g, items }) => {
    const open = g === abierto;
    const botones = items.map(([id, label]) => {
      n += 1;
      const pronto = IDS_ESQUELETO.has(id) ? '<span class="soon">Próximamente</span>' : '';
      return `<button data-view="${id}"${state.view === id ? ' class="active"' : ''}><span class="idx">${String(n).padStart(2, '0')}</span><span>${esc(label)}</span>${pronto}</button>`;
    }).join('');
    return `<div class="nav-group" data-group="${esc(g)}">
      <button class="nav-group-head" data-toggle="${esc(g)}" aria-expanded="${open}"><span>${esc(g)}</span><span class="chev">${open ? '▾' : '▸'}</span></button>
      <div class="nav-group-body"${open ? '' : ' hidden'}>${botones}</div>
    </div>`;
  }).join('');
  $$('#nav button[data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  $$('#nav .nav-group-head').forEach((b) => b.addEventListener('click', () => {
    state.navOpen = state.navOpen === b.dataset.toggle ? null : b.dataset.toggle;
    renderMenu(menuVisible);
  }));
}

/** Abre la sección que contiene la vista (navegación por enlaces y buscador). */
function abrirGrupoDe(view) {
  const g = (MENU.find((x) => x[0] === view) || [])[2];
  if (!g) return;
  const body = document.querySelector(`#nav .nav-group[data-group="${CSS.escape(g)}"] .nav-group-body`);
  if (!body || !body.hidden) return;
  state.navOpen = g;
  renderMenu(menuPara(state.user));
}

function renderShell() {
  document.body.innerHTML = `
  <div class="shell">
    <div class="brand">
      <div class="logo">PC</div>
      <div class="name">PLATAFORMA CONTABLE<small>ERP CONTABLE FISCAL</small></div>
    </div>
    <header class="topbar">
      <input id="companySearch" placeholder="Buscar RFC…" autocomplete="off" title="Buscar RFC o razón social" style="width:118px">
      <select id="companySel" title="Empresa"></select>
      <span class="rfc" id="rfcTag"></span>
      <div class="spacer"></div>
      <div class="row-gap">
        <select id="monthSel">${MESES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select>
        <select id="yearSel">${[state.year - 1, state.year, state.year + 1].map((y) => `<option value="${y}">${y}</option>`).join('')}</select>
      </div>
      <div class="search-box">
        <input id="globalSearch" placeholder="Buscar UUID, RFC, póliza, cuenta…" autocomplete="off">
        <div class="search-results" id="searchResults" hidden></div>
      </div>
      <button class="btn sm" id="userBtn" title="Cerrar sesión"></button>
    </header>
    <div class="toasts" id="toasts"></div>
    <nav class="nav" id="nav"></nav>
    <div class="work" id="work">
      <div class="view">
        <div class="view-head" id="viewHead"></div>
        <div class="actionbar" id="actionbar"></div>
        <div class="content" id="content"></div>
      </div>
      <aside class="aside" id="aside" hidden></aside>
    </div>
  </div>`;

  // Selector de RFC: siempre visible, con búsqueda y memoria del último usado.
  const pintarSelector = (q = '') => {
    const texto = String(q || '').toLowerCase();
    const lista = state.companies.filter((c) => !texto || c.legal_name.toLowerCase().includes(texto) || c.rfc.toLowerCase().includes(texto));
    $('#companySel').innerHTML = lista.map((c) => `<option value="${c.id}">${esc(c.rfc)} · ${esc(c.legal_name)}</option>`).join('');
    if (state.company && lista.some((c) => String(c.id) === String(state.company.id))) $('#companySel').value = state.company.id;
  };
  pintarSelector();
  $('#companySearch').value = '';
  $('#companySearch').addEventListener('input', (e) => pintarSelector(e.target.value));
  $('#companySel').addEventListener('change', async (e) => {
    state.company = state.companies.find((c) => String(c.id) === e.target.value);
    if (!state.company) return;
    state.cache = {};
    $('#rfcTag').textContent = state.company.rfc;
    localStorage.setItem(`ultimoRfc:${state.user?.id || ''}`, state.company.rfc);
    await go(state.view);
  });
  $('#monthSel').value = state.month;
  $('#yearSel').value = state.year;
  $('#monthSel').addEventListener('change', async (e) => {
    state.month = Number(e.target.value);
    await go(state.view);
  });
  $('#yearSel').addEventListener('change', async (e) => {
    state.year = Number(e.target.value);
    await go(state.view);
  });
  $('#userBtn').innerHTML = `<span class="u-name" title="${esc(state.user.name)}">${esc(state.user.name)}</span><span class="u-exit"> · Salir</span>`;
  $('#userBtn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    state.user = null;
    renderLogin();
  });
  $('#rfcTag').textContent = state.company.rfc;

  const menuVisible = menuPara(state.user);
  renderMenu(menuVisible);

  const search = $('#globalSearch');
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    const q = search.value.trim();
    if (q.length < 2) {
      $('#searchResults').hidden = true;
      return;
    }
    timer = setTimeout(async () => {
      try {
        const { results } = await api(cpath(`/search?q=${encodeURIComponent(q)}`));
        const box = $('#searchResults');
        box.innerHTML = results.length
          ? results.map((r) => `<div data-kind="${r.kind}" data-id="${r.id}"><span class="kind">${r.kind}</span>${esc(r.label)}</div>`).join('')
          : '<div class="muted">Sin resultados</div>';
        box.hidden = false;
        $$('#searchResults div[data-kind]').forEach((el) =>
          el.addEventListener('click', () => {
            box.hidden = true;
            openSearchResult(el.dataset.kind, Number(el.dataset.id));
          }),
        );
      } catch (e) {
        toast(e.message, 'err');
      }
    }, 260);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-box')) $('#searchResults').hidden = true;
  });
}

/* ------------------------------ Navegación ------------------------------ */

async function go(view) {
  state.view = view;
  abrirGrupoDe(view);
  $$('#nav button[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#aside').hidden = true;
  $('#work').classList.remove('has-panel');
  await VIEWS[view].render();
}

async function openSearchResult(kind, id) {
  if (kind === 'cfdi') {
    await go('cfdi');
    return openCfdi(id);
  }
  if (kind === 'transaction') {
    await go('contabilizador');
    return selectTransaction(id);
  }
  if (kind === 'poliza') {
    await go('polizas');
    return openPoliza(id);
  }
  if (kind === 'account') {
    await go('auxiliares');
    if (typeof loadAuxiliar === 'function') {
      $('#auxAccount').value = id;
      return loadAuxiliar();
    }
    return null;
  }
}

/* ------------------------------- Tablas --------------------------------- */

function table({ columns, rows, onRow, empty = 'Sin registros', footer, rowClass }) {
  const head = `<thead><tr>${columns
    .map((c) => `<th class="${c.num ? 'num' : ''}" style="${c.width ? `width:${c.width}` : ''}">${esc(c.header)}</th>`)
    .join('')}</tr></thead>`;
  if (!rows.length) {
    return `<div class="table-wrap">${head ? '' : ''}<div class="empty">${esc(empty)}</div></div>`;
  }
  const body = rows
    .map(
      (r, i) =>
        `<tr data-i="${i}" class="${rowClass ? rowClass(r) : ''}">${columns
          .map((c) => `<td class="${c.num ? 'num' : ''} ${c.mono ? 'mono' : ''}">${c.render ? c.render(r) : esc(r[c.key])}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  const foot = footer ? `<tfoot><tr>${columns.map((c, i) => `<td class="${c.num ? 'num' : ''}">${footer[i] ?? ''}</td>`).join('')}</tr></tfoot>` : '';
  return `<div class="table-wrap"><div class="table-scroll"><table class="grid">${head}<tbody>${body}</tbody>${foot}</table></div></div>`;
}

function bindTable(container, onClick) {
  $$('tbody tr', container).forEach((tr) =>
    tr.addEventListener('click', () => {
      $$('tbody tr', container).forEach((x) => x.classList.remove('selected'));
      tr.classList.add('selected');
      onClick(Number(tr.dataset.i));
    }),
  );
}

const badge = (text, kind = 'mute') => `<span class="badge ${kind}">${esc(text)}</span>`;

function estadoBadge(e) {
  const map = {
    sin_contabilizar: ['Sin contabilizar', 'warn'],
    pendiente_asociacion: ['Pendiente de asociación', 'warn'],
    asociada: ['Asociada', 'info'],
    contabilizada: ['Contabilizada', 'ok'],
    parcial: ['Parcialmente relacionada', 'info'],
    cancelada: ['Cancelada', 'bad'],
    duplicada: ['Duplicada', 'bad'],
    vigente: ['Vigente', 'ok'],
    pagada: ['Pagada', 'ok'],
    pendiente: ['Pendiente', 'warn'],
  };
  const [t, k] = map[e] || [e, 'mute'];
  return badge(t, k);
}

function polizaBadge(s) {
  const map = { borrador: 'mute', pendiente_revision: 'warn', autorizada: 'info', contabilizada: 'ok', cancelada: 'bad' };
  return badge(String(s).replace('_', ' '), map[s] || 'mute');
}

function setHead(title, hint) {
  $('#viewHead').innerHTML = `<div class="title"><h2>${esc(title)}</h2><span class="hint">${esc(hint || '')}</span></div><div class="filters" id="filters"></div>`;
}

function setActions(html) {
  $('#actionbar').innerHTML = html;
}


/* --------------------------- Fechas DD/MM/AAAA -------------------------- */
/** ISO (aaaa-mm-dd) -> texto visible dd/mm/aaaa. */
const fechaVisible = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};
/** dd/mm/aaaa -> ISO, sólo si la fecha existe. */
const fechaISO = (txt) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(txt || ''));
  if (!m) return null;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const fecha = new Date(Date.UTC(a, mes - 1, d));
  if (fecha.getUTCFullYear() !== a || fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== d) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
};

/**
 * Sustituye cada input[type=date] por un campo con máscara DD/MM/AAAA, sin
 * depender del idioma del navegador. El input original queda oculto y conserva
 * el valor ISO, de modo que el resto del código sigue leyendo `.value`.
 */
function enhanceDates(root = document) {
  root.querySelectorAll('input[type="date"]').forEach((orig) => {
    if (orig.dataset.mxDate === '1') return;
    orig.dataset.mxDate = '1';
    const txt = document.createElement('input');
    txt.type = 'text';
    txt.inputMode = 'numeric';
    txt.autocomplete = 'off';
    txt.placeholder = 'DD/MM/AAAA';
    txt.maxLength = 10;
    txt.className = 'date-mx';
    txt.style.width = '116px';
    txt.value = fechaVisible(orig.value);
    orig.type = 'hidden';
    orig.parentNode.insertBefore(txt, orig.nextSibling);
    txt.addEventListener('input', () => {
      const d = txt.value.replace(/\D/g, '').slice(0, 8);
      txt.value = [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('/');
      const iso = fechaISO(txt.value);
      if (iso) {
        orig.value = iso;
        orig.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  });
}

function setContent(html) {
  $('#content').innerHTML = html;
  enhanceDates($('#content'));
}

function setAside(html) {
  const aside = $('#aside');
  if (!html) {
    aside.innerHTML = '';
    aside.hidden = true;
    $('#work').classList.remove('has-panel');
    return;
  }
  aside.innerHTML = `<button class="aside-close" id="asideClose" title="Ocultar panel">✕</button>${html}`;
  aside.hidden = false;
  $('#work').classList.add('has-panel');
  enhanceDates(aside);
  document.getElementById('asideClose')?.addEventListener('click', () => {
    aside.hidden = true;
    $('#work').classList.remove('has-panel');
  });
}

function periodLabel() {
  return `${MESES[state.month - 1]} ${state.year}`;
}

/* -------------------------------- Modales -------------------------------- */

function modal({ title, body, footer, wide = false }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${wide ? '' : 'sm'}">
    <header><h3>${esc(title)}</h3><button class="btn ghost sm" data-close>✕</button></header>
    <div class="body">${body}</div>
    ${footer ? `<footer>${footer}</footer>` : ''}
  </div>`;
  document.body.appendChild(bg);
  enhanceDates(bg);
  bg.addEventListener('click', (e) => {
    if (e.target === bg || e.target.hasAttribute('data-close')) bg.remove();
  });
  return bg;
}

function confirmarHtml(title, html, { okText = 'Eliminar', danger = true } = {}) {
  return new Promise((resolve) => {
    const bg = modal({
      title,
      body: html,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="okHtml">${esc(okText)}</button>`,
    });
    let fin = false;
    $('#okHtml', bg).addEventListener('click', () => { fin = true; bg.remove(); resolve(true); });
    bg.addEventListener('click', (e) => {
      if (!fin && (e.target === bg || e.target.hasAttribute('data-close'))) { fin = true; resolve(false); }
    });
  });
}

function infoHtml(title, html) {
  return new Promise((resolve) => {
    const bg = modal({ title, body: html, footer: '<button class="btn" data-close>Cerrar</button>' });
    bg.addEventListener('click', (e) => {
      if (e.target === bg || e.target.hasAttribute('data-close')) resolve(false);
    });
  });
}

function confirmDialog(message, { danger = false, okText = 'Confirmar' } = {}) {
  return new Promise((resolve) => {
    const bg = modal({
      title: 'Confirmar',
      body: `<p style="margin:0;line-height:1.6">${esc(message)}</p>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="okBtn">${esc(okText)}</button>`,
    });
    $('#okBtn', bg).addEventListener('click', () => {
      bg.remove();
      resolve(true);
    });
    bg.addEventListener('click', (e) => {
      if (e.target === bg || e.target.hasAttribute('data-close')) resolve(false);
    });
  });
}

/* ----------------------------------- Fin parte 1 ------------------------ */

/* ------------------------------ Utilidades UI ---------------------------- */

function pickFile({ accept = '', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.addEventListener('change', () => resolve([...(input.files || [])]));
    input.click();
  });
}

const LIMITE_DIRECTO = 4.5 * 1024 * 1024;

/**
 * Sube archivos. Los que pasan de 4.5 MB (límite del cuerpo en Vercel) van
 * directo al almacén con URL firmada y se envían como clave; el resto usa el
 * formulario normal. Si el almacén no puede firmar, se intenta la carga normal
 * y el servidor dirá exactamente por qué falla.
 */
async function uploadFiles(path, files, fields = {}) {
  const form = new FormData();
  const claves = [];
  let motivo = '';
  for (const f of files) {
    if (f.size > LIMITE_DIRECTO) {
      const cid = state.company?.id;
      try {
        const p = await api(`/c/${cid}/files/presign`, { method: 'POST', body: { name: f.name, size: f.size, mime: f.type } });
        if (p.directa) {
          const put = await fetch(p.url, { method: p.method, headers: p.headers, body: f });
          if (!put.ok) throw new Error(`el almacén rechazó la carga (${put.status})`);
          await api(`/c/${cid}/files/register`, { method: 'POST', body: { key: p.key, name: f.name, mime: f.type, size: f.size } });
          claves.push(p.key);
          continue;
        }
        motivo = p.motivo || 'el almacén no está configurado para firmar';
      } catch (e) {
        motivo = e.message;
      }
    }
    form.append('files', f);
  }
  if (claves.length) form.append('keys', JSON.stringify(claves));
  if (motivo && !claves.length) {
    toast(`${files.filter((f) => f.size > LIMITE_DIRECTO).length} archivo(s) grande(s) no se pudieron subir directo: ${motivo}`, 'error');
  }
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return api(path, { method: 'POST', form });
}

/** Etiquetas cortas del estado del movimiento (cabecera del panel A). */
const ETIQUETA_TX = {
  sin_contabilizar: 'Sin contab.',
  pendiente_identificacion: 'Pendiente',
  identificado: 'Identificado',
  asociado_cfdi: 'Asociado CFDI',
  asociado_poliza: 'Con póliza',
  conciliado: 'Conciliado',
};

const puedeEliminar = () => ['admin', 'contador'].includes(state.role);

const VIEWS = {};

/* ------------------------------- Dashboard ------------------------------- */

VIEWS.dashboard = {
  async render() {
    setHead('Dashboard', `${periodLabel()} · resumen operativo`);
    setActions(`<button class="btn primary" id="btnProcesar">▶ PROCESAR CONTABILIDAD DEL MES</button>
      <button class="btn" id="btnSubirEstado">Subir estado de cuenta</button>
      <button class="btn" id="btnSubirCfdi">Cargar CFDI</button>
      <span class="sep"></span>
      <button class="btn" id="btnIA">Preguntar a la IA</button>`);
    setAside('');
    const d = await api(cpath(`/dashboard?year=${state.year}&month=${state.month}`));
    // Alertas al iniciar sesión: sellos, opiniones, buzón, PLD, conciliación y expediente.
    let alertas = [];
    try { alertas = await api(cpath('/alertas')); } catch { alertas = []; }
    if (alertas.length) {
      const panel = document.createElement('div');
      panel.className = 'panel-block';
      panel.innerHTML = `<div class="head"><h3>Alertas de ${esc(state.company.rfc)}</h3><span class="badge ${alertas.some((a) => a.tipo === 'error') ? 'danger' : 'warn'}">${alertas.length}</span></div>
        <div class="body"><ul class="bullets">${alertas.map((a) => `<li><span class="badge ${a.tipo === 'error' ? 'danger' : 'warn'}">${a.tipo === 'error' ? 'urgente' : 'aviso'}</span> ${esc(a.texto)}${a.detalle ? ` · <span class="muted">${esc(a.detalle)}</span>` : ''}</li>`).join('')}</ul></div>`;
      const cont = $('#content');
      if (cont) cont.parentNode.insertBefore(panel, cont);
    }
    const cards = [
      ['CFDI del periodo', num(d.cfdis), `${num(d.sinContabilizar)} sin contabilizar`, d.sinContabilizar ? 'alert' : ''],
      ['Movimientos bancarios', num(d.movimientos), `${num(d.sinPoliza)} sin póliza`, d.sinPoliza ? 'alert' : 'good'],
      ['Pólizas', num(d.polizas), `${num(d.borradores)} en borrador`, d.borradores ? 'alert' : ''],
      ['Balanza', money(d.balanza.cargos), d.balanza.cuadra ? 'Cargos = abonos' : 'Descuadrada', d.balanza.cuadra ? 'good' : 'bad'],
    ];
    setContent(`
      <div class="cards">${cards
        .map(([l, v, s, cls]) => `<div class="card ${cls}"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="sub">${esc(s)}</div></div>`)
        .join('')}</div>
      <div class="split">
        <div class="panel-block"><h4>Últimos CFDI</h4><div class="body">${
          d.ultimosCfdi.length
            ? `<table class="grid"><thead><tr><th>Fecha</th><th>Tercero</th><th class="num">Total</th></tr></thead><tbody>${d.ultimosCfdi
                .map((c) => `<tr><td class="nowrap">${dateMX(c.fecha)}</td><td>${esc(c.nombre_emisor)}</td><td class="num">${money(c.total)}</td></tr>`)
                .join('')}</tbody></table>`
            : '<div class="empty">Sin CFDI registrados</div>'
        }</div></div>
        <div class="panel-block"><h4>Últimas pólizas</h4><div class="body">${
          d.ultimasPolizas.length
            ? `<table class="grid"><thead><tr><th>Póliza</th><th>Concepto</th><th class="num">Importe</th><th>Estado</th></tr></thead><tbody>${d.ultimasPolizas
                .map((p) => `<tr><td class="mono">${p.type}-${p.number}</td><td>${esc(String(p.concept).slice(0, 40))}</td><td class="num">${money(p.total_debit)}</td><td>${polizaBadge(p.status)}</td></tr>`)
                .join('')}</tbody></table>`
            : '<div class="empty">Sin pólizas en el periodo</div>'
        }</div></div>
      </div>`);
    $('#btnProcesar').addEventListener('click', runMonthly);
    $('#btnSubirEstado').addEventListener('click', () => go('bancos'));
    $('#btnSubirCfdi').addEventListener('click', () => go('cfdi'));
    $('#btnIA').addEventListener('click', () => go('ia'));
  },
};

async function runMonthly() {
  const ok = await confirmDialog(
    `Se procesará ${periodLabel()}: provisiones desde CFDI, asociación de movimientos, pólizas y balanza. Las pólizas quedan contabilizadas y son reversibles. ¿Continuar?`,
    { okText: 'Procesar' },
  );
  if (!ok) return;
  try {
    toast('Procesando…');
    const r = await api(cpath('/process-month'), { method: 'POST', body: { year: state.year, month: state.month } });
    const rows = r.steps.map((s) => [s.n, s.name, s.status, s.detail]);
    const bg = modal({
      title: `Resultado del proceso · ${r.periodo}`,
      wide: true,
      body: `
        <div class="cards" style="margin-bottom:12px">
          <div class="card good"><div class="label">Movimientos</div><div class="value">${num(r.resumen.movimientos)}</div></div>
          <div class="card"><div class="label">Asociados</div><div class="value">${num(r.resumen.asociados)}</div></div>
          <div class="card"><div class="label">Contabilizados</div><div class="value">${num(r.resumen.contabilizados)}</div></div>
          <div class="card ${r.resumen.balanza.cuadra ? 'good' : 'bad'}"><div class="label">Balanza</div><div class="value">${r.resumen.balanza.cuadra ? 'CUADRA' : 'DESCUADRE'}</div></div>
        </div>
        <table class="grid"><thead><tr><th>#</th><th>Paso</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>${rows
          .map((x) => `<tr><td>${x[0]}</td><td>${esc(x[1])}</td><td>${badge(x[2], x[2] === 'ok' ? 'ok' : x[2] === 'error' ? 'bad' : x[2] === 'pendiente' ? 'warn' : 'info')}</td><td>${esc(x[3])}</td></tr>`)
          .join('')}</tbody></table>
        ${
          r.pending.length
            ? `<div class="section-title">Requiere su atención</div><ul class="reasons">${r.pending.map((p) => `<li>${esc(p.mensaje)}</li>`).join('')}</ul>`
            : '<p class="muted">Sin pendientes.</p>'
        }`,
      footer: '<button class="btn" data-close>Cerrar</button>',
    });
    bg.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-close')) go('dashboard');
    });
  } catch (e) {
    toast(e.message, 'err');
  }
}

/* --------------------------- Empresas y periodos ------------------------- */

VIEWS.empresas = {
  async render() {
    setHead('Empresas y periodos', 'Alta de empresa, apertura y cierre de periodos');
    setActions(`<button class="btn" id="btnCierre">Cierre del ejercicio</button>
      <button class="btn primary" id="btnNueva">Nueva empresa</button>
      <button class="btn" id="btnRefresh">Actualizar</button>`);
    setAside('');
    const [periods, users] = await Promise.all([api(cpath('/periods')), api(cpath('/users')).catch(() => [])]);
    const c = state.company;
    setContent(`
      <div class="panel-block"><h4>Empresa activa</h4><div class="body">
        <div class="form-grid">
          <div><label>Razón social</label><div><strong>${esc(c.legal_name)}</strong></div></div>
          <div><label>RFC</label><div class="mono">${esc(c.rfc)}</div></div>
          <div><label>Régimen fiscal</label><div>${esc(c.tax_regime)}</div></div>
          <div><label>Moneda / ejercicio</label><div>${esc(c.currency)} · ${c.fiscal_year}</div></div>
        </div>
        ${c.is_demo ? '<p class="muted" style="margin-top:10px">Empresa de demostración con datos ficticios.</p>' : ''}
      </div></div>
      <div class="split">
        <div class="panel-block"><h4>Periodos contables</h4><div class="body" style="padding:0">
          ${table({
            columns: [
              { header: 'Periodo', render: (p) => `${MESES[p.month - 1]} ${p.year}` },
              { header: 'Estado', render: (p) => badge(p.status, p.status === 'abierto' ? 'ok' : p.status === 'cerrado' ? 'warn' : 'bad') },
              { header: 'Cierre', render: (p) => (p.closed_at ? dtMX(p.closed_at) : '—') },
              { header: '', render: (p) => `<button class="btn sm" data-pid="${p.id}" data-status="${p.status === 'abierto' ? 'cerrado' : 'abierto'}">${p.status === 'abierto' ? 'Cerrar' : 'Reabrir'}</button>` },
            ],
            rows: periods,
            empty: 'Sin periodos',
          })}
        </div></div>
        <div class="panel-block"><h4>Usuarios de la empresa</h4><div class="body" style="padding:0">
          ${table({
            columns: [
              { header: 'Nombre', key: 'name' },
              { header: 'Correo', key: 'email' },
              { header: 'Rol', render: (u) => badge(u.role, 'info') },
            ],
            rows: users,
            empty: 'Sin usuarios',
          })}
        </div></div>
      </div>`);
    $$('#content [data-pid]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api(cpath(`/periods/${b.dataset.pid}/status`), { method: 'POST', body: { status: b.dataset.status, force: true } });
          toast('Periodo actualizado', 'ok');
          VIEWS.empresas.render();
        } catch (e) {
          toast(e.message, 'err');
        }
      }),
    );
    $('#btnRefresh').addEventListener('click', () => VIEWS.empresas.render());
    $('#btnCierre').addEventListener('click', cierreWizard);
    $('#btnNueva').addEventListener('click', newCompanyModal);
  },
};

/**
 * Asistente de migración: cuatro pasos independientes y verificables.
 * Ninguno escribe a medias: la balanza se valida antes de crear la apertura.
 */
/**
 * Cierre del ejercicio: valida, muestra la vista previa y sólo entonces cierra.
 * Reabrir exige motivo y queda en bitácora.
 */
async function cierreWizard() {
  const year = Number(prompt('Ejercicio a cerrar (AAAA):', String(new Date().getFullYear() - 1)) || 0);
  if (!year) return;
  const bg = modal({ title: `Cierre del ejercicio ${year}`, body: '<div class="muted">Validando…</div>', footer: '<button class="btn" data-close>Cerrar</button>' });
  const cont = $('.modal-body', bg) || bg;
  try {
    const [v, prev, estado] = await Promise.all([
      api(cpath(`/cierre/${year}/validar`)),
      api(cpath(`/cierre/${year}/preview`)),
      api(cpath(`/cierre/${year}`)),
    ]);
    const filas = prev.lines.map((l) => `<tr><td class="mono">${esc(l.code)}</td><td>${esc(l.name || '')}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td></tr>`).join('');
    cont.innerHTML = `
      <p class="badge warn">Papel de trabajo: el contador revisa y confirma. No es una declaración.</p>
      ${estado.cerrado
        ? `<p>El ejercicio ya está cerrado. Cierre: ${estado.polizaCierre ? `${estado.polizaCierre.type}-${estado.polizaCierre.number} (${estado.polizaCierre.status})` : '—'} · Apertura: ${estado.polizaApertura ? `${estado.polizaApertura.type}-${estado.polizaApertura.number}` : '—'}</p>`
        : ''}
      <h4>Validaciones</h4>
      ${v.ok ? '<p class="badge ok">Sin impedimentos</p>' : `<ul>${v.problemas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`}
      <h4>Resultado del ejercicio</h4>
      <p class="mono">${money(Math.abs(prev.resultado))} · ${prev.tipo}</p>
      <h4>Vista previa de la póliza de cierre</h4>
      <div class="table-wrap"><table class="grid"><thead><tr><th>Cuenta</th><th>Nombre</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>${filas}</tbody></table></div>
      ${v.ok && !estado.cerrado ? '<div style="margin-top:12px"><button class="btn primary" id="btnCerrarEj">Cerrar el ejercicio</button></div>' : ''}
      ${estado.cerrado && puedeEliminar() ? '<div style="margin-top:12px"><label>Motivo de reapertura</label><input id="motivoRea" style="width:100%" placeholder="Mínimo 10 caracteres"><button class="btn danger" id="btnReabrir" style="margin-top:6px">Reabrir ejercicio</button></div>' : ''}`;

    $('#btnCerrarEj', bg)?.addEventListener('click', async () => {
      const ok = await confirmarHtml('Cerrar ejercicio', `<p>Se generará la póliza de cierre ${year} y la apertura ${year + 1}, y se bloquearán los 13 periodos.</p><p class="muted">Es reversible con contra-póliza y reapertura.</p>`, { okText: 'Cerrar ejercicio' });
      if (!ok) return;
      try {
        const r = await api(cpath(`/cierre/${year}`), { method: 'POST', body: {} });
        toast(`Cierre generado: póliza ${r.cierre} · apertura ${r.apertura}`, 'ok');
        bg.remove();
      } catch (e) { toast(e.message, 'err'); }
    });

    $('#btnReabrir', bg)?.addEventListener('click', async () => {
      try {
        await api(cpath(`/cierre/${year}/reabrir`), { method: 'POST', body: { motivo: $('#motivoRea', bg).value } });
        toast('Ejercicio reabierto', 'ok');
        bg.remove();
      } catch (e) { toast(e.message, 'err'); }
    });
  } catch (e) {
    cont.innerHTML = `<p class="badge danger">${esc(e.message)}</p>`;
  }
}

function migrarWizard() {
  const bg = modal({
    title: 'Migrar desde CONTPAQi',
    body: `
      <p class="muted" style="margin-top:0">El detalle de qué reporte exportar en CONTPAQi está en <span class="mono">docs/MIGRACION_CONTPAQI.md</span>.</p>
      <div class="stack">
        <div class="panel-block" style="padding:10px"><strong>1. Catálogo de cuentas</strong>
          <p class="muted">Cuentas → Exportar (Excel o TXT). Se conservan códigos y agrupadores.</p>
          <input type="file" id="mgCat" accept=".xlsx,.csv,.txt">
          <button class="btn" id="mgCatBtn">Importar catálogo</button>
          <div class="muted mono" id="mgCatRes"></div>
        </div>
        <div class="panel-block" style="padding:10px"><strong>2. Saldos iniciales</strong>
          <p class="muted">Balanza de comprobación al cierre. Si no cuadra, se detiene y muestra la diferencia.</p>
          <input type="file" id="mgBal" accept=".xlsx,.csv,.txt">
          <button class="btn" id="mgBalBtn">Generar póliza de apertura</button>
          <div class="muted mono" id="mgBalRes"></div>
        </div>
        <div class="panel-block" style="padding:10px"><strong>3. Pólizas históricas (opcional)</strong>
          <p class="muted">TXT de pólizas del ejercicio, tipos 1 a 4.</p>
          <input type="file" id="mgPol" accept=".txt">
          <button class="btn" id="mgPolBtn">Importar pólizas</button>
          <div class="muted mono" id="mgPolRes"></div>
        </div>
        <div class="panel-block" style="padding:10px"><strong>4. Comprobación</strong>
          <p class="muted">Compare la balanza de CONTPAQi contra la de la plataforma, cuenta por cuenta.</p>
          <input type="file" id="mgCmp" accept=".xlsx,.csv,.txt">
          <button class="btn" id="mgCmpBtn">Comparar</button>
          <div id="mgCmpRes"></div>
        </div>
      </div>`,
    footer: '<button class="btn" data-close>Cerrar</button>',
  });
  const archivo = (id) => $(id, bg).files[0];
  const res = (id, texto, error = false) => {
    const el = $(id, bg);
    el.textContent = texto;
    el.style.color = error ? '#a52a2a' : '';
  };

  $('#mgCatBtn', bg).addEventListener('click', async () => {
    const f = archivo('#mgCat');
    if (!f) return res('#mgCatRes', 'Elija el archivo del catálogo.');
    try {
      const r = await uploadFiles(cpath('/migracion/catalogo'), [f]);
      res('#mgCatRes', `Importadas: ${r.created} · Errores: ${r.errors.length}`);
      if (r.errors.length) await infoHtml('Filas con error', `<ul>${r.errors.slice(0, 30).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`);
    } catch (e) { res('#mgCatRes', e.message, true); }
  });

  $('#mgBalBtn', bg).addEventListener('click', async () => {
    const f = archivo('#mgBal');
    if (!f) return res('#mgBalRes', 'Elija la balanza.');
    try {
      const r = await uploadFiles(cpath('/migracion/balanza'), [f]);
      res('#mgBalRes', `Póliza de apertura ${r.polizaId} · ${r.cuentas} cuentas · ${money(r.total * 100)}`);
    } catch (e) { res('#mgBalRes', e.message, true); }
  });

  $('#mgPolBtn', bg).addEventListener('click', async () => {
    const f = archivo('#mgPol');
    if (!f) return res('#mgPolRes', 'Elija el TXT de pólizas.');
    try {
      const r = await uploadFiles(cpath('/polizas/import'), [f]);
      res('#mgPolRes', `Pólizas importadas: ${r.imported ?? r.creadas ?? 0} · Errores: ${(r.errors || []).length}`);
    } catch (e) { res('#mgPolRes', e.message, true); }
  });

  $('#mgCmpBtn', bg).addEventListener('click', async () => {
    const f = archivo('#mgCmp');
    if (!f) return res('#mgCmpRes', 'Elija la balanza de CONTPAQi.');
    try {
      const r = await uploadFiles(cpath('/migracion/comparar'), [f]);
      const filas = r.diferencias.slice(0, 50).map((d) => `<tr><td class="mono">${esc(d.code)}</td><td class="num">${money(d.contpaqi * 100)}</td><td class="num">${money(d.plataforma * 100)}</td><td class="num">${money(d.diferencia * 100)}</td></tr>`).join('');
      $('#mgCmpRes', bg).innerHTML = r.cuadra
        ? '<span class="badge ok">La balanza coincide cuenta por cuenta</span>'
        : `<span class="badge warn">${r.diferencias.length} diferencia(s)</span>
           <table class="grid"><thead><tr><th>Cuenta</th><th class="num">CONTPAQi</th><th class="num">Plataforma</th><th class="num">Diferencia</th></tr></thead><tbody>${filas}</tbody></table>`;
    } catch (e) { res('#mgCmpRes', e.message, true); }
  });
}

function newCompanyModal() {
  const bg = modal({
    title: 'Nueva empresa',
    body: `<div class="form-grid">
      <div class="full"><label>Razón social</label><input id="fName" required></div>
      <div><label>RFC</label><input id="fRfc" maxlength="13" style="text-transform:uppercase"></div>
      <div><label>Régimen fiscal (clave SAT)</label><input id="fReg" placeholder="601"></div>
      <div><label>Código postal</label><input id="fZip" maxlength="5"></div>
      <div><label>Ejercicio</label><input id="fYear" type="number" value="${state.year}"></div>
      <div><label>Máscara de cuentas</label><select id="fMask">
        <option value="3-2-4" selected>3-2-4 (102 · 102-01 · 102-01-0001) — estructura del SAT</option>
        <option value="4-3-3">4-3-3 (mayor 4, subcuenta 3, detalle 3)</option>
        <option value="3-2-3-3">3-2-3-3</option>
      </select></div>
      <div><label>Catálogo inicial</label><select id="fCat">
        <option value="sat" selected>Catálogo del SAT (Anexo 24) — 102 Bancos, 102-01 Bancos nacionales…</option>
        <option value="base">Catálogo base estándar (52 cuentas)</option>
        <option value="vacio">Empezar vacío</option>
      </select></div>
      <div class="full"><label>Domicilio fiscal</label><input id="fAddr"></div>
      <p class="muted full" style="margin:4px 0 0">Se abrirán los 12 periodos del ejercicio y usted quedará como administrador.</p>
    </div>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="fSave">Crear empresa</button>',
  });
  $('#fSave', bg).addEventListener('click', async () => {
    try {
      const resultado = await api('/companies', {
        method: 'POST',
        body: {
          legal_name: $('#fName', bg).value,
          rfc: $('#fRfc', bg).value,
          tax_regime: $('#fReg', bg).value || '601',
          zip_code: $('#fZip', bg).value,
          fiscal_year: Number($('#fYear', bg).value),
          fiscal_address: $('#fAddr', bg).value,
          account_mask: $('#fMask', bg).value,
          catalogo: $('#fCat', bg).value,
        },
      });
      state.companies = await api('/companies');
      state.company = state.companies.find((c) => c.id === resultado.companyId);
      bg.remove();
      renderShell();
      await go('empresas');
      toast(`Empresa creada. ${resultado?.catalogo?.creadas ? `${resultado.catalogo.creadas} cuentas del catálogo base.` : 'Catálogo vacío: impórtelo o créelo.'}`, 'ok');
      if (resultado?.catalogo?.mapeo) {
        state.pendienteMapeo = true;
      }
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}

/* ---------------------------- Catálogo ---------------------------------- */

VIEWS.catalogo = {
  async render() {
    setHead('Catálogo de cuentas', 'Jerarquía interna de la empresa · códigos agrupadores SAT por separado');
    setActions(`<button class="btn primary" id="btnCuenta">Nueva cuenta</button>
      <label class="muted" style="display:flex;align-items:center;gap:6px;font-size:12px">
        <input type="checkbox" id="chkUso"${state.ocultarSinUso ? ' checked' : ''}> Ocultar cuentas sin uso
      </label>
      <button class="btn" id="btnImport">Importar CSV/XLSX</button>
      <button class="btn" id="btnXlsx">Exportar Excel</button>
      <button class="btn" id="btnCsv">Exportar CSV</button>
      <span class="sep"></span>
      <button class="btn" id="btnDup">Detectar duplicados</button>`);
    state.ocultarSinUso = state.ocultarSinUso !== false;
    let accounts = await api(cpath(`/accounts?includeInactive=1${state.ocultarSinUso ? '&uso=1' : ''}`));
    let avisoUso = '';
    if (state.ocultarSinUso && accounts.length === 0) {
      accounts = await api(cpath('/accounts?includeInactive=1'));
      avisoUso = 'Ninguna cuenta tiene movimientos todavía: se muestran todas.';
    }
    const sat = await api('/sat-groups').catch(() => []);
    setAside(`<h3>Agrupadores SAT</h3>
      <p class="muted" style="font-size:11.5px;line-height:1.5">El catálogo oficial es independiente del de la empresa. Viene completo: Anexo 24 de la RMF 2026 (DOF 13/01/2026), 1,080 códigos. Si publican uno nuevo, reemplácelo con el importador.</p>
      ${table({ columns: [{ header: 'Código', key: 'code', mono: true }, { header: 'Nombre', key: 'name' }], rows: sat, empty: 'Sin agrupadores' })}`);
    const types = ['activo', 'pasivo', 'capital', 'ingresos', 'costos', 'gastos', 'rif', 'orden'];
    setContent(`<div class="filters">
      <input id="q" placeholder="Buscar código o descripción">
      <select id="ftype"><option value="">Todos los tipos</option>${types.map((t) => `<option>${t}</option>`).join('')}</select>
      <label><input type="checkbox" id="fInactive"> Ver inactivas</label>
    </div>
    <div id="accTable"></div>`);
    const draw = () => {
      const q = $('#q').value.toLowerCase();
      const t = $('#ftype').value;
      const showInactive = $('#fInactive').checked;
      const rows = accounts.filter(
        (a) => (!t || a.type === t) && (showInactive || a.is_active) && (!q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)),
      );
      $('#accTable').innerHTML = table({
        columns: [
          { header: 'Cuenta', key: 'code', mono: true },
          { header: 'Descripción', key: 'name' },
          { header: 'Superior', render: (a) => esc(a.parent_code || '—'), mono: true },
          { header: 'Naturaleza', render: (a) => badge(a.nature === 'D' ? 'Deudora' : 'Acreedora', 'mute') },
          { header: 'Tipo', key: 'type' },
          {
            header: 'Agrupador',
            render: (a) => a.sat_code
              ? `<span class="mono">${esc(a.sat_code)}</span>`
              : a.is_postable
                ? `<span class="badge warn" title="Cuenta de último nivel sin código agrupador: asígnele una subcuenta del Anexo 24">sin agrupador</span>`
                : '<span class="muted">—</span>',
          },
          { header: 'Movs.', key: 'movements', num: true },
          { header: 'Estado', render: (a) => badge(a.is_active ? 'Activa' : 'Inactiva', a.is_active ? 'ok' : 'mute') },
          { header: '', width: '112px', render: (a) => `<button class="btn sm" data-fav="${a.id}" title="${a.is_favorite ? 'Quitar de favoritas' : 'Marcar como favorita'}" style="padding:2px 5px">${a.is_favorite ? '★' : '☆'}</button>
              <button class="btn sm" data-edit="${a.id}" title="Editar ${esc(a.code)}" style="padding:2px 6px">✎</button>
              <button class="btn sm" data-sub="${a.id}" title="Crear subcuenta de ${esc(a.code)}" style="padding:2px 6px">+ Sub</button>` },
        ],
        rows,
        empty: 'No hay cuentas con ese filtro',
      });
      $$('#accTable [data-edit]').forEach((b) => b.addEventListener('click', () => editAccount(accounts.find((a) => a.id === Number(b.dataset.edit)))));
      $$('#accTable [data-sub]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const padre = accounts.find((a) => a.id === Number(b.dataset.sub));
        try {
          const prev = await api(cpath(`/account-code-preview?padre=${encodeURIComponent(padre.code)}`));
          editAccount(null, accounts, { code: prev.code, parent_id: padre.id, nature: prev.nature, type: prev.type, sat_code: prev.sat_code, name: '' });
        } catch (e) { toast(e.message, 'err'); }
      }));
      $$('#accTable [data-fav]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const a = accounts.find((x) => x.id === Number(b.dataset.fav));
        await api(cpath(`/accounts/${a.id}/favorite`), { method: 'PUT', body: { favorite: !a.is_favorite } });
        VIEWS.catalogo.render();
      }));
    };
    $('#chkUso')?.addEventListener('change', () => { state.ocultarSinUso = $('#chkUso').checked; VIEWS.catalogo.render(); });
    $$('#accTable [data-fav]').forEach((b) => b.addEventListener('click', (e) => e.stopPropagation()));
    ['#q', '#ftype', '#fInactive'].forEach((s) => $(s).addEventListener('input', draw));
    draw();

    $('#btnCuenta').addEventListener('click', () => editAccount(null, accounts));
    $('#btnDup').addEventListener('click', async () => {
      const dups = await api(cpath('/accounts/duplicates'));
      if (!dups.length) return toast('No se detectaron cuentas duplicadas por descripción.', 'ok');
      modal({
        title: `Posibles duplicados (${dups.length})`,
        body: dups.map(([a, b]) => `<div class="kv"><span>${esc(a.code)} ${esc(a.name)}</span><span>${esc(b.code)} ${esc(b.name)}</span></div>`).join(''),
        footer: '<button class="btn" data-close>Cerrar</button>',
      });
    });
    $('#btnXlsx').addEventListener('click', () => download(cpath('/accounts/export?format=xlsx'), 'catalogo_cuentas.xlsx'));
    $('#btnCsv').addEventListener('click', () => download(cpath('/accounts/export?format=csv'), 'catalogo_cuentas.csv'));
    $('#btnImport').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.csv,.xlsx' });
      if (!files.length) return;
      try {
        const r = await uploadFiles(cpath('/accounts/import'), files);
        toast(`Cuentas creadas: ${r.created}. Errores: ${r.errors.length}`, r.errors.length ? 'err' : 'ok');
        if (r.errors.length) modal({ title: 'Errores de importación', body: `<ul class="reasons">${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, footer: '<button class="btn" data-close>Cerrar</button>' });
        VIEWS.catalogo.render();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  },
};

function editAccount(account, accounts = [], prefill = null) {
  const isNew = !account;
  const base = account || prefill;
  const bg = modal({
    title: isNew ? 'Nueva cuenta' : `Editar cuenta ${account.code}`,
    body: `<div class="form-grid">
      <div><label>Número de cuenta</label><input id="aCode" value="${esc(base?.code || '')}"></div>
      <div><label>Cuenta superior</label><select id="aParent"><option value="">— Ninguna (cuenta de mayor) —</option>${accounts
        .filter((a) => !a.is_postable || a.level === 1)
        .map((a) => `<option value="${a.id}" ${base?.parent_id === a.id ? 'selected' : ''}>${esc(a.code)} ${esc(a.name)}</option>`)
        .join('')}</select></div>
      <div class="full"><label>Descripción</label><input id="aName" value="${esc(base?.name || '')}"></div>
      <div><label>Naturaleza</label><select id="aNature"><option value="D" ${base?.nature === 'D' ? 'selected' : ''}>Deudora</option><option value="A" ${base?.nature === 'A' ? 'selected' : ''}>Acreedora</option></select></div>
      <div><label>Tipo</label><select id="aType">${['activo', 'pasivo', 'capital', 'ingresos', 'costos', 'gastos', 'rif', 'orden'].map((t) => `<option ${base?.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Código agrupador SAT</label><input id="aSat" value="${esc(base?.sat_code || '')}"></div>
      <div><label>Acepta movimientos</label><select id="aPost"><option value="1" ${base?.is_postable !== 0 ? 'selected' : ''}>Sí</option><option value="0" ${base?.is_postable === 0 ? 'selected' : ''}>No (agrupadora)</option></select></div>
      ${isNew ? '' : `<div><label>Activa</label><select id="aActive"><option value="1" ${account.is_active ? 'selected' : ''}>Sí</option><option value="0" ${!account.is_active ? 'selected' : ''}>No</option></select></div>`}
      <div class="full"><label>Notas</label><input id="aNotes" value="${esc(base?.notes || '')}"></div>
    </div>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="aSave">Guardar</button>',
  });
  $('#aSave', bg).addEventListener('click', async () => {
    const payload = {
      code: $('#aCode', bg).value.trim(),
      name: $('#aName', bg).value.trim(),
      parent_id: $('#aParent', bg).value ? Number($('#aParent', bg).value) : null,
      nature: $('#aNature', bg).value,
      type: $('#aType', bg).value,
      sat_code: $('#aSat', bg).value.trim() || null,
      is_postable: Number($('#aPost', bg).value),
      notes: $('#aNotes', bg).value,
    };
    if (!isNew) payload.is_active = Number($('#aActive', bg).value);
    try {
      if (isNew) await api(cpath('/accounts'), { method: 'POST', body: payload });
      else await api(cpath(`/accounts/${account.id}`), { method: 'PUT', body: payload });
      bg.remove();
      toast('Cuenta guardada', 'ok');
      VIEWS.catalogo.render();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}

/* --------------------------------- CFDI --------------------------------- */

const COLUMNAS_CFDI = [
  { key: 'fecha', label: 'Fecha' },
  { key: 'tercero', label: 'Emisor / Receptor' },
  { key: 'rfc', label: 'RFC' },
  { key: 'uuid', label: 'UUID' },
  { key: 'subtotal', label: 'Subtotal' },
  { key: 'iva', label: 'IVA' },
  { key: 'total', label: 'Total' },
  { key: 'tipo', label: 'Tipo' },
  { key: 'estado', label: 'Estado' },
  { key: 'poliza', label: 'Póliza' },
];

VIEWS.cfdi = {
  async render() {
    setHead('Visor de facturas CFDI', 'XML individuales, paquetes ZIP y PDF · un solo registro por UUID');
    setActions(`<button class="btn primary" id="btnUp">Cargar XML / ZIP / PDF</button>
      <button class="btn" id="btnSync">Ir a descarga SAT</button>
      <span class="sep"></span>
      <button class="btn" id="cfdiCols">Columnas</button>
      <button class="btn" id="cfdiXls">Excel completo</button>
      <button class="btn" id="cfdiDel" disabled>Eliminar seleccionados</button>
      <span class="muted" id="cfdiCount"></span>`);
    setAside(`<h3>Criterios</h3>
      <p class="muted" style="font-size:11.5px;line-height:1.6">El UUID es la llave: si vuelve a cargar el mismo comprobante se conserva un único registro y se informa como duplicado. Los estados reflejan la relación con la contabilidad, no el estado del SAT.</p>`);
    setContent(`<div class="tabs" id="cfdiTabs" style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px"></div>
    <div class="filters">
      <input id="fq" placeholder="Buscar UUID, emisor, receptor, folio">
      <input id="fref" placeholder="Referencia, nota o etiqueta" style="width:180px">
      <select id="fasoc"><option value="">Todos</option><option value="si">Asociados a póliza</option><option value="no">Sin asociar</option></select>
      <input id="frfc" placeholder="RFC" style="width:130px">
      <select id="ftype"><option value="">Todos los tipos</option><option value="I">Ingreso</option><option value="E">Egreso</option><option value="P">Pago</option><option value="N">Nómina</option><option value="T">Traslado</option></select>
      <select id="fest"><option value="">Todos los estados</option><option value="sin_contabilizar">Sin contabilizar</option><option value="asociada">Asociada</option><option value="contabilizada">Contabilizada</option><option value="cancelada">Cancelada</option><option value="parcial">Parcial</option></select>
      <label>Desde <input type="date" id="ffrom"></label>
      <label>Hasta <input type="date" id="fto"></label>
      <button class="btn sm" id="fapply">Filtrar</button>
    </div>
    <div id="cfdiTable"></div>
    <div class="pager" id="cfdiPager"></div>`);
    let offset = 0;
    const limit = 50;
    // Columnas visibles: preferencia guardada por usuario (8.3).
    const prefCols = await api(cpath('/prefs/cfdi_columnas')).catch(() => ({ value: null }));
    let columnasVisibles = Array.isArray(prefCols.value) && prefCols.value.length ? prefCols.value : COLUMNAS_CFDI.map((c) => c.key);
    // Pestañas por categoría con contador; la clasificación es por RFC de la empresa.
    const counters = await api(cpath('/cfdi-counters'));
    const CATS = [
      ['', 'Todas', null],
      ['ingresos', 'Ingresos', counters.ingresos],
      ['egresos', 'Egresos', counters.egresos],
      ['notas', 'Notas de crédito', counters.notas],
      ['pagosEmitidos', 'Pagos emitidos', counters.pagosEmitidos],
      ['pagosRecibidos', 'Pagos recibidos', counters.pagosRecibidos],
      ['nomina', 'Nómina', counters.nomina],
      ['traslado', 'Traslado', counters.traslado],
    ];
    $('#cfdiTabs').innerHTML = CATS.map(([id, label, n]) => `<button class="btn sm${state.cfdiCat === id || (!state.cfdiCat && !id) ? ' primary' : ''}" data-cat="${id}">${label}${n === null ? '' : ` <span class="mono">${n}</span>`}</button>`).join('');
    $$('#cfdiTabs [data-cat]').forEach((b) => b.addEventListener('click', () => {
      state.cfdiCat = b.dataset.cat || '';
      VIEWS.cfdi.render();
    }));
    const load = async () => {
      const q = new URLSearchParams({ limit, offset });
      if ($('#fq').value) q.set('text', $('#fq').value);
      if ($('#frfc').value) q.set('rfc', $('#frfc').value);
      if ($('#ftype').value) q.set('type', $('#ftype').value);
      if ($('#fest').value) q.set('estado_contable', $('#fest').value);
      if ($('#ffrom').value) q.set('from', $('#ffrom').value);
      if ($('#fto').value) q.set('to', $('#fto').value);
      if ($('#fref').value) q.set('ref', $('#fref').value);
      if ($('#fasoc').value) q.set('asociados', $('#fasoc').value);
      if (state.cfdiCat) q.set('categoria', state.cfdiCat);
      const data = await api(cpath(`/cfdi?${q}`));
      $('#cfdiCount').textContent = `${data.total} comprobantes`;
      $('#cfdiTable').innerHTML = table({
        columns: [
          {
            header: '',
            width: '28px',
            render: (c) => (puedeEliminar()
              ? `<input type="checkbox" class="cfdi-sel" data-id="${c.id}" data-uuid="${esc(c.uuid)}" data-emisor="${esc((c.is_issued ? c.nombre_receptor : c.nombre_emisor) || '')}" data-total="${c.type === 'P' ? c.pagos_total : c.total}">`
              : ''),
          },
          { header: 'Fecha', key: 'fecha', render: (c) => dateMX(c.fecha), width: '92px' },
          { header: 'Emisor / Receptor', key: 'tercero', render: (c) => esc((c.is_issued ? c.nombre_receptor : c.nombre_emisor) || '—') },
          { header: 'RFC', key: 'rfc', render: (c) => `<span class="mono">${esc(c.is_issued ? c.rfc_receptor : c.rfc_emisor)}</span>` },
          { header: 'UUID', key: 'uuid', render: (c) => `<span class="mono" title="${esc(c.uuid)}">${esc(c.uuid.slice(0, 8))}…</span>` },
          { header: 'Subtotal', key: 'subtotal', num: true, render: (c) => (c.type === 'P' ? '<span class="muted" title="Los complementos de pago no llevan subtotal">—</span>' : money(c.subtotal)) },
          { header: 'IVA', key: 'iva', num: true, render: (c) => (c.type === 'P' ? '<span class="muted">—</span>' : money(c.iva_trasladado)) },
          {
            header: 'Total',
            key: 'total',
            num: true,
            render: (c) => (c.type === 'P'
              ? `<span title="Suma de los montos del complemento de pago">${money(c.pagos_total)}</span>`
              : money(c.total)),
          },
          { header: 'Tipo', key: 'tipo', render: (c) => badge({ I: 'Ingreso', E: 'Egreso', P: 'Pago', N: 'Nómina', T: 'Traslado' }[c.type] || c.type, 'info') },
          { header: 'Estado', key: 'estado', render: (c) => estadoBadge(c.estado_contable) + (c.estado_sat === 'cancelado' ? ' ' + badge('Cancelado SAT', 'bad') : '') },
          { header: 'Póliza', key: 'poliza', render: (c) => ((c.polizas && c.polizas.length)
            ? c.polizas.map((z) => `<a href="#" class="mono" data-poliza-link="${z.id}">${esc(z.ref)}</a>`).join(' ')
            : '<span class="muted">—</span>') },
        ].filter((col) => !col.key || columnasVisibles.includes(col.key)),
        rows: data.rows,
        empty: 'Sin CFDI con ese filtro',
      });
      $$('[data-poliza-link]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openPoliza(Number(a.dataset.polizaLink)); }));
      bindTable($('#content'), (i) => openCfdi(data.rows[i].id));
      const marcarBoton = () => {
        const n = $$('.cfdi-sel:checked').length;
        const btn = $('#cfdiDel');
        if (btn) { btn.disabled = n === 0; btn.textContent = n ? `Eliminar ${n} seleccionado(s)` : 'Eliminar seleccionados'; }
      };
      $$('.cfdi-sel').forEach((chk) => {
        chk.addEventListener('click', (e) => e.stopPropagation());
        chk.addEventListener('change', marcarBoton);
      });
      $('#cfdiDel').addEventListener('click', async () => {
        const marcados = $$('.cfdi-sel:checked').map((c) => ({ id: Number(c.dataset.id), uuid: c.dataset.uuid }));
        if (!marcados.length) return;
        const ok = await confirmarHtml('Eliminar CFDI', `<p>Se eliminarán <strong>${marcados.length}</strong> comprobante(s):</p><ul>${marcados.map((m) => `<li class="mono">${esc(m.uuid)}</li>`).join('')}</ul><p class="muted">No se pueden eliminar los que estén en una póliza. Los archivos XML/PDF también se borran del almacén.</p>`);
        if (!ok) return;
        const r = await api(cpath('/cfdi/delete'), { method: 'POST', body: { ids: marcados.map((m) => m.id) } });
        toast(`Eliminados: ${r.eliminados}${r.rechazados.length ? ` · Rechazados: ${r.rechazados.length}` : ''}`, r.rechazados.length ? 'warn' : 'ok');
        if (r.rechazados.length) {
          await infoHtml('No se eliminaron', `<ul>${r.rechazados.map((x) => `<li>${esc(x.motivo)}</li>`).join('')}</ul>`);
        }
        load();
      });
      $('#cfdiPager').innerHTML = `<span>${data.total ? offset + 1 : 0}–${Math.min(offset + limit, data.total)} de ${data.total}</span>
        <button class="btn sm" id="prev" ${offset === 0 ? 'disabled' : ''}>Anterior</button>
        <button class="btn sm" id="next" ${offset + limit >= data.total ? 'disabled' : ''}>Siguiente</button>`;
      $('#prev').addEventListener('click', () => {
        offset = Math.max(0, offset - limit);
        load();
      });
      $('#next').addEventListener('click', () => {
        offset += limit;
        load();
      });
    };
    $('#cfdiXls').addEventListener('click', async () => {
      const q = new URLSearchParams();
      const f = $('#ffrom')?.value; const t = $('#fto')?.value;
      if (f) q.set('from', f);
      if (t) q.set('to', t);
      try { await download(cpath(`/cfdi/export/completo.xlsx?${q.toString()}`), 'cfdi_completo.xlsx'); toast('Excel completo generado'); } catch (e) { toast(e.message, 'error'); }
    });
    $('#cfdiCols').addEventListener('click', async () => {
      const html = `<p class="muted">Elija las columnas que quiere ver. Se guarda para su usuario.</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${COLUMNAS_CFDI.map((c) => `<label><input type="checkbox" class="col-chk" value="${c.key}"${columnasVisibles.includes(c.key) ? ' checked' : ''}> ${esc(c.label)}</label>`).join('')}</div>`;
      const bg = modal({ title: 'Columnas del visor', body: html, footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="colOk">Guardar</button>' });
      $('#colOk', bg).addEventListener('click', async () => {
        const elegidas = $$('.col-chk:checked', bg).map((c) => c.value);
        if (!elegidas.length) { toast('Deje al menos una columna', 'error'); return; }
        await api(cpath('/prefs/cfdi_columnas'), { method: 'PUT', body: { value: elegidas } });
        columnasVisibles = elegidas;
        bg.remove();
        load();
      });
    });

    $('#fapply').addEventListener('click', () => {
      offset = 0;
      load();
    });
    $('#fq').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        offset = 0;
        load();
      }
    });
    $('#btnUp').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.xml,.zip,.pdf', multiple: true });
      if (!files.length) return;
      try {
        const r = await uploadFiles(cpath('/cfdi/upload'), files);
        toast(`Nuevos: ${r.nuevos} · Duplicados: ${r.duplicados} · PDF: ${r.pdfs}`, r.errores.length ? 'err' : 'ok');
        if (r.errores.length) modal({ title: 'Comprobantes no importados', body: `<ul class="reasons">${r.errores.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, footer: '<button class="btn" data-close>Cerrar</button>' });
        load();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
    $('#btnSync').addEventListener('click', () => go('sat'));
    await load();
  },
};

async function openCfdi(id) {
  const d = await api(cpath(`/cfdi/${id}`));
  const iva = d.taxes.filter((t) => t.scope === 'traslado').reduce((a, t) => a + t.amount, 0);
  const ret = d.taxes.filter((t) => t.scope === 'retencion').reduce((a, t) => a + t.amount, 0);
  const body = `
    <div class="form-grid">
      <div><label>UUID</label><div class="mono">${esc(d.uuid)}</div></div>
      <div><label>Fecha</label><div>${dtMX(d.fecha)}</div></div>
      <div><label>Emisor</label><div>${esc(d.nombre_emisor)} <span class="mono">${esc(d.rfc_emisor)}</span></div></div>
      <div><label>Receptor</label><div>${esc(d.nombre_receptor)} <span class="mono">${esc(d.rfc_receptor)}</span></div></div>
      <div><label>Serie / Folio</label><div class="mono">${esc(d.serie || '')}${esc(d.folio || '')}</div></div>
      <div><label>Método / Forma de pago</label><div>${esc(d.metodo_pago || '—')} / ${esc(d.forma_pago || '—')}</div></div>
      <div><label>Uso CFDI</label><div>${esc(d.uso_cfdi || '—')}</div></div>
      <div><label>Moneda / TC</label><div>${esc(d.moneda)} / ${(d.fx_rate_e4 / 10000).toFixed(4)}</div></div>
      <div><label>Subtotal</label><div class="mono">${money(d.subtotal)}</div></div>
      <div><label>Descuento</label><div class="mono">${money(d.descuento)}</div></div>
      <div><label>IVA trasladado</label><div class="mono">${money(iva)}</div></div>
      <div><label>Retenciones</label><div class="mono">${money(ret)}</div></div>
      <div><label>${d.type === 'P' ? 'Total pagado (complemento)' : 'Total'}</label><div class="mono"><strong>${money(d.type === 'P' ? d.payments.reduce((a, x) => a + Number(x.monto || 0), 0) : d.total)}</strong></div></div>
      <div><label>Estado</label><div>${estadoBadge(d.estado_contable)} ${d.estado_sat === 'cancelado' ? badge('Cancelado SAT', 'bad') : ''}</div></div>
    </div>
    <div class="section-title">Conceptos</div>
    <table class="grid"><thead><tr><th>Clave</th><th>Descripción</th><th class="num">Cant.</th><th class="num">Importe</th></tr></thead><tbody>
      ${d.items.map((i) => `<tr><td class="mono">${esc(i.clave_prod_serv)}</td><td>${esc(i.descripcion)}</td><td class="num">${i.cantidad}</td><td class="num">${money(i.importe)}</td></tr>`).join('')}
    </tbody></table>
    ${d.taxes.length ? `<div class="section-title">Impuestos</div><table class="grid"><thead><tr><th>Ámbito</th><th>Impuesto</th><th class="num">Tasa</th><th class="num">Base</th><th class="num">Importe</th></tr></thead><tbody>
      ${d.taxes.map((t) => `<tr><td>${t.scope}</td><td>${t.tax === '002' ? 'IVA' : t.tax === '001' ? 'ISR' : t.tax}</td><td class="num">${(t.rate_e4 / 10000).toFixed(4)}</td><td class="num">${money(t.base)}</td><td class="num">${money(t.amount)}</td></tr>`).join('')}
    </tbody></table>` : ''}
    ${d.payments.length ? `<div class="section-title">Complemento de pago</div><table class="grid"><thead><tr><th>Fecha pago</th><th>Documento relacionado (UUID)</th><th class="num">Parcialidad</th><th class="num">Saldo anterior</th><th class="num">Importe pagado</th><th class="num">Saldo insoluto</th></tr></thead><tbody>
      ${d.payments.map((p) => `<tr><td>${dateMX(p.fecha_pago)}</td><td class="mono" title="${esc(p.related_uuid)}">${esc(p.related_uuid)}</td><td class="num">${p.num_parcialidad || '—'}</td><td class="num">${money(Number(p.saldo_insoluto || 0) + Number(p.monto || 0))}</td><td class="num">${money(p.monto)}</td><td class="num">${money(p.saldo_insoluto || 0)}</td></tr>`).join('')}
    </tbody></table>` : ''}
    ${d.nomina ? `<div class="section-title">Nómina</div><div class="kv"><span>Percepciones</span><span>${money(d.nomina.totalPercepciones)}</span></div><div class="kv"><span>Deducciones</span><span>${money(d.nomina.totalDeducciones)}</span></div>` : ''}
    <div class="section-title">Trazabilidad</div>
    ${d.polizas.length ? `<table class="grid"><thead><tr><th>Póliza</th><th>Fecha</th><th>Concepto</th><th>Relación</th><th class="num">Importe</th></tr></thead><tbody>
      ${d.polizas.map((p) => `<tr><td class="mono">${p.type}-${p.number}</td><td>${dateMX(p.date)}</td><td>${esc(p.concept)}</td><td>${badge(p.relation, 'info')}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">Sin pólizas relacionadas.</p>'}`;
  const bg = modal({
    title: `CFDI ${d.uuid.slice(0, 8)}… · ${d.tipo_comprobante || d.type}`,
    body,
    wide: true,
    footer: `<button class="btn" id="btnXml">Ver XML</button>${puedeEliminar() ? '<button class="btn danger" id="btnDel">Eliminar</button>' : ''}<button class="btn" data-close>Cerrar</button>`,
  });
  $('#btnDel', bg)?.addEventListener('click', async () => {
    const totalPagado = d.type === 'P' ? d.payments.reduce((a, x) => a + Number(x.monto || 0), 0) : d.total;
    const ok = await confirmarHtml('Eliminar CFDI', `
      <div class="kv"><span>UUID</span><span class="mono">${esc(d.uuid)}</span></div>
      <div class="kv"><span>Emisor</span><span>${esc(d.nombre_emisor)} · <span class="mono">${esc(d.rfc_emisor)}</span></span></div>
      <div class="kv"><span>Total</span><span class="mono">${money(totalPagado)}</span></div>
      <p class="muted" style="margin-top:10px">Se borran conceptos, impuestos, pagos, relaciones, asociaciones, provisiones y el XML/PDF del almacén. No se puede deshacer.</p>`);
    if (!ok) return;
    try {
      await api(cpath(`/cfdi/${id}`), { method: 'DELETE' });
      toast('CFDI eliminado', 'ok');
      bg.remove();
      VIEWS.cfdi.render();
    } catch (e) {
      await infoHtml('No se eliminó', `<p>${esc(e.message)}</p>`);
    }
  });
  $('#btnXml', bg).addEventListener('click', async () => {
    const res = await fetch(`/api${cpath(`/cfdi/${id}/xml`)}`, { credentials: 'same-origin' });
    const text = await res.text();
    const m = modal({ title: 'XML original', wide: true, body: `<pre class="xml">${esc(text)}</pre>`, footer: '<button class="btn" data-close>Cerrar</button>' });
  });
}

/* ----------------------------- Descarga SAT ----------------------------- */

VIEWS.sat = {
  async render() {
    setHead('Descarga de facturas SAT', 'Mecanismos oficiales · sin evadir autenticación');
    setActions(`<button class="btn primary" id="btnSolicitar">Solicitar descarga</button>
      <button class="btn" id="btnMedir">Validar layout de pólizas</button>
      <span class="sep"></span><button class="btn" id="btnManual">Importar archivos del portal</button>`);
    setAside(`<h3>Requisito</h3><p class="muted" style="font-size:11.5px;line-height:1.6">La descarga requiere e.firma o CIEC del contribuyente, configurada en Administración. Mientras no esté configurada, el sistema no simula resultados: use la importación manual de los archivos que descargue del portal del SAT.</p>`);
    const jobs = await api(cpath('/sat/jobs'));
    setContent(`<div class="panel-block"><h4>Solicitudes</h4><div class="body" style="padding:0">
      ${table({
        columns: [
          { header: 'Fecha', render: (j) => dtMX(j.created_at) },
          { header: 'Tipo', key: 'kind' },
          { header: 'Estado', render: (j) => badge(j.status, 'warn') },
          { header: 'Solicitud', render: (j) => esc(j.request_id || '—'), mono: true },
          { header: 'Error', render: (j) => esc(j.error || '') },
        ],
        rows: jobs,
        empty: 'Sin solicitudes registradas',
      })}
    </div></div>
    <div class="panel-block"><h4>Importación manual</h4><div class="body">
      <p class="muted">Descargue del portal del SAT los paquetes de CFDI y súbalos aquí; se integran al visor con detección de duplicados.</p>
      <button class="btn" id="btnUpSat">Subir XML / ZIP</button>
    </div></div>`);
    // ---- Descarga masiva con e.firma ----
    const ef = await api(cpath('/sat/efirma'));
    $('#content').insertAdjacentHTML('beforeend', `
      <div class="panel-block"><h4>e.firma para descarga masiva</h4><div class="body">
        <p class="muted">${ef.configurada ? `e.firma cargada · RFC ${esc(ef.rfc)} · vence ${dateMX(ef.vigencia_fin)} (${num(ef.dias_restantes)} días)` : 'Sin e.firma cargada. La llave se guarda cifrada; nunca se muestra.'}</p>
        <div class="form-grid">
          <label>Certificado .cer <input type="file" id="efCer" accept=".cer"></label>
          <label>Llave .key <input type="file" id="efKey" accept=".key"></label>
          <label>Contraseña de la llave <input type="password" id="efPass"></label>
          <button class="btn" id="efOk">Guardar e.firma</button>
        </div>
        <div class="form-grid" style="margin-top:8px">
          <label>Tipo <select id="efTipo"><option value="recibidos">Recibidos</option><option value="emitidos">Emitidos</option></select></label>
          <label>Fecha inicial <input type="date" id="efFi"></label>
          <label>Fecha final <input type="date" id="efFf"></label>
          <button class="btn" id="efXml">Preparar XML firmado</button>
          <button class="btn primary" id="efSend">Enviar al SAT</button>
        </div>
        <div id="efRes" class="muted"></div>
      </div></div>`);
    $('#efOk').addEventListener('click', async () => {
      const cer = $('#efCer').files[0]; const key = $('#efKey').files[0];
      if (!cer || !key) { toast('Seleccione el .cer y el .key', 'error'); return; }
      try { const r = await uploadFiles(cpath('/sat/efirma'), [cer, key], { password: $('#efPass').value }); toast(`e.firma guardada: ${r.rfc}`); VIEWS.sat.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
    $('#efXml').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/sat/efirma/xml'), { method: 'POST', body: { kind: $('#efTipo').value,
          filters: { fechaInicial: $('#efFi').value, fechaFinal: $('#efFf').value } } });
        $('#efRes').textContent = r.xml;
      } catch (e) { $('#efRes').textContent = e.message; }
    });
    // Solicitudes hechas: verificar ante el SAT y bajar los paquetes.
    const solicitudesSat = await api(cpath('/sat/jobs'));
    $('#content').insertAdjacentHTML('beforeend', `
      <div class="panel-block"><h4>Solicitudes y paquetes</h4><div class="body">
        ${solicitudesSat.length ? table({ columns: [
          { header: 'Solicitud', render: (r) => `<span class="mono">${esc(String(r.id))}</span>` },
          { header: 'Tipo', render: (r) => esc(r.kind) },
          { header: 'IdSolicitud', render: (r) => `<span class="mono">${esc(r.request_id || '—')}</span>` },
          { header: 'Estado', render: (r) => `<span class="badge ${r.status === 'terminada' || r.status === 'importado' ? 'ok' : r.status === 'error' ? 'danger' : 'warn'}">${esc(r.status)}</span>` },
          { header: 'Error / mensaje', render: (r) => esc(r.error || '') },
          { header: '', render: (r) => (r.request_id
            ? `<button class="btn sm" data-verificar="${r.id}">Verificar</button> <button class="btn sm" data-paquete="${r.id}">Bajar paquete</button>` : '') },
        ], rows: solicitudesSat, empty: 'Sin solicitudes' }) : '<p class="muted">Sin solicitudes todavía.</p>'}
        <div class="form-grid" style="margin-top:8px">
          <label>Importar paquete .zip del SAT <input type="file" id="satZip" accept=".zip"></label>
          <button class="btn" id="satZipOk">Importar paquete</button>
        </div>
        <div id="satJobRes" class="muted"></div>
      </div></div>`);
    $$('[data-verificar]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const r = await api(cpath(`/sat/jobs/${b.dataset.verificar}/verificar`), { method: 'POST', body: {} });
        $('#satJobRes').textContent = r.error ? `Error: ${r.error}` : `${r.texto} · ${r.numero_cfdis} CFDI · ${(r.paquetes || []).length} paquetes`;
      } catch (e) { $('#satJobRes').textContent = e.message; }
    }));
    $$('[data-paquete]').forEach((b) => b.addEventListener('click', async () => {
      const paqueteId = window.prompt('IdPaquete que dio la verificación:');
      if (!paqueteId) return;
      try {
        const r = await api(cpath(`/sat/jobs/${b.dataset.paquete}/paquete`), { method: 'POST', body: { paqueteId } });
        $('#satJobRes').textContent = r.estado === 'importado'
          ? `Paquete importado: ${r.nuevos} nuevos, ${r.duplicados} duplicados, ${r.errores} errores`
          : `El SAT respondió: ${r.mensaje || r.error || r.estado}`;
      } catch (e) { $('#satJobRes').textContent = e.message; }
    }));
    $('#satZipOk').addEventListener('click', async () => {
      const f = $('#satZip').files[0];
      if (!f) { toast('Seleccione el .zip', 'error'); return; }
      try {
        const r = await uploadFiles(cpath(`/sat/jobs/0/importar`), [f]);
        $('#satJobRes').textContent = `Importado: ${r.nuevos} nuevos, ${r.duplicados} duplicados, ${r.errores} errores`;
      } catch (e) { $('#satJobRes').textContent = e.message; }
    });
    $('#efSend').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/sat/efirma/solicitud'), { method: 'POST', body: { kind: $('#efTipo').value,
          filters: { fechaInicial: $('#efFi').value, fechaFinal: $('#efFf').value } } });
        $('#efRes').textContent = r.status === 'error' ? `Error: ${r.error}` : `Solicitud ${r.requestId} · ${r.mensaje || ''} · HTTP ${r.http}`;
      } catch (e) { $('#efRes').textContent = e.message; }
    });
    $('#btnSolicitar').addEventListener('click', async () => {
      try {
        await api(cpath('/sat/jobs'), { method: 'POST', body: { kind: 'recibidos', filters: { fechaInicial: `${state.year}-${String(state.month).padStart(2, '0')}-01` } } });
        toast('Solicitud creada', 'ok');
      } catch (e) {
        toast(e.message, 'err');
      }
    });
    $('#btnMedir').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.txt' });
      if (!files.length) return;
      const r = await uploadFiles(cpath('/sat/measure'), files);
      modal({
        title: 'Medición del archivo real',
        wide: true,
        body: `<p class="muted">Comparación de largos de registro contra el layout implementado.</p>
          <table class="grid"><thead><tr><th>Registro</th><th>Largos encontrados</th><th>Registros</th></tr></thead><tbody>
          ${Object.entries(r.measured).map(([k, v]) => `<tr><td class="mono">${k}</td><td class="mono">${v.lengths.join(', ')}</td><td class="num">${v.count}</td></tr>`).join('')}
          </tbody></table>
          <p style="margin-top:12px"><strong>${r.comparison.compatible ? 'Compatible con el layout implementado.' : 'Diferencias detectadas:'}</strong></p>
          ${r.comparison.diffs.map((d) => `<div class="kv"><span>${d.type}</span><span>esperado ${d.expected ?? '—'} · encontrado ${d.found.join(', ')} (${d.severity})</span></div>`).join('')}`,
        footer: '<button class="btn" data-close>Cerrar</button>',
      });
    });
    $('#btnManual').addEventListener('click', () => go('cfdi'));
    $('#btnUpSat').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.xml,.zip', multiple: true });
      if (!files.length) return;
      const r = await uploadFiles(cpath('/cfdi/upload'), files);
      toast(`Nuevos: ${r.nuevos} · Duplicados: ${r.duplicados}`, 'ok');
      VIEWS.sat.render();
    });
  },
};

/* -------------------------------- Bancos -------------------------------- */

VIEWS.bancos = {
  async render() {
    setHead('Bancos y estados de cuenta', 'Importación con vista previa, mapeo por banco y detección de duplicados');
    setActions(`<button class="btn primary" id="btnImportar">Importar estado de cuenta</button>
      <button class="btn" id="btnBanco">Nueva cuenta bancaria</button>
      <span class="sep"></span><button class="btn" id="btnConciliar">Proponer conciliación</button>
      <button class="btn" id="btnMes">Reporte del mes</button>
      <button class="btn" id="btnContab">Ir al Contabilizador</button>`);
    setAside(`<h3>Formatos</h3><p class="muted" style="font-size:11.5px;line-height:1.6">XLSX, CSV y TXT delimitado se leen de forma nativa. El PDF se lee en el propio servidor, sin programas externos; si es una imagen escaneada (sin texto) se rechaza con la instrucción de exportar a CSV o XLSX, nunca se inventan movimientos.</p>`);
    const [banks, tx, estados] = await Promise.all([
      api(cpath('/banks')),
      api(cpath('/transactions?limit=25')),
      api(cpath('/statements')),
    ]);
    setContent(`
      <div class="panel-block"><h4>Cuentas bancarias</h4><div class="body" style="padding:0">
        ${table({
          columns: [
            { header: 'Banco', key: 'bank_name' },
            { header: 'Alias', key: 'alias' },
            { header: 'Cuenta', render: (b) => esc(b.account_number || '—'), mono: true },
            { header: 'CLABE', render: (b) => esc(b.clabe || '—'), mono: true },
            { header: 'Moneda', key: 'currency' },
            { header: 'Estado', render: (b) => badge(b.is_active ? 'Activa' : 'Inactiva', b.is_active ? 'ok' : 'mute') },
          ],
          rows: banks,
          empty: 'Sin cuentas bancarias',
        })}
      </div></div>
      <div class="panel-block"><h4>Estados de cuenta importados</h4><div class="body" style="padding:0">
        ${table({
          columns: [
            { header: 'Periodo', render: (s2) => `${String(s2.month).padStart(2, '0')}/${s2.year}` },
            { header: 'Banco', render: (s2) => esc(s2.alias || s2.bank_name || '') },
            { header: 'Archivo', render: (s2) => esc(String(s2.file_name || '').slice(0, 40)) },
            { header: 'Formato', render: (s2) => esc(s2.format || ''), mono: true },
            { header: 'Movs.', num: true, render: (s2) => String(s2.movimientos ?? s2.row_count ?? 0) },
            { header: 'Estado', render: (s2) => badge(s2.status, s2.status === 'conciliado' ? 'ok' : 'warn') },
            {
              header: '',
              width: '48px',
              render: (s2) => (puedeEliminar() ? `<button class="btn sm" data-del-st="${s2.id}" data-nombre="${esc(s2.file_name || '')}" data-movs="${s2.movimientos ?? s2.row_count ?? 0}">Eliminar</button>` : ''),
            },
          ],
          rows: estados,
          empty: 'Sin estados de cuenta importados',
        })}
      </div></div>
      <div class="panel-block"><h4>Movimientos recientes</h4><div class="body" style="padding:0">
        ${table({
          columns: [
            { header: 'Fecha', render: (t) => dateMX(t.date) },
            { header: 'Banco', render: (t) => esc(t.bank_alias || t.bank_name || '') },
            { header: 'Descripción', render: (t) => esc(String(t.description || '').slice(0, 60)) },
            { header: 'Referencia', render: (t) => esc(t.reference || ''), mono: true },
            { header: 'Depósito', num: true, render: (t) => (t.deposit ? money(t.deposit) : '') },
            { header: 'Retiro', num: true, render: (t) => (t.withdrawal ? money(t.withdrawal) : '') },
            { header: 'Estado', render: (t) => badge(t.status.replace(/_/g, ' '), t.status === 'asociado_poliza' || t.status === 'conciliado' ? 'ok' : 'warn') },
          ],
          rows: tx.rows,
          empty: 'Sin movimientos importados',
        })}
      </div></div>`);
    $$('[data-del-st]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmarHtml('Eliminar estado de cuenta', `
        <div class="kv"><span>Archivo</span><span>${esc(b.dataset.nombre)}</span></div>
        <div class="kv"><span>Movimientos</span><span>${esc(b.dataset.movs)}</span></div>
        <p class="muted" style="margin-top:10px">Se borran el archivo y sus movimientos. No se permite si alguno tiene póliza o está asociado a un CFDI.</p>`);
      if (!ok) return;
      try {
        const r = await api(cpath(`/statements/${b.dataset.delSt}`), { method: 'DELETE' });
        toast(`Eliminado: ${r.movimientos} movimiento(s)`, 'ok');
        VIEWS.bancos.render();
      } catch (e) {
        await infoHtml('No se eliminó', `<p>${esc(e.message)}</p>`);
      }
    }));
    $('#btnImportar').addEventListener('click', importBankWizard);
    $('#btnContab').addEventListener('click', () => go('contabilizador'));
    $('#btnConciliar').addEventListener('click', () => conciliarWizard(estados[0] || null));
    $('#btnMes').addEventListener('click', () => reporteMesWizard());
    $('#btnBanco').addEventListener('click', () => {
      const bg = modal({
        title: 'Nueva cuenta bancaria',
        body: `<div class="form-grid">
          <div><label>Banco</label><input id="bBank"></div>
          <div><label>Alias</label><input id="bAlias"></div>
          <div><label>Número de cuenta</label><input id="bNum"></div>
          <div><label>CLABE</label><input id="bClabe" maxlength="18"></div>
          <div><label>Cuenta contable</label><select id="bAcc"></select></div>
        </div>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="bSave">Guardar</button>',
      });
      api(cpath('/accounts')).then((accs) => {
        $('#bAcc', bg).innerHTML = accs.filter((a) => a.type === 'activo' && a.is_postable).map((a) => `<option value="${a.id}">${esc(a.code)} ${esc(a.name)}</option>`).join('');
      });
      $('#bSave', bg).addEventListener('click', async () => {
        try {
          await api(cpath('/banks'), { method: 'POST', body: { bank_name: $('#bBank', bg).value, alias: $('#bAlias', bg).value, account_number: $('#bNum', bg).value, clabe: $('#bClabe', bg).value, account_id: Number($('#bAcc', bg).value) || null } });
          bg.remove();
          toast('Cuenta creada', 'ok');
          VIEWS.bancos.render();
        } catch (e) {
          toast(e.message, 'err');
        }
      });
    });
  },
};

async function importBankWizard() {
  const banks = await api(cpath('/banks'));
  if (!banks.length) return toast('Primero cree una cuenta bancaria', 'err');
  const files = await pickFile({ accept: '.csv,.txt,.xlsx,.pdf' });
  if (!files.length) return;
  const form = new FormData();
  form.append('file', files[0]);
  let preview;
  try {
    preview = await api(cpath('/banks/preview'), { method: 'POST', form });
  } catch (e) {
    return toast(e.message, 'err');
  }
  const cols = Object.keys(preview.rows[0] || {}).map((_, i) => i);
  const header = (preview.rows[0] || []).map((c, i) => `${i}: ${c}`).join(' · ');
  const options = (sel) => cols.map((i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${i}</option>`).join('');
  const bg = modal({
    title: 'Vista previa de importación',
    wide: true,
    body: `
      <div class="form-grid">
        <div><label>Cuenta bancaria</label><select id="wBank">${banks.map((b) => `<option value="${b.id}">${esc(b.bank_name)} ${esc(b.alias || '')}</option>`).join('')}</select></div>
        <div><label>Periodo</label><div class="row-gap"><select id="wMonth">${MESES.map((m, i) => `<option value="${i + 1}" ${i + 1 === state.month ? 'selected' : ''}>${m}</option>`).join('')}</select><input id="wYear" type="number" value="${state.year}" style="width:90px"></div></div>
        <div><label>Columna fecha</label><select id="mDate">${options(preview.mapping.date)}</select></div>
        <div><label>Columna depósito</label><select id="mDep">${options(preview.mapping.deposit)}</select></div>
        <div><label>Columna retiro</label><select id="mWit">${options(preview.mapping.withdrawal)}</select></div>
        <div><label>Columna importe (si es una sola)</label><select id="mAmt"><option value="">—</option>${options(preview.mapping.amount)}</select></div>
        <div><label>Columna referencia</label><select id="mRef">${options(preview.mapping.reference)}</select></div>
        <div><label>Columna descripción</label><select id="mDesc">${options(preview.mapping.description)}</select></div>
        <div><label>Columna beneficiario</label><select id="mBen">${options(preview.mapping.beneficiary)}</select></div>
        <div><label>Columna saldo</label><select id="mBal">${options(preview.mapping.balance)}</select></div>
        <div><label>Fila de encabezado (0-based)</label><input id="wHeader" type="number" value="${preview.headerRow}"></div>
      </div>
      <div class="section-title">Primeras filas detectadas</div>
      <p class="muted mono" style="font-size:11px">${esc(header)}</p>
      <table class="grid"><thead><tr>${(preview.rows[preview.headerRow] || []).map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
        ${preview.rows.slice(preview.headerRow + 1, preview.headerRow + 6).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
      </tbody></table>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="wImport">Importar</button>',
  });
  $('#wImport', bg).addEventListener('click', async () => {
    const val = (id) => ($(`#${id}`, bg).value === '' ? undefined : Number($(`#${id}`, bg).value));
    const mapping = { date: val('mDate'), deposit: val('mDep'), withdrawal: val('mWit'), reference: val('mRef'), description: val('mDesc'), balance: val('mBal') };
    if (val('mAmt') !== undefined) mapping.amount = val('mAmt');
    if (val('mBen') !== undefined) mapping.beneficiary = val('mBen');
    Object.keys(mapping).forEach((k) => mapping[k] === undefined && delete mapping[k]);
    const fd = new FormData();
    fd.append('file', files[0]);
    fd.append('bankAccountId', $('#wBank', bg).value);
    fd.append('year', $('#wYear', bg).value);
    fd.append('month', $('#wMonth', bg).value);
    fd.append('mapping', JSON.stringify(mapping));
    fd.append('headerRow', $('#wHeader', bg).value);
    try {
      const r = await api(cpath('/banks/import'), { method: 'POST', form: fd });
      bg.remove();
      modal({
        title: 'Resultado de la importación',
        body: `<div class="kv"><span>Movimientos insertados</span><span>${num(r.inserted)}</span></div>
          <div class="kv"><span>Duplicados omitidos</span><span>${num(r.skipped)}</span></div>
          <div class="kv"><span>Saldo inicial</span><span>${r.opening === null ? '—' : money(r.opening)}</span></div>
          <div class="kv"><span>Saldo final</span><span>${r.closing === null ? '—' : money(r.closing)}</span></div>
          ${r.duplicatedFile ? '<p class="muted">Este archivo ya se había importado.</p>' : ''}
          ${r.errors?.length ? `<div class="section-title">Filas no reconocidas</div><ul class="reasons">${r.errors.slice(0, 8).map((e) => `<li>Fila ${e.row}: ${esc(e.reason)}</li>`).join('')}</ul>` : ''}`,
        footer: '<button class="btn" data-close>Cerrar</button>',
      });
      VIEWS.bancos.render();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}

/* ----------------------------- CONTABILIZADOR ---------------------------- */

const C = { txId: null, tx: null, candidates: [], selected: new Map(), proposal: null, accounts: [], txList: [], filter: { status: '', text: '', bankAccountId: '' } };

VIEWS.contabilizador = {
  async render() {
    setHead('Contabilizador', 'Movimiento bancario → factura → póliza, con explicación de cada propuesta');
    setActions(`
      <button class="btn" id="cRefresh">Actualizar</button>
      <button class="btn" id="cAuto">Contabilización automática</button>
      <button class="btn" id="cBulk">Vista previa masiva</button>
      <span class="sep"></span>
      <button class="btn" id="cTransfer">Detectar transferencias internas</button>
      <button class="btn" id="cRules">Reglas contables</button>`);
    setAside('');
    C.accounts = await api(cpath('/accounts'));
    setContent(`<div class="contab">
      <section class="pane">
        <header>Panel A · Movimientos bancarios <span class="muted" id="cCount"></span></header>
        <div style="padding:6px;border-bottom:1px solid var(--line);display:flex;gap:6px;flex-wrap:wrap">
          <input id="cText" placeholder="Concepto, referencia…" style="flex:1;min-width:110px;padding:4px 6px;border:1px solid var(--line)">
          <select id="cStatus" style="padding:4px"><option value="">Todos</option><option value="sin_contabilizar">Sin contabilizar</option><option value="pendiente_identificacion">Pendiente</option><option value="identificado">Identificado</option><option value="asociado_cfdi">Asociado CFDI</option><option value="asociado_poliza">Con póliza</option></select>
        </div>
        <div class="scroll" id="cTxList"></div>
      </section>
      <section class="pane">
        <header>Panel B · Buscador de CFDI <span class="muted" id="cCandCount"></span></header>
        <div class="scroll" id="cCandidates"><div class="empty">Seleccione un movimiento para ver candidatos.</div></div>
      </section>
      <section class="pane">
        <header>Panel D · Propuesta de póliza <span class="muted" id="cConf"></span></header>
        <div class="scroll" id="cProposal"><div class="empty">Sin propuesta.</div></div>
        <div class="totals" id="cTotals"></div>
        <div class="actions" id="cActions"></div>
      </section>
    </div>`);
    $('#cRefresh').addEventListener('click', () => loadTx());
    $('#cText').addEventListener('input', () => {
      C.filter.text = $('#cText').value;
      clearTimeout(window.__ct);
      window.__ct = setTimeout(loadTx, 300);
    });
    $('#cStatus').addEventListener('change', () => {
      C.filter.status = $('#cStatus').value;
      loadTx();
    });
    $('#cAuto').addEventListener('click', autoContabilizar);
    $('#cBulk').addEventListener('click', bulkPreview);
    $('#cTransfer').addEventListener('click', async () => {
      const r = await api(cpath('/contab/transfers/detect'), { method: 'POST', body: { from: `${state.year}-${String(state.month).padStart(2, '0')}-01` } });
      toast(`${r.marked} pares marcados como transferencia interna`, 'ok');
      loadTx();
    });
    $('#cRules').addEventListener('click', showRules);
    await loadTx();
  },
};

async function loadTx() {
  const q = new URLSearchParams({ limit: 200 });
  q.set('from', `${state.year}-${String(state.month).padStart(2, '0')}-01`);
  q.set('to', `${state.year}-${String(state.month).padStart(2, '0')}-${new Date(Date.UTC(state.year, state.month, 0)).getUTCDate()}`);
  if (C.filter.text) q.set('text', C.filter.text);
  if (C.filter.status) q.set('status', C.filter.status);
  const data = await api(cpath(`/transactions?${q}`));
  C.txList = data.rows;
  $('#cCount').textContent = `${data.total}`;
  $('#cTxList').innerHTML = data.rows.length
    ? `<table class="grid mini"><thead><tr><th style="width:56px">Fecha</th><th>Descripción</th><th class="num" style="width:74px">Importe</th><th style="width:92px">Estado</th></tr></thead><tbody>
      ${data.rows
        .map(
          (t) => `<tr data-tx="${t.id}" class="${C.txId === t.id ? 'selected' : ''}">
            <td class="nowrap">${dateMX(t.date)}</td>
            <td class="desc-tx">${esc(String(t.description || '').slice(0, 34))}<div class="muted mono" style="font-size:10px">${esc(t.reference || '')}</div></td>
            <td class="num">${money(t.amount)}</td>
            <td>${t.poliza_id ? badge(`Póliza ${t.poliza_type}-${t.poliza_number}`, 'ok') : badge(ETIQUETA_TX[t.status] || t.status.replace(/_/g, ' '), 'warn')}</td>
          </tr>`,
        )
        .join('')}</tbody></table>`
    : '<div class="empty">Sin movimientos en el periodo</div>';
  $$('#cTxList tr[data-tx]').forEach((tr) => tr.addEventListener('click', () => selectTransaction(Number(tr.dataset.tx))));
  if (C.txId) selectTransaction(C.txId);
}

async function selectTransaction(id) {
  C.txId = id;
  C.selected = new Map();
  const tx = C.txList.find((t) => t.id === id);
  C.tx = tx || null;
  $$('#cTxList tr[data-tx]').forEach((tr) => tr.classList.toggle('selected', Number(tr.dataset.tx) === id));
  const sug = await api(cpath(`/contab/suggest/${id}`));
  C.candidates = sug.candidates;
  C.direction = sug.direction;
  $('#cCandCount').textContent = `${sug.candidates.length} candidatos`;
  $('#cCandidates').innerHTML = sug.candidates.length
    ? sug.candidates
        .map(
          (c) => `<div style="padding:8px;border-bottom:1px solid var(--line-2)" data-cand="${c.cfdi_id}">
        <div class="row-gap" style="justify-content:space-between">
          <label class="row-gap" style="gap:6px;font-size:12px">
            <input type="checkbox" data-check="${c.cfdi_id}">
            <strong>${esc(c.nombre || c.rfc)}</strong>
          </label>
          ${badge(`Nivel ${c.level} · ${c.score}`, c.level === 'A' ? 'ok' : c.level === 'B' ? 'warn' : 'bad')}
        </div>
        <div class="muted" style="font-size:11px;margin:3px 0">
          ${dateMX(c.fecha)} · Total ${money(c.total)} · Pendiente ${money(c.pending)} · ${esc(c.metodo_pago || '')}
        </div>
        <ul class="reasons">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        <div class="row-gap" style="margin-top:4px">
          <button class="btn sm" data-xml="${c.cfdi_id}">XML</button>
          <button class="btn sm" data-ver="${c.cfdi_id}">Ver ficha</button>
        </div>
      </div>`,
        )
        .join('')
    : '<div class="empty">Sin candidatos. Use el buscador global o cree una regla contable.</div>';

  $$('#cCandidates [data-check]').forEach((chk) =>
    chk.addEventListener('change', () => {
      const cid = Number(chk.dataset.check);
      if (chk.checked) {
        const cand = C.candidates.find((x) => x.cfdi_id === cid);
        C.selected.set(cid, Math.min(cand.pending, Math.abs(Number(C.tx.amount))));
      } else C.selected.delete(cid);
      refreshProposal();
    }),
  );
  $$('#cCandidates [data-ver]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openCfdi(Number(b.dataset.ver)); }));
  $$('#cCandidates [data-xml]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const res = await fetch(`/api${cpath(`/cfdi/${b.dataset.xml}/xml`)}`, { credentials: 'same-origin' });
      const text = await res.text();
      modal({ title: 'XML', wide: true, body: `<pre class="xml">${esc(text)}</pre>`, footer: '<button class="btn" data-close>Cerrar</button>' });
    }),
  );
  await refreshProposal();
}

async function refreshProposal() {
  if (!C.txId) return;
  const cfdiIds = [...C.selected.keys()];
  const amounts = Object.fromEntries([...C.selected.entries()].map(([k, v]) => [k, v / 100]));
  try {
    C.proposal = await api(cpath('/contab/proposal'), { method: 'POST', body: { transactionId: C.txId, cfdiIds, amounts } });
  } catch (e) {
    toast(e.message, 'err');
    return;
  }
  drawProposal();
}

function drawProposal() {
  const p = C.proposal;
  if (!p) {
    $('#cProposal').innerHTML = '<div class="empty">Sin propuesta.</div>';
    $('#cTotals').innerHTML = '';
    $('#cActions').innerHTML = '';
    $('#cConf').textContent = '';
    return;
  }
  $('#cConf').textContent = `confianza ${p.confidence}`;
  const rows = p.lines.map((l, i) => ({ ...l, i }));
  $('#cProposal').innerHTML = `
    ${p.warnings.length ? `<div style="padding:8px 10px;background:#fdf6e8;border-bottom:1px solid #e8d3ad"><ul class="reasons">${p.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    <div class="propuesta" style="padding:6px">
      <table class="grid mini"><thead><tr><th>Cuenta</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>
      ${rows
        .map(
          (l) => `<tr data-line="${l.i}">
          <td><select class="cuenta" data-acc="${l.i}">${C.accounts
            .filter((a) => a.is_postable && a.is_active)
            .map((a) => `<option value="${a.id}" ${a.id === l.account_id ? 'selected' : ''}>${esc(a.code)} ${esc(a.name.slice(0, 28))}</option>`)
            .join('')}</select></td>
          <td class="num"><input class="importe" data-debit="${l.i}" value="${l.debit ? (l.debit / 100).toFixed(2) : ''}"></td>
          <td class="num"><input class="importe" data-credit="${l.i}" value="${l.credit ? (l.credit / 100).toFixed(2) : ''}"></td>
        </tr>`,
        )
        .join('')}</tbody></table>
    </div>`;
  const debit = p.lines.reduce((a, l) => a + Number(l.debit || 0), 0);
  const credit = p.lines.reduce((a, l) => a + Number(l.credit || 0), 0);
  $('#cTotals').innerHTML = `
    <div class="row"><span>Importe del movimiento</span><span>${money(p.bankAmount)}</span></div>
    <div class="row"><span>Facturas aplicadas</span><span>${money(p.applied)}</span></div>
    <div class="row diff ${p.difference ? 'alert' : ''}"><span>Diferencia</span><span>${money(p.difference)}</span></div>
    <div class="row big"><span>Cargos / Abonos</span><span>${money(debit)} / ${money(credit)}</span></div>
    <div class="row"><span>${debit === credit && debit > 0 ? 'Póliza cuadrada' : 'Póliza NO cuadra'}</span><span>${esc(p.type === 'I' ? 'Ingreso' : 'Egreso')} · ${dateMX(p.date)}</span></div>`;
  $('#cActions').innerHTML = `
    <button class="btn primary" id="cCommit" ${!(debit === credit && debit > 0) ? 'disabled' : ''}>Generar y contabilizar</button>
    <button class="btn" id="cDraft">Guardar borrador</button>
    <button class="btn" id="cAssoc">Solo asociar</button>
    <button class="btn" id="cPending">Marcar pendiente</button>
    <button class="btn" id="cOpenPol">Consultar póliza</button>`;
  $$('#cProposal [data-acc]').forEach((sel) =>
    sel.addEventListener('change', () => {
      const i = Number(sel.dataset.acc);
      const acc = C.accounts.find((a) => a.id === Number(sel.value));
      C.proposal.lines[i].account_id = Number(sel.value);
      C.proposal.lines[i].account_code = acc?.code;
    }),
  );
  $$('#cProposal [data-debit]').forEach((inp) =>
    inp.addEventListener('change', () => {
      const i = Number(inp.dataset.debit);
      C.proposal.lines[i].debit = Math.round(Number(inp.value || 0) * 100);
      C.proposal.lines[i].credit = 0;
      drawProposal();
    }),
  );
  $$('#cProposal [data-credit]').forEach((inp) =>
    inp.addEventListener('change', () => {
      const i = Number(inp.dataset.credit);
      C.proposal.lines[i].credit = Math.round(Number(inp.value || 0) * 100);
      C.proposal.lines[i].debit = 0;
      drawProposal();
    }),
  );

  $('#cCommit').addEventListener('click', async () => {
    try {
      const r = await api(cpath('/contab/commit'), { method: 'POST', body: { proposal: C.proposal } });
      toast(`Póliza ${r.type}-${r.number} generada`, 'ok');
      C.txId = null;
      await loadTx();
      $('#cCandidates').innerHTML = '<div class="empty">Movimiento contabilizado. Seleccione otro.</div>';
      $('#cProposal').innerHTML = '<div class="empty">Sin propuesta.</div>';
      $('#cTotals').innerHTML = '';
      $('#cActions').innerHTML = '';
    } catch (e) {
      toast(e.message + (e.details ? ': ' + (Array.isArray(e.details) ? e.details.join(' ') : JSON.stringify(e.details)) : ''), 'err');
    }
  });
  $('#cDraft').addEventListener('click', async () => {
    try {
      const lines = C.proposal.lines.map((l) => ({ account_id: l.account_id, debit: l.debit / 100, credit: l.credit / 100, reference: l.reference, beneficiary: l.beneficiary, rfc: l.rfc, cfdi_uuid: l.cfdi_uuid, concept: l.concept }));
      const r = await api(cpath('/polizas'), { method: 'POST', body: { type: C.proposal.type, date: C.proposal.date, concept: C.proposal.concept, lines } });
      toast(`Borrador ${r.type}-${r.number} guardado`, 'ok');
      await loadTx();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
  $('#cAssoc').addEventListener('click', async () => {
    if (!C.selected.size) return toast('Seleccione al menos una factura', 'err');
    try {
      const links = [...C.selected.entries()].map(([cfdiId, amount]) => ({ cfdiId, amount, reasons: C.candidates.find((c) => c.cfdi_id === cfdiId)?.reasons || [] }));
      const r = await api(cpath('/contab/associate'), { method: 'POST', body: { transactionId: C.txId, links } });
      toast(`Asociado. Diferencia: ${money(r.difference)}`, 'ok');
      await loadTx();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
  $('#cPending').addEventListener('click', async () => {
    toast('Movimiento marcado para revisión. No se generó póliza.');
  });
  $('#cOpenPol').addEventListener('click', async () => {
    if (C.tx?.poliza_id) openPoliza(C.tx.poliza_id);
    else {
      const row = C.txList.find((t) => t.id === C.txId);
      if (row?.poliza_id) openPoliza(row.poliza_id);
      else toast('El movimiento aún no tiene póliza', 'err');
    }
  });
}

async function autoContabilizar() {
  const ids = C.txList.filter((t) => !t.poliza_id).map((t) => t.id);
  if (!ids.length) return toast('No hay movimientos sin póliza', 'err');
  const ok = await confirmDialog(`Se intentará contabilizar ${ids.length} movimientos con evidencia suficiente (nivel A o regla aprobada). Los demás quedarán pendientes. ¿Continuar?`, { okText: 'Contabilizar' });
  if (!ok) return;
  try {
    const r = await api(cpath('/contab/auto'), { method: 'POST', body: { transactionIds: ids, minConfidence: 85 } });
    modal({
      title: 'Contabilización automática',
      body: `<div class="kv"><span>Procesados</span><span>${r.processed}</span></div>
        <div class="kv"><span>Contabilizados</span><span>${r.committed}</span></div>
        <div class="kv"><span>Pendientes de revisión</span><span>${r.pending}</span></div>
        <div class="section-title">Detalle</div>
        <table class="grid"><thead><tr><th>Movimiento</th><th>Resultado</th><th>Motivo</th></tr></thead><tbody>
        ${r.details.map((d) => `<tr><td class="mono">${d.transactionId}</td><td>${badge(d.status, d.status === 'contabilizado' ? 'ok' : 'warn')}</td><td>${esc((d.reasons || [d.reason]).filter(Boolean).join(' ').slice(0, 90))}</td></tr>`).join('')}
        </tbody></table>`,
      wide: true,
      footer: '<button class="btn" data-close>Cerrar</button>',
    });
    await loadTx();
  } catch (e) {
    toast(e.message, 'err');
  }
}

async function bulkPreview() {
  const r = await api(cpath(`/contab/bulk-preview?from=${state.year}-${String(state.month).padStart(2, '0')}-01`));
  const bg = modal({
    title: 'Vista previa de contabilización masiva',
    wide: true,
    body: `<div class="cards"><div class="card"><div class="label">Movimientos sin póliza</div><div class="value">${r.total}</div></div>
      <div class="card good"><div class="label">Se generarían</div><div class="value">${r.willGenerate}</div></div></div>
      <table class="grid"><thead><tr><th>Fecha</th><th>Descripción</th><th class="num">Importe</th><th>Nivel</th><th>Factura</th><th>Motivo</th></tr></thead><tbody>
      ${r.list.map((x) => `<tr><td class="nowrap">${dateMX(x.date)}</td><td>${esc(String(x.description || '').slice(0, 40))}</td><td class="num">${money(x.amount)}</td><td>${badge(x.bestLevel || '—', x.bestLevel === 'A' ? 'ok' : 'warn')}</td><td class="mono">${x.cfdi ? esc(x.cfdi.uuid.slice(0, 8)) : '—'}</td><td>${esc((x.reasons[0] || '').slice(0, 70))}</td></tr>`).join('')}
      </tbody></table>`,
    footer: '<button class="btn" data-close>Cerrar</button><button class="btn primary" id="bulkGo">Contabilizar los de nivel A</button>',
  });
  $('#bulkGo', bg).addEventListener('click', async () => {
    bg.remove();
    await autoContabilizar();
  });
}

async function showRules() {
  const [rules, mined] = await Promise.all([api(cpath('/rules')), api(cpath('/rules/mine'))]);
  modal({
    title: 'Reglas contables',
    wide: true,
    body: `<p class="muted">Las reglas se aplican por prioridad. Sólo una regla aprobada habilita contabilización automática.</p>
      <table class="grid"><thead><tr><th>Prioridad</th><th>Nombre</th><th>Condición</th><th>Acción</th><th>Evidencia</th><th>Aprobada</th></tr></thead><tbody>
      ${rules.map((r) => `<tr><td>${r.priority}</td><td>${esc(r.name)}</td><td class="mono" style="font-size:10.5px">${esc(String(r.conditions).slice(0, 60))}</td><td class="mono" style="font-size:10.5px">${esc(String(r.actions).slice(0, 60))}</td><td class="num">${r.evidence_count}</td><td>${r.approved_at ? badge('Sí', 'ok') : badge('No', 'warn')}</td></tr>`).join('')}
      </tbody></table>
      <div class="section-title">Candidatas detectadas en el historial (${mined.length})</div>
      ${mined.length ? `<ul class="reasons">${mined.map((m) => `<li>${esc(m.pattern)} → cuenta ${m.account.code} (${m.evidence} casos, ${m.consistency}% consistencia)</li>`).join('')}</ul>` : '<p class="muted">Sin patrones suficientes todavía.</p>'}`,
    footer: '<button class="btn" data-close>Cerrar</button>',
  });
}

/* -------------------------------- Pólizas -------------------------------- */

VIEWS.polizas = {
  async render() {
    setHead('Pólizas contables', 'Partida doble validada · periodos cerrados bloqueados');
    setActions(`<button class="btn primary" id="pNew">Nueva póliza</button>
      <button class="btn" id="pTeclado">Capturar con teclado</button>
      <span class="sep"></span>
      <button class="btn" id="pContpaqi">Exportar CONTPAQi (TXT)</button>
      <button class="btn" id="polXls">Excel de pólizas</button>
      <button class="btn" id="pXlsx">Exportar Excel</button>
      <button class="btn sm" id="pExpand">Desplegar todas</button>
      <button class="btn sm" id="pCollapse">Contraer todas</button>`);
    setAside(`<h3>Reglas</h3>
      <p class="muted" style="font-size:11.5px;line-height:1.6">Cargos = abonos siempre. Una póliza contabilizada no se edita: se revierte con una contra-póliza, que queda auditada.</p>`);
    setContent(`<div class="filters tight">
      <input id="pq" placeholder="Concepto o número" style="width:140px">
      <select id="ptype" style="max-width:120px"><option value="">Todos los tipos</option><option value="I">Ingresos</option><option value="E">Egresos</option><option value="D">Diario</option></select>
      <select id="pstatus" style="max-width:150px"><option value="">Todos los estados</option><option value="borrador">Borrador</option><option value="pendiente_revision">Pendiente de revisión</option><option value="autorizada">Autorizada</option><option value="contabilizada">Contabilizada</option><option value="cancelada">Cancelada</option></select>
      <label>Desde <input type="date" id="pfrom"></label>
      <label>Hasta <input type="date" id="pto"></label>
      <button class="btn sm" id="papply">Filtrar</button>
    </div><div id="pTable"></div>`);
    // Pestañas por categoría con contador; la clasificación es por RFC de la empresa.
    const counters = await api(cpath('/cfdi-counters'));
    const CATS = [
      ['', 'Todas', null],
      ['ingresos', 'Ingresos', counters.ingresos],
      ['egresos', 'Egresos', counters.egresos],
      ['notas', 'Notas de crédito', counters.notas],
      ['pagosEmitidos', 'Pagos emitidos', counters.pagosEmitidos],
      ['pagosRecibidos', 'Pagos recibidos', counters.pagosRecibidos],
      ['nomina', 'Nómina', counters.nomina],
      ['traslado', 'Traslado', counters.traslado],
    ];
    $('#cfdiTabs').innerHTML = CATS.map(([id, label, n]) => `<button class="btn sm${state.cfdiCat === id || (!state.cfdiCat && !id) ? ' primary' : ''}" data-cat="${id}">${label}${n === null ? '' : ` <span class="mono">${n}</span>`}</button>`).join('');
    $$('#cfdiTabs [data-cat]').forEach((b) => b.addEventListener('click', () => {
      state.cfdiCat = b.dataset.cat || '';
      VIEWS.cfdi.render();
    }));
    const load = async () => {
      const q = new URLSearchParams({ limit: 200 });
      if ($('#pq').value) q.set('text', $('#pq').value);
      if ($('#ptype').value) q.set('type', $('#ptype').value);
      if ($('#pstatus').value) q.set('status', $('#pstatus').value);
      if ($('#pfrom').value) q.set('from', $('#pfrom').value);
      if ($('#pto').value) q.set('to', $('#pto').value);
      const data = await api(cpath(`/polizas?${q}`));
      $('#pTable').innerHTML = table({
        columns: [
          { header: 'Tipo', render: (p) => ({ I: 'Ingresos', E: 'Egresos', D: 'Diario' }[p.type]) },
          { header: 'Número', key: 'number', num: true },
          { header: 'Fecha', render: (p) => dateMX(p.date) },
          { header: 'Concepto', render: (p) => esc(String(p.concept).slice(0, 70)) },
          { header: 'Partidas', key: 'lines_count', num: true },
          { header: 'Cargos', num: true, render: (p) => money(p.total_debit) },
          { header: 'Abonos', num: true, render: (p) => money(p.total_credit) },
          { header: 'Estado', render: (p) => polizaBadge(p.status) },
          { header: 'Origen', render: (p) => badge(p.source, 'mute') },
        ],
        rows: data.rows,
        empty: 'Sin pólizas con ese filtro',
      });
      bindTable($('#content'), (i) => openPoliza(data.rows[i].id));
      // Despliegue de partidas sin salir de la lista.
      const filas = $$('#content table.grid tbody tr');
      filas.forEach((tr, i) => {
        const btn = document.createElement('button');
        btn.className = 'btn sm';
        btn.textContent = '▸';
        btn.title = 'Ver partidas';
        btn.style.marginRight = '4px';
        tr.firstElementChild?.prepend(btn);
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const abierta = tr.nextElementSibling?.classList?.contains('fila-partidas');
          if (abierta) { tr.nextElementSibling.remove(); btn.textContent = '▸'; return; }
          const d = await api(cpath(`/polizas/${data.rows[i].id}`));
          const lineas = d.lines.map((l) => `<tr><td class="mono">${esc(l.account_code)}</td><td>${esc(l.account_name || '')}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td><td>${esc(l.concept || '')}</td><td class="mono">${esc(l.cfdi_uuid ? l.cfdi_uuid.slice(0, 8) : '')}</td></tr>`).join('');
          const cargos = d.lines.reduce((a, l) => a + Number(l.debit || 0), 0);
          const abonos = d.lines.reduce((a, l) => a + Number(l.credit || 0), 0);
          const fila = document.createElement('tr');
          fila.className = 'fila-partidas';
          fila.innerHTML = `<td colspan="${data.rows[i] ? 99 : 9}" style="background:var(--bg-2)">
            <table class="grid mini"><thead><tr><th>Cuenta</th><th>Nombre</th><th class="num">Cargo</th><th class="num">Abono</th><th>Concepto</th><th>CFDI</th></tr></thead>
            <tbody>${lineas}</tbody>
            <tfoot><tr><td colspan="2"><strong>Totales</strong></td><td class="num mono">${money(cargos)}</td><td class="num mono">${money(abonos)}</td><td colspan="2">${cargos === abonos ? '<span class="badge ok">Cuadrada</span>' : '<span class="badge danger">Descuadrada</span>'}</td></tr></tfoot></table></td>`;
          tr.after(fila);
          btn.textContent = '▾';
        });
      });
    };
    $('#papply').addEventListener('click', load);
    $('#pNew').addEventListener('click', nuevaPoliza);
    $('#pTeclado').addEventListener('click', () => go('captura'));
    $('#polXls').addEventListener('click', async () => {
      try { await download(cpath(`/polizas/export.xlsx?year=${state.year}&month=${state.month}`), 'polizas.xlsx'); toast('Excel de pólizas generado'); } catch (e) { toast(e.message, 'error'); }
    });
    $('#pContpaqi').addEventListener('click', () => {
      const from = `${state.year}-${String(state.month).padStart(2, '0')}-01`;
      const to = `${state.year}-${String(state.month).padStart(2, '0')}-${new Date(Date.UTC(state.year, state.month, 0)).getUTCDate()}`;
      download(cpath(`/polizas/export/contpaqi.txt?from=${from}&to=${to}`), `polizas_contpaqi_${from}_${to}.txt`);
    });
    $('#pXlsx').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=xlsx`), 'balanza.xlsx'));
    await load();
  },
};

async function openPoliza(id) {
  const p = await api(cpath(`/polizas/${id}`));
  const bg = modal({
    title: `Póliza ${p.type}-${p.number} · ${dateMX(p.date)}`,
    wide: true,
    body: `
      <div class="form-grid" style="margin-bottom:8px">
        <div><label>Concepto</label><div>${esc(p.concept)}</div></div>
        <div><label>Estado</label><div>${polizaBadge(p.status)}</div></div>
        <div><label>Origen</label><div>${esc(p.source)} ${p.origin_ref ? `<span class="mono muted">${esc(p.origin_ref)}</span>` : ''}</div></div>
        <div><label>Versión</label><div>${p.version}</div></div>
      </div>
      <table class="grid"><thead><tr><th>#</th><th>Cuenta</th><th>Nombre</th><th>Concepto</th><th>UUID</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>
        ${p.lines
          .map(
            (l) => `<tr><td>${l.line_no}</td><td class="mono">${esc(l.account_code)}</td><td>${esc(l.account_name)}</td><td>${esc(l.concept || '')}</td><td class="mono" style="font-size:10px">${l.cfdi_uuid ? esc(l.cfdi_uuid.slice(0, 8)) : ''}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td></tr>`,
          )
          .join('')}
      </tbody><tfoot><tr><td colspan="5">Totales</td><td class="num">${money(p.total_debit)}</td><td class="num">${money(p.total_credit)}</td></tr></tfoot></table>
      ${p.cfdis.length ? `<div class="section-title">CFDI relacionados</div><table class="grid"><thead><tr><th>UUID</th><th>Tercero</th><th>Relación</th><th class="num">Importe</th></tr></thead><tbody>${p.cfdis.map((c) => `<tr><td class="mono">${esc(c.uuid)}</td><td>${esc(c.nombre_emisor)}</td><td>${badge(c.relation, 'info')}</td><td class="num">${money(c.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${p.transactions.length ? `<div class="section-title">Movimientos bancarios</div>${p.transactions.map((t) => `<div class="kv"><span>${dateMX(t.date)} ${esc(t.description)}</span><span>${money(t.amount)}</span></div>`).join('')}` : ''}`,
    footer: `
      ${p.status === 'borrador' || p.status === 'pendiente_revision' ? '<button class="btn" id="pAuth">Autorizar</button><button class="btn primary" id="pPost">Contabilizar</button>' : ''}
      ${p.status === 'autorizada' ? '<button class="btn primary" id="pPost">Contabilizar</button>' : ''}
      ${p.status === 'contabilizada' ? '<button class="btn danger" id="pRev">Revertir</button>' : ''}
      <button class="btn" data-close>Cerrar</button>`,
  });
  const act = async (status) => {
    try {
      await api(cpath(`/polizas/${id}/status`), { method: 'POST', body: { status } });
      toast(`Póliza ${status}`, 'ok');
      bg.remove();
      VIEWS.polizas.render();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  $('#pAuth', bg)?.addEventListener('click', () => act('autorizada'));
  $('#pPost', bg)?.addEventListener('click', () => act('contabilizada'));
  $('#pRev', bg)?.addEventListener('click', async () => {
    const reason = prompt('Motivo de la reversión:');
    if (!reason) return;
    try {
      await api(cpath(`/polizas/${id}/reverse`), { method: 'POST', body: { reason } });
      toast('Póliza revertida con contra-póliza', 'ok');
      bg.remove();
      VIEWS.polizas.render();
    } catch (e) {
      toast(e.message, 'err');
    }
  });
}

async function nuevaPoliza() {
  const accounts = await api(cpath('/accounts'));
  const bg = modal({
    title: 'Nueva póliza',
    wide: true,
    body: `<div class="form-grid">
      <div><label>Tipo</label><select id="npType"><option value="D">Diario</option><option value="I">Ingresos</option><option value="E">Egresos</option></select></div>
      <div><label>Fecha</label><input id="npDate" type="date" value="${state.year}-${String(state.month).padStart(2, '0')}-01"></div>
      <div class="full"><label>Concepto</label><input id="npConcept"></div>
    </div>
    <div class="section-title">Partidas</div>
    <table class="grid" id="npLines"><thead><tr><th>Cuenta</th><th class="num">Cargo</th><th class="num">Abono</th><th></th></tr></thead><tbody></tbody></table>
    <button class="btn sm" id="npAdd" style="margin-top:8px">Agregar partida</button>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="npSave">Guardar</button>',
  });
  const opts = accounts.filter((a) => a.is_postable && a.is_active).map((a) => `<option value="${a.id}">${esc(a.code)} ${esc(a.name)}</option>`).join('');
  const addRow = () => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><select>${opts}</select></td><td class="num"><input class="importe" style="width:110px;text-align:right"></td><td class="num"><input class="importe" style="width:110px;text-align:right"></td><td><button class="btn sm danger">×</button></td>`;
    tr.querySelector('button').addEventListener('click', () => tr.remove());
    $('#npLines tbody', bg).appendChild(tr);
  };
  addRow();
  addRow();
  $('#npAdd', bg).addEventListener('click', addRow);
  $('#npSave', bg).addEventListener('click', async () => {
    const lines = $$('#npLines tbody tr', bg).map((tr) => ({
      account_id: Number($('select', tr).value),
      debit: Number($$('input', tr)[0].value || 0),
      credit: Number($$('input', tr)[1].value || 0),
    }));
    try {
      const r = await api(cpath('/polizas'), { method: 'POST', body: { type: $('#npType', bg).value, date: $('#npDate', bg).value, concept: $('#npConcept', bg).value, lines } });
      bg.remove();
      toast(`Póliza ${r.type}-${r.number} creada`, 'ok');
      VIEWS.polizas.render();
    } catch (e) {
      toast(e.message + (e.details ? ': ' + e.details.join(' ') : ''), 'err');
    }
  });
}

/* ------------------------------ Provisiones ------------------------------ */

VIEWS.provisiones = {
  async render() {
    setHead('Provisiones contables', 'Ingresos, egresos y nómina desde CFDI · sin duplicar el pago');
    setActions(`<button class="btn primary" id="prApply">Generar provisiones del periodo</button>
      <button class="btn" id="prRefresh">Recalcular vista previa</button>`);
    setAside(`<h3>Diferencia clave</h3><p class="muted" style="font-size:11.5px;line-height:1.6">La provisión reconoce el hecho económico del CFDI; el pago bancario cancela el pasivo o el activo. Por eso el mismo UUID aparece en ambos sin ser duplicado. Los complementos de pago no se provisionan.</p>`);
    const rows = await api(cpath(`/provisions/preview?year=${state.year}&month=${state.month}`));
    const totals = rows.reduce((a, r) => ({ ...a, [r.kind]: (a[r.kind] || 0) + r.total }), {});
    setContent(`
      <div class="cards">
        <div class="card"><div class="label">Ingresos</div><div class="value">${money(totals.ingreso || 0)}</div><div class="sub">${rows.filter((r) => r.kind === 'ingreso').length} documentos</div></div>
        <div class="card"><div class="label">Egresos</div><div class="value">${money(totals.egreso || 0)}</div><div class="sub">${rows.filter((r) => r.kind === 'egreso').length} documentos</div></div>
        <div class="card"><div class="label">Nómina</div><div class="value">${money(totals.nomina || 0)}</div><div class="sub">${rows.filter((r) => r.kind === 'nomina').length} documentos</div></div>
        <div class="card"><div class="label">Notas de crédito</div><div class="value">${money((totals.nota_credito_emitida || 0) + (totals.nota_credito_recibida || 0))}</div><div class="sub">${rows.filter((r) => r.kind.startsWith('nota')).length} documentos</div></div>
      </div>
      ${table({
        columns: [
          { header: 'Fecha', render: (r) => dateMX(r.fecha) },
          { header: 'Tipo', render: (r) => badge(r.kind.replace(/_/g, ' '), 'info') },
          { header: 'Tercero', render: (r) => esc(r.nombre || r.rfc || '') },
          { header: 'RFC', render: (r) => esc(r.rfc || ''), mono: true },
          { header: 'UUID', render: (r) => `<span class="mono" title="${esc(r.uuid)}">${esc(r.uuid.slice(0, 8))}…</span>` },
          { header: 'Referencia', render: (c) => esc(c.referencia || '') },
          { header: 'Total', num: true, render: (r) => money(r.total) },
          { header: 'Estado', render: (r) => badge(r.status, r.status === 'aplicada' ? 'ok' : r.status === 'propuesta' ? 'warn' : r.status === 'descuadrada' ? 'bad' : 'mute') },
          { header: 'Observaciones', render: (r) => `<span class="muted" style="font-size:11px">${esc((r.warnings || [])[0] || '')}</span>` },
        ],
        rows,
        empty: 'No hay CFDI provisionables en el periodo',
      })}`);
    $('#prRefresh').addEventListener('click', () => VIEWS.provisiones.render());
    $('#prApply').addEventListener('click', async () => {
      const ok = await confirmDialog(`Se generarán y contabilizarán las provisiones pendientes de ${periodLabel()}. ¿Continuar?`, { okText: 'Generar' });
      if (!ok) return;
      try {
        const r = await api(cpath('/provisions/apply'), { method: 'POST', body: { year: state.year, month: state.month } });
        modal({
          title: 'Provisiones generadas',
          body: `<div class="kv"><span>Pólizas creadas</span><span>${r.creadas}</span></div><div class="kv"><span>Omitidas (ya existían)</span><span>${r.omitidas}</span></div>
            ${r.errores.length ? `<div class="section-title">Errores</div><ul class="reasons">${r.errores.map((e) => `<li>${esc(e.uuid)}: ${esc(e.reason)}</li>`).join('')}</ul>` : ''}`,
          footer: '<button class="btn" data-close>Cerrar</button>',
        });
        VIEWS.provisiones.render();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  },
};

/* ---------------------------- Conciliación ------------------------------ */

VIEWS.conciliacion = {
  async render() {
    setHead('Conciliación bancaria', 'Saldo del estado de cuenta contra movimientos registrados');
    setActions('<button class="btn" id="coRefresh">Actualizar</button><button class="btn" id="coProcess">Preparar conciliación del mes</button>');
    setAside(`<h3>Criterio</h3><p class="muted" style="font-size:11.5px;line-height:1.6">La conciliación se prepara con el saldo final del estado de cuenta y la suma de movimientos. Las diferencias no se ajustan solas: se listan para revisión.</p>`);
    const rows = await api(cpath('/reconciliation'));
    setContent(table({
      columns: [
        { header: 'Periodo', render: (r) => `${MESES[r.month - 1]} ${r.year}` },
        { header: 'Banco', render: (r) => esc(`${r.bank_name} ${r.alias || ''}`) },
        { header: 'Saldo banco', num: true, render: (r) => money(r.bank_balance) },
        { header: 'Movimientos', num: true, render: (r) => money(r.ledger_balance) },
        { header: 'Diferencia', num: true, render: (r) => money(r.difference) },
        { header: 'Sin póliza', num: true, render: (r) => r.unmatched_count },
        { header: 'Estado', render: (r) => badge(r.status, r.status === 'conciliado' ? 'ok' : 'warn') },
      ],
      rows,
      empty: 'Sin conciliaciones preparadas. Ejecute "Preparar conciliación del mes".',
    }));
    $('#coRefresh').addEventListener('click', () => VIEWS.conciliacion.render());
    $('#coProcess').addEventListener('click', runMonthly);
  },
};

/* --------------------------------- IA ----------------------------------- */

const AI = { conversationId: null, messages: [], mode: 'contable', fiscal: [] };

VIEWS.ia = {
  async render() {
    const fiscal = AI.mode === 'fiscal';
    setHead(
      fiscal ? 'Asesoría fiscal con fundamento' : 'Asistente contable IA',
      fiscal ? 'Responde sólo con los artículos cargados y cita la fuente' : 'Responde con datos de esta empresa y cita los registros usados',
    );
    setActions(`<button class="btn" id="iaModeContable" ${fiscal ? '' : 'disabled'}>Contable</button>
      <button class="btn" id="iaModeFiscal" ${fiscal ? 'disabled' : ''}>Asesoría fiscal</button>
      <button class="btn" id="iaClear">Nueva conversación</button>`);
    setAside(fiscal
      ? `<h3>Límites</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Responde únicamente con el texto de las leyes cargadas en la plataforma y cita el artículo. No calcula impuestos, no presenta declaraciones y no sustituye la opinión de un especialista. Si no hay fundamento cargado, lo dice en lugar de improvisar.</p>
        <h3 style="margin-top:14px">Ejemplos</h3>
        <ul class="reasons" style="font-size:11px">
          <li>¿Cuándo se considera efectivamente cobrado el IVA?</li>
          <li>¿Qué es una actividad vulnerable?</li>
          <li>¿Cuál es la tasa general del IVA?</li>
        </ul>`
      : `<h3>Privacidad</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Cada consulta se ejecuta con el identificador de esta empresa. El asistente no lee datos de otras empresas ni inventa cifras: si no encuentra registros, lo dice.</p>
        <h3 style="margin-top:14px">Ejemplos</h3>
        <ul class="reasons" style="font-size:11px">
          <li>¿Qué facturas están pendientes de contabilizar?</li>
          <li>¿Qué movimientos bancarios no tienen póliza?</li>
          <li>¿Qué proveedores tienen saldos pendientes?</li>
          <li>Explica la variación de gastos contra el mes anterior</li>
          <li>Prepara la balanza</li>
          <li>Identifica operaciones duplicadas</li>
        </ul>`);

    if (fiscal) {
      setContent(`<div class="panel-block" style="display:flex;flex-direction:column;height:calc(100vh - 210px)">
        <div class="body" id="fiscalLog" style="flex:1;overflow:auto;background:#fbfcfd"></div>
        <div style="border-top:1px solid var(--line);padding:10px;display:flex;gap:8px">
          <input id="fiscalInput" placeholder="Escriba la pregunta fiscal…" style="flex:1;padding:8px;border:1px solid var(--line);border-radius:3px">
          <button class="btn primary" id="fiscalSend">Consultar</button>
        </div>
      </div>`);
      drawFiscal();
      $('#fiscalSend').addEventListener('click', consultarFiscal);
      $('#fiscalInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') consultarFiscal();
      });
    } else {
      setContent(`<div class="panel-block" style="display:flex;flex-direction:column;height:calc(100vh - 210px)">
        <div class="body" id="chatLog" style="flex:1;overflow:auto;background:#fbfcfd"></div>
        <div style="border-top:1px solid var(--line);padding:10px;display:flex;gap:8px">
          <input id="chatInput" placeholder="Escriba su pregunta…" style="flex:1;padding:8px;border:1px solid var(--line);border-radius:3px">
          <button class="btn primary" id="chatSend">Enviar</button>
        </div>
      </div>`);
      AI.messages = [];
      drawChat();
      $('#chatSend').addEventListener('click', sendChat);
      $('#chatInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') sendChat();
      });
    }
    $('#iaModeContable').addEventListener('click', () => { AI.mode = 'contable'; VIEWS.ia.render(); });
    $('#iaModeFiscal').addEventListener('click', () => { AI.mode = 'fiscal'; VIEWS.ia.render(); });
    $('#iaClear').addEventListener('click', () => {
      AI.messages = [];
      AI.conversationId = null;
      AI.fiscal = [];
      VIEWS.ia.render();
    });
  },
};

/** Pinta el histórico de asesoría fiscal con sus citas y el aviso. */
function drawFiscal() {
  const log = $('#fiscalLog');
  if (!log) return;
  log.innerHTML = AI.fiscal.length
    ? AI.fiscal
        .map((m) => {
          if (m.role === 'user') {
            return `<div style="margin-bottom:12px;display:flex;flex-direction:row-reverse">
              <div style="max-width:78%;background:#e8f2f8;border:1px solid var(--line);border-radius:4px;padding:9px 11px">${esc(m.content)}</div>
            </div>`;
          }
          const citas = (m.citas || []).length
            ? `<div class="section-title" style="margin:10px 0 4px">Fundamento citado</div>
               <table class="tbl" style="font-size:11.5px">
                 <thead><tr><th>Clave</th><th>Título</th><th>Publicación</th><th>Enlace</th></tr></thead>
                 <tbody>${m.citas.map((c) => `<tr>
                   <td><strong>${esc(c.clave)}</strong></td>
                   <td>${esc(c.titulo)}</td>
                   <td>${esc(c.publicado || '—')}</td>
                   <td>${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">Abrir fuente</a>` : '—'}</td>
                 </tr>`).join('')}</tbody>
               </table>`
            : '';
          return `<div style="margin-bottom:12px;display:flex">
            <div style="max-width:86%;background:#fff;border:1px solid var(--line);border-radius:4px;padding:9px 11px">
              <div style="white-space:pre-wrap;line-height:1.55">${esc(m.content)}</div>
              ${citas}
              ${m.aviso ? `<div style="margin-top:8px;font-size:11px;color:#8a5a00;background:#fff8e6;border:1px solid #f0dcae;border-radius:3px;padding:6px 8px">${esc(m.aviso)}</div>` : ''}
            </div>
          </div>`;
        })
        .join('')
    : '<div class="empty">Pregunte sobre un tema fiscal: la respuesta se apoya en los artículos cargados y los cita.</div>';
  log.scrollTop = log.scrollHeight;
}

async function consultarFiscal() {
  const input = $('#fiscalInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  AI.fiscal.push({ role: 'user', content: q });
  drawFiscal();
  try {
    const r = await api(cpath('/ia/fiscal'), { method: 'POST', body: { pregunta: q } });
    AI.fiscal.push({ role: 'assistant', content: r.respuesta, citas: r.citas || [], aviso: r.aviso });
  } catch (e) {
    AI.fiscal.push({ role: 'assistant', content: `Error: ${e.message}` });
  }
  drawFiscal();
}

function drawChat() {
  const log = $('#chatLog');
  if (!log) return;
  log.innerHTML = AI.messages.length
    ? AI.messages
        .map(
          (m) => `<div style="margin-bottom:12px;display:flex;gap:8px;flex-direction:${m.role === 'user' ? 'row-reverse' : 'row'}">
        <div style="max-width:78%;background:${m.role === 'user' ? '#e8f2f8' : '#fff'};border:1px solid var(--line);border-radius:4px;padding:9px 11px">
          <div style="white-space:pre-wrap;line-height:1.55">${esc(m.content)}</div>
          ${m.citations?.length ? `<div class="section-title" style="margin:8px 0 3px">Registros</div><ul class="reasons">${m.citations.map((c) => `<li>${esc(c.type)}: ${esc(c.label)}</li>`).join('')}</ul>` : ''}
        </div>
      </div>`,
        )
        .join('')
    : '<div class="empty">Haga una pregunta sobre la contabilidad de esta empresa.</div>';
  log.scrollTop = log.scrollHeight;
}

async function sendChat() {
  const input = $('#chatInput');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  AI.messages.push({ role: 'user', content: q });
  drawChat();
  try {
    const r = await api(cpath('/ai/ask'), { method: 'POST', body: { question: q, conversationId: AI.conversationId, year: state.year, month: state.month } });
    AI.conversationId = r.conversationId;
    AI.messages.push({ role: 'assistant', content: r.answer, citations: r.citations });
  } catch (e) {
    AI.messages.push({ role: 'assistant', content: `Error: ${e.message}` });
  }
  drawChat();
}

/* ------------------------- Contabilidad electrónica ---------------------- */

VIEWS.ce = {
  async render() {
    setHead('Contabilidad electrónica SAT', 'Catálogo, balanza, pólizas, auxiliar de folios y auxiliares');
    setActions(`<button class="btn primary" id="ceGen">Generar archivo</button>
      <button class="btn" id="ceRefresh">Actualizar</button>`);
    setAside(`<h3>Validación</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Cada archivo se valida estructuralmente antes de permitir su descarga. La validación contra el XSD oficial requiere cargar el esquema del SAT; mientras no se haga, el resultado se marca como no validado contra XSD. El archivo se entrega sin sello: el sello exige el CSD del contribuyente.</p>`);
    const rows = await api(cpath('/ce'));
    setContent(table({
      columns: [
        { header: 'Periodo', render: (r) => `${String(r.month).padStart(2, '0')}/${r.year}` },
        { header: 'Archivo', render: (r) => badge(r.kind, 'info') },
        { header: 'Estado', render: (r) => badge(r.status, r.status === 'generado' ? 'ok' : 'bad') },
        { header: 'Generado', render: (r) => dtMX(r.created_at) },
        { header: 'Validación', render: (r) => { const v = JSON.parse(r.validation || '{}'); return `${v.ok ? badge('OK', 'ok') : badge('Con errores', 'bad')} ${v.xsdValidated ? '' : badge('sin XSD', 'warn')} ${v.requiresXsdConfirmation ? badge('confirmar estructura', 'warn') : ''}`; } },
        { header: '', render: (r) => `<button class="btn sm" data-dl="${r.id}">Descargar</button>` },
      ],
      rows,
      empty: 'Sin archivos generados',
    }));
    $$('#content [data-dl]').forEach((b) => b.addEventListener('click', () => download(cpath(`/ce/${b.dataset.dl}/download`), `contabilidad_electronica_${b.dataset.dl}.xml`)));

    // XSD cargados y revisión del XML contra el esquema.
    const xsd = await api(cpath('/ce-xsd'));
    $('#content').insertAdjacentHTML('beforeend', `
      <div class="panel-block"><div class="head"><h3>Esquemas XSD</h3></div>
        <div class="body">
          <p class="muted">El XSD oficial lo carga el superadministrador. Con él se revisan el elemento raíz, el namespace, los atributos obligatorios y los elementos permitidos; no es un validador completo del SAT.</p>
          ${xsd.length ? table({ columns: [
            { header: 'Tipo', render: (r) => esc(r.tipo) }, { header: 'Versión', render: (r) => esc(r.version || '—') },
            { header: 'Tamaño', num: true, render: (r) => `${num(r.bytes)} bytes` }, { header: 'SHA-256', render: (r) => `<span class="mono">${esc(String(r.sha256).slice(0, 12))}…</span>` },
            { header: 'Cargado', render: (r) => dtMX(r.created_at) },
          ], rows: xsd, empty: 'Sin XSD cargados' }) : '<p class="muted">Sin XSD cargados: el XML se genera pero se marca «sin XSD».</p>'}
          ${state.user?.is_superadmin ? `<div class="form-grid" style="margin-top:8px">
            <label>Tipo <select id="xsdTipo"><option value="catalogo">Catálogo</option><option value="balanza">Balanza</option><option value="polizas">Pólizas</option><option value="auxfolios">Auxiliar de folios</option><option value="auxctas">Auxiliares de cuentas</option></select></label>
            <label>Archivo .xsd <input type="file" id="xsdFile" accept=".xsd"></label>
            <button class="btn" id="xsdOk">Cargar XSD</button></div>` : ''}
        </div></div>
      <div class="panel-block"><div class="head"><h3>Revisar XML contra el XSD</h3></div>
        <div class="body"><div class="form-grid">
          <label>Tipo <select id="cvKind"><option value="catalogo">Catálogo</option><option value="balanza">Balanza</option><option value="polizas">Pólizas</option><option value="auxfolios">Auxiliar de folios</option><option value="auxcuenta">Auxiliares de cuentas</option></select></label>
          <label>Mes <select id="cvMonth">${MESES.map((m, i) => `<option value="${i + 1}" ${i + 1 === state.month ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
          <label>Año <input id="cvYear" type="number" value="${state.year}"></label>
          <button class="btn primary" id="cvOk">Revisar</button>
        </div><div id="cvRes" class="muted"></div></div></div>`);
    if (state.user?.is_superadmin) {
      const xOk = $('#xsdOk');
      if (xOk) xOk.addEventListener('click', async () => {
        const file = $('#xsdFile').files[0];
        if (!file) { toast('Seleccione el archivo .xsd', 'error'); return; }
        try {
          const r = await uploadFiles(cpath('/ce-xsd'), [file], { tipo: $('#xsdTipo').value });
          toast(`XSD cargado: ${r.elementos} elementos, raíz ${r.root}`);
          VIEWS.ce.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }
    $('#cvOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/ce-validar'), { method: 'POST', body: { kind: $('#cvKind').value, month: Number($('#cvMonth').value), year: Number($('#cvYear').value) } });
        if (!r.cargado) { $('#cvRes').textContent = r.problemas.join(' · '); return; }
        $('#cvRes').innerHTML = `<p>${r.ok ? '<span class="badge ok">sin problemas</span>' : `<span class="badge danger">${r.problemas.length} problema(s)</span>`} ${num(r.revisados)} revisiones contra el XSD de raíz &lt;${esc(r.xsdRoot)}&gt;</p>
          ${r.problemas.length ? `<ul class="bullets">${r.problemas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
      } catch (e) { $('#cvRes').textContent = e.message; }
    });

    $('#ceRefresh').addEventListener('click', () => VIEWS.ce.render());
    $('#ceGen').addEventListener('click', () => {
      const bg = modal({
        title: 'Generar archivo de contabilidad electrónica',
        body: `<div class="form-grid">
          <div class="full"><label>Tipo de archivo</label><select id="ceKind">
            <option value="catalogo">Catálogo de cuentas</option>
            <option value="balanza">Balanza de comprobación</option>
            <option value="polizas">Pólizas del periodo</option>
            <option value="auxfolios">Auxiliar de folios de comprobantes</option>
            <option value="auxcuenta">Auxiliares de cuentas</option>
          </select></div>
          <div><label>Mes</label><select id="ceMonth">${MESES.map((m, i) => `<option value="${i + 1}" ${i + 1 === state.month ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
          <div><label>Año</label><input id="ceYear" type="number" value="${state.year}"></div>
          <div><label>Tipo de envío (balanza)</label><select id="ceEnvio"><option value="N">Normal</option><option value="C">Complementaria</option></select></div>
          <div><label>Tipo de solicitud (pólizas)</label><select id="ceSol"><option value="AF">Acto de fiscalización</option><option value="FC">Fiscalización compulsa</option><option value="DE">Devolución</option><option value="CO">Compensación</option></select></div>
        </div>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ceDo">Generar</button>',
      });
      $('#ceDo', bg).addEventListener('click', async () => {
        try {
          const r = await api(cpath('/ce/generate'), {
            method: 'POST',
            body: { kind: $('#ceKind', bg).value, year: Number($('#ceYear', bg).value), month: Number($('#ceMonth', bg).value), tipoEnvio: $('#ceEnvio', bg).value, tipoSolicitud: $('#ceSol', bg).value },
          });
          bg.remove();
          modal({
            title: 'Archivo generado',
            body: `<div class="kv"><span>Archivo</span><span>${esc(r.filename)}</span></div>
              <div class="kv"><span>Errores</span><span>${r.validation.errors.length}</span></div>
              <div class="kv"><span>Advertencias</span><span>${r.validation.warnings.length}</span></div>
              <div class="kv"><span>Validado contra XSD</span><span>${r.validation.xsdValidated ? 'Sí' : 'No (requiere XSD oficial)'}</span></div>
              ${r.validation.errors.length ? `<div class="section-title">Errores</div><ul class="reasons">${r.validation.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
              ${r.validation.warnings.length ? `<div class="section-title">Advertencias</div><ul class="reasons">${r.validation.warnings.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}`,
            footer: '<button class="btn" data-close>Cerrar</button>',
          });
          VIEWS.ce.render();
        } catch (e) {
          toast(e.message, 'err');
        }
      });
    });
  },
};

/* --------------------------------- DIOT --------------------------------- */

VIEWS.diot = {
  async render() {
    setHead('DIOT', 'Layout vigente 2025+: 54 campos separados por pipe, montos en pesos enteros');
    setActions(`<button class="btn primary" id="dGen">Generar TXT</button>
      <select id="dMode" style="padding:6px 8px;border:1px solid var(--line)"><option value="pagado">Operaciones pagadas</option><option value="facturado">Operaciones facturadas</option></select>
      <button class="btn" id="dRefresh">Calcular</button>`);
    setAside(`<h3>Alcance</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Se toman CFDI recibidos vigentes. Las facturas PPD se reportan en el mes del pago (complemento). Los montos se expresan en pesos enteros. No se incluyen cancelados, nómina ni complementos.</p>`);
    const data = await api(cpath(`/diot/preview?year=${state.year}&month=${state.month}&mode=pagado`));
    setContent(`
      <div class="cards">
        <div class="card"><div class="label">Proveedores</div><div class="value">${data.rows.length}</div></div>
        <div class="card"><div class="label">Base 16%</div><div class="value">${money(data.rows.reduce((a, r) => a + r.valor_16, 0))}</div></div>
        <div class="card"><div class="label">IVA acreditable</div><div class="value">${money(data.rows.reduce((a, r) => a + r.iva_acred_exclusivo_16, 0))}</div></div>
        <div class="card"><div class="label">IVA retenido</div><div class="value">${money(data.rows.reduce((a, r) => a + r.iva_retenido, 0))}</div></div>
      </div>
      ${data.errors.length ? `<div class="panel-block"><h4>Errores de validación</h4><div class="body"><ul class="reasons">${data.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>` : ''}
      ${table({
        columns: [
          { header: 'Tipo', render: (r) => badge(r.tipo_tercero, 'info') },
          { header: 'Operación', render: (r) => esc(r.tipo_operacion), mono: true },
          { header: 'RFC', render: (r) => esc(r.rfc), mono: true },
          { header: 'Proveedor', render: (r) => esc(r.name || '') },
          { header: 'Base 16%', num: true, render: (r) => money(r.valor_16) },
          { header: 'IVA 16%', num: true, render: (r) => money(r.iva_acred_exclusivo_16) },
          { header: 'Exentos', num: true, render: (r) => money(r.exentos) },
          { header: 'Tasa 0%', num: true, render: (r) => money(r.tasa_0) },
          { header: 'Ret. IVA', num: true, render: (r) => money(r.iva_retenido) },
          { header: 'Facturado', num: true, render: (r) => money(r.invoiced_amount) },
          { header: 'Pagado', num: true, render: (r) => money(r.paid_amount) },
        ],
        rows: data.rows,
        empty: 'Sin operaciones en el periodo',
      })}`);
    $('#dRefresh').addEventListener('click', async () => {
      const mode = $('#dMode').value;
      const d = await api(cpath(`/diot/preview?year=${state.year}&month=${state.month}&mode=${mode}`));
      toast(`${d.rows.length} proveedores calculados en modo ${mode}`, 'ok');
      VIEWS.diot.render();
    });
    $('#dGen').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/diot/generate'), { method: 'POST', body: { year: state.year, month: state.month, mode: $('#dMode').value } });
        toast(`DIOT generada: ${r.rows} registros`, 'ok');
        await download(cpath(`/diot/${r.declarationId}/download`), `DIOT_${state.year}${String(state.month).padStart(2, '0')}.txt`);
        VIEWS.diot.render();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  },
};

/* Nombres y fórmulas de los indicadores. La clave interna no se muestra. */
const INDICADORES = {
  liquidez: ['Liquidez', 'Activo circulante ÷ Pasivo a corto plazo', 'razon'],
  endeudamiento: ['Endeudamiento', 'Pasivo total ÷ Activo total', 'razon'],
  apalancamiento: ['Apalancamiento', 'Pasivo total ÷ Capital contable', 'razon'],
  margenBruto: ['Margen bruto', 'Utilidad bruta ÷ Ingresos netos', 'pct'],
  margenOperacion: ['Margen de operación', 'Resultado de operación ÷ Ingresos netos', 'pct'],
  margenNeto: ['Margen neto', 'Utilidad neta ÷ Ingresos netos', 'pct'],
  roa: ['Rendimiento sobre activos (ROA)', 'Utilidad neta ÷ Activo total', 'pct'],
  roe: ['Rendimiento sobre capital (ROE)', 'Utilidad neta ÷ Capital contable', 'pct'],
};
const fmtPct = (v) => (v * 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------------------------- Estados financieros ------------------------ */

VIEWS.financieros = {
  async render() {
    setHead('Estados financieros', `${periodLabel()} · mismas cifras que la balanza`);
    setActions(`<button class="btn" id="fiXlsx">Excel</button><button class="btn" id="fiPdf">PDF</button>
      <span class="sep"></span><button class="btn" id="fiRefresh">Actualizar</button>`);
    const [er, bg, ind] = await Promise.all([
      api(cpath(`/reports/resultados?year=${state.year}&month=${state.month}`)),
      api(cpath(`/reports/balance?year=${state.year}&month=${state.month}`)),
      api(cpath(`/reports/indicadores?year=${state.year}&month=${state.month}`)),
    ]);
    setAside(`<h3>Ecuación contable</h3>
      <div class="kv"><span>Activo</span><span>${money(bg.activo.total)}</span></div>
      <div class="kv"><span>Pasivo + capital</span><span>${money(bg.ecuacion.pasivoMasCapital)}</span></div>
      <div class="kv"><span>Diferencia</span><span>${money(bg.ecuacion.diferencia)}</span></div>
      <p class="muted" style="margin-top:8px">${bg.ecuacion.cumple ? 'Activo = Pasivo + Capital ✓' : 'No cumple la ecuación'}</p>
      <h3 style="margin-top:14px">Indicadores</h3>
      ${Object.entries(ind).map(([k, v]) => {
        const [nombre, formula, tipo] = INDICADORES[k] || [k, '', 'razon'];
        const texto = v === null ? '—' : tipo === 'pct' ? `${fmtPct(v)}%` : v.toFixed(2);
        return `<div class="kv" title="${esc(formula)}"><span>${esc(nombre)}</span><span>${texto}</span></div>`;
      }).join('')}`);
    const line = (label, value, kind = '') => `<div class="fin-line ${kind}"><span>${esc(label)}</span><span class="amount">$${money(value)}</span></div>`;
    const sub = (label, value) => line(label, value, 'sub');
    const tot = (label, value) => line(label, value, 'tot');
    setContent(`<div class="split">
      <div class="panel-block"><h4>Estado de resultados</h4><div class="body">
        ${line('Ingresos netos', er.subtotals.ingresosNetos)}
        ${line('Costos', er.subtotals.costoTotal)}
        ${sub('Utilidad bruta', er.subtotals.utilidadBruta)}
        ${line('Gastos de administración', er.gastos.administracion.total)}
        ${line('Gastos de venta', er.gastos.venta.total)}
        ${line('Otros gastos', er.gastos.otros.total)}
        ${sub('Resultado de operación', er.result.resultadoOperacion)}
        ${line('Resultado integral de financiamiento', er.rif.total)}
        ${line('Resultado antes de impuestos', er.result.antesImpuestos)}
        ${line('Impuestos', er.result.impuestos)}
        ${tot(`${er.result.tipo} neta`, er.result.utilidadNeta)}
      </div></div>
      <div class="panel-block"><h4>Balance general</h4><div class="body">
        ${line('Activo circulante', bg.activo.circulante.total)}
        ${line('Activo no circulante', bg.activo.noCirculante.total)}
        ${tot('TOTAL ACTIVO', bg.activo.total)}
        ${line('Pasivo a corto plazo', bg.pasivo.cortoPlazo.total)}
        ${line('Pasivo a largo plazo', bg.pasivo.largoPlazo.total)}
        ${tot('TOTAL PASIVO', bg.pasivo.total)}
        ${line('Capital contable', bg.capital.total)}
        ${line('Resultado del ejercicio', bg.capital.resultadoEjercicio)}
        ${tot('TOTAL CAPITAL', bg.capital.totalConResultado)}
        ${tot('TOTAL PASIVO Y CAPITAL', bg.ecuacion.pasivoMasCapital)}
      </div></div>
    </div>`);
    $('#fiRefresh').addEventListener('click', () => VIEWS.financieros.render());
    $('#fiXlsx').addEventListener('click', () => download(cpath(`/reports/resultados/export?year=${state.year}&month=${state.month}&format=xlsx`), 'estado_resultados.xlsx'));
    $('#fiPdf').addEventListener('click', () => download(cpath(`/reports/resultados/export?year=${state.year}&month=${state.month}&format=pdf`), 'estado_resultados.pdf'));
  },
};

/* ------------------------------- Auxiliares ------------------------------ */

VIEWS.auxiliares = {
  async render() {
    setHead('Auxiliares contables', 'Cuenta, subcuenta, libro diario y mayor con saldo acumulado');
    setActions('<button class="btn" id="auRefresh">Consultar</button><button class="btn" id="auXlsx">Excel</button><button class="btn" id="auPdf">PDF</button>');
    const accounts = await api(cpath('/accounts'));
    setAside(`<h3>Trazabilidad</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Cada partida abre su póliza; desde la póliza se llega al CFDI y al movimiento bancario que la originó.</p>`);
    setContent(`<div class="filters">
      <select id="auxAccount">${accounts.filter((a) => a.is_postable).map((a) => `<option value="${a.id}">${esc(a.code)} ${esc(a.name)}</option>`).join('')}</select>
      <label>Desde <input type="date" id="auxFrom" value="${state.year}-${String(state.month).padStart(2, '0')}-01"></label>
      <label>Hasta <input type="date" id="auxTo" value="${state.year}-${String(state.month).padStart(2, '0')}-${new Date(Date.UTC(state.year, state.month, 0)).getUTCDate()}"></label>
      <label><input type="checkbox" id="auxChildren"> Incluir subcuentas</label>
    </div><div id="auxTable"></div>`);
    window.loadAuxiliar = async () => {
      const id = Number($('#auxAccount').value);
      const q = new URLSearchParams({ accountId: id, from: $('#auxFrom').value, to: $('#auxTo').value });
      if ($('#auxChildren').checked) q.set('children', '1');
      const r = await api(cpath(`/reports/auxiliar?${q}`));
      $('#auxTable').innerHTML = `
        <div class="cards" style="margin-bottom:10px">
          <div class="card"><div class="label">Cuenta</div><div class="value" style="font-size:14px">${esc(r.account.code)} ${esc(r.account.name)}</div></div>
          <div class="card"><div class="label">Saldo inicial</div><div class="value">${money(r.initial)}</div></div>
          <div class="card"><div class="label">Saldo final</div><div class="value">${money(r.final)}</div></div>
        </div>` +
        table({
          columns: [
            { header: 'Fecha', render: (x) => dateMX(x.date) },
            { header: 'Póliza', render: (x) => `<span class="mono">${x.poliza_type}-${x.number}</span>` },
            { header: 'Concepto', render: (x) => esc(String(x.concept || '').slice(0, 60)) },
            { header: 'Referencia', render: (x) => esc(x.reference || ''), mono: true },
            { header: 'UUID', render: (x) => (x.cfdi_uuid ? `<span class="mono" style="font-size:10px">${esc(x.cfdi_uuid.slice(0, 8))}</span>` : '') },
            { header: 'Cargo', num: true, render: (x) => (x.debit ? money(x.debit) : '') },
            { header: 'Abono', num: true, render: (x) => (x.credit ? money(x.credit) : '') },
            { header: 'Saldo', num: true, render: (x) => money(x.balance) },
          ],
          rows: r.rows,
          empty: 'Sin movimientos en el rango',
        });
      bindTable($('#auxTable'), (i) => openPoliza(r.rows[i].poliza_id));
    };
    $('#auRefresh').addEventListener('click', () => loadAuxiliar());
    $('#auxAccount').addEventListener('change', () => loadAuxiliar());
    $('#auxChildren').addEventListener('change', () => loadAuxiliar());
    $('#auXlsx').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=xlsx`), 'auxiliar.xlsx'));
    $('#auPdf').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=pdf`), 'auxiliar.pdf'));
    await loadAuxiliar();
  },
};

/* -------------------------------- Reportes ------------------------------- */

VIEWS.reportes = {
  async render() {
    setHead('Reportes', 'Balanza, libro diario y libro mayor');
    setActions(`<button class="btn" id="reXlsx">Excel</button><button class="btn" id="rePdf">PDF</button>
      <span class="sep"></span><select id="reKind" style="padding:6px 8px;border:1px solid var(--line)"><option value="balanza">Balanza de comprobación</option><option value="diario">Libro diario</option></select>
      <button class="btn" id="reRun">Generar</button>`);
    setAside('');
    const bal = await api(cpath(`/reports/balanza?year=${state.year}&month=${state.month}`));
    setContent(`
      <div class="cards">
        <div class="card ${bal.balanced ? 'good' : 'bad'}"><div class="label">Cuadre</div><div class="value">${bal.balanced ? 'CUADRA' : 'DESCUADRE'}</div><div class="sub">${money(bal.cuadre.diferencia)}</div></div>
        <div class="card"><div class="label">Cargos</div><div class="value">${money(bal.totals.debit)}</div></div>
        <div class="card"><div class="label">Abonos</div><div class="value">${money(bal.totals.credit)}</div></div>
        <div class="card"><div class="label">Cuentas con movimiento</div><div class="value">${bal.rows.length}</div></div>
      </div>
      <div id="reBody"></div>`);
    const drawBalanza = () => {
      $('#reBody').innerHTML = table({
        columns: [
          { header: 'Cuenta', key: 'code', mono: true },
          { header: 'Nombre', key: 'name' },
          { header: 'Agrupador', render: (r) => esc(r.sat_code || '—'), mono: true },
          { header: 'Saldo inicial', num: true, render: (r) => money(r.initial) },
          { header: 'Cargos', num: true, render: (r) => money(r.debit) },
          { header: 'Abonos', num: true, render: (r) => money(r.credit) },
          { header: 'Saldo deudor', num: true, render: (r) => money(r.saldo_deudor) },
          { header: 'Saldo acreedor', num: true, render: (r) => money(r.saldo_acreedor) },
        ],
        rows: bal.rows,
        footer: ['', 'TOTALES', '', money(bal.totals.initial), money(bal.totals.debit), money(bal.totals.credit), money(bal.totals.saldo_deudor), money(bal.totals.saldo_acreedor)],
        empty: 'Sin movimientos contabilizados en el periodo',
      });
    };
    drawBalanza();
    $('#reRun').addEventListener('click', async () => {
      if ($('#reKind').value === 'diario') {
        const rows = await api(cpath(`/reports/diario?year=${state.year}&month=${state.month}`));
        $('#reBody').innerHTML = rows.length
          ? rows
              .map(
                (p) => `<div class="panel-block"><h4>${p.type}-${p.number} · ${dateMX(p.date)} · ${esc(p.concept)}</h4><div class="body" style="padding:0">
              <table class="grid"><thead><tr><th>Cuenta</th><th>Nombre</th><th>Concepto</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>
              ${p.lines.map((l) => `<tr><td class="mono">${esc(l.account_code)}</td><td>${esc(l.account_name)}</td><td>${esc(l.concept || '')}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td></tr>`).join('')}
              </tbody></table></div></div>`,
              )
              .join('')
          : '<div class="empty">Sin pólizas contabilizadas</div>';
      } else VIEWS.reportes.render();
    });
    $('#reXlsx').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=xlsx`), 'balanza.xlsx'));
    $('#rePdf').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=pdf`), 'balanza.pdf'));
  },
};

VIEWS.antiguedad = {
  async render() {
    setHead('Antigüedad de saldos', 'Saldos de clientes y proveedores por tramo de días');
    setActions(`<button class="btn" id="antRun">Actualizar</button>`);
    setAside('');
    const r = await api(cpath('/saldos/antiguedad'));
    const clientes = r.terceros.filter((t) => t.tipo === 'cliente').reduce((a, t) => a + t.total, 0);
    const proveedores = r.terceros.filter((t) => t.tipo === 'proveedor').reduce((a, t) => a + t.total, 0);
    setContent(`
      <div class="cards">
        <div class="card"><div class="label">Cartera de clientes</div><div class="value">${money(clientes)}</div></div>
        <div class="card"><div class="label">A deber a proveedores</div><div class="value">${money(proveedores)}</div></div>
        <div class="card ${r.totales.mas90 ? 'bad' : ''}"><div class="label">Más de 90 días</div><div class="value">${money(r.totales.mas90)}</div></div>
        <div class="card"><div class="label">Fecha de corte</div><div class="value" style="font-size:20px">${dateMX(r.al)}</div></div>
      </div>
      <div id="antBody"></div>`);
    $('#antBody').innerHTML = table({
      columns: [
        { header: 'Tipo', render: (t) => (t.tipo === 'cliente' ? 'Cliente' : 'Proveedor') },
        { header: 'RFC', key: 'rfc', mono: true },
        { header: 'Nombre', key: 'nombre' },
        { header: '0-30 días', num: true, render: (t) => money(t.buckets.d0_30) },
        { header: '31-60', num: true, render: (t) => money(t.buckets.d31_60) },
        { header: '61-90', num: true, render: (t) => money(t.buckets.d61_90) },
        { header: 'Más de 90', num: true, render: (t) => money(t.buckets.mas90) },
        { header: 'Total', num: true, render: (t) => money(t.total) },
      ],
      rows: r.terceros,
      footer: ['', '', 'TOTALES', money(r.totales.d0_30), money(r.totales.d31_60), money(r.totales.d61_90), money(r.totales.mas90), money(r.totales.total)],
      empty: 'No hay saldos abiertos de clientes ni proveedores',
    });
    $('#antRun').addEventListener('click', () => VIEWS.antiguedad.render());
  },
};

VIEWS.ivaef = {
  async render() {
    setHead('IVA en flujo de efectivo', 'IVA del periodo, retenciones y pagos de facturas PPD');
    setActions(`<button class="btn" id="ivRun">Actualizar</button>`);
    setAside('');
    const y = state.year; const m = state.month;
    const r = await api(cpath(`/iva/reporte?year=${y}&month=${m}`));
    const facs = await api(cpath(`/iva/facturas?year=${y}&month=${m}`));
    const esFavor = r.aFavor > 0;
    setContent(`
      <div class="cards">
        <div class="card"><div class="label">IVA trasladado cobrado</div><div class="value">${money(r.trasladadoCobrado)}</div></div>
        <div class="card"><div class="label">IVA retenido por clientes</div><div class="value">${money(r.ivaRetenidoPorClientes)}</div></div>
        <div class="card"><div class="label">IVA acreditable pagado</div><div class="value">${money(r.ivaAcreditablePagado)}</div></div>
        <div class="card ${esFavor ? 'good' : 'bad'}"><div class="label">${esFavor ? 'IVA a favor' : 'IVA a cargo'}</div><div class="value">${money(esFavor ? r.aFavor : r.aCargo)}</div></div>
        <div class="card"><div class="label">Retenido a terceros por enterar</div><div class="value">${money(r.ivaRetenidoATerceros)}</div></div>
      </div>
      <div class="panel-block"><div class="head"><h3>Facturas del mes</h3></div><div class="body" id="ivFac"></div></div>`);
    $('#ivFac').innerHTML = table({
      columns: [
        { header: 'Fecha', render: (f) => dateMX(f.fecha) },
        { header: 'UUID', key: 'uuid', mono: true },
        { header: 'Tipo', render: (f) => (Number(f.is_issued) === 1 ? 'Emitida' : 'Recibida') },
        { header: 'Tercero', render: (f) => esc(Number(f.is_issued) === 1 ? (f.nombre_receptor || '') : (f.nombre_emisor || '')) },
        { header: 'Método', render: (f) => esc(f.metodo_pago || '—') },
        { header: 'Total', num: true, render: (f) => money(f.total) },
        { header: 'IVA', num: true, render: (f) => money(f.iva_trasladado) },
        { header: 'Provisión', render: (f) => (Number(f.provisiones) > 0 ? '<span class="badge ok">Sí</span>' : '<span class="badge warn">No</span>') },
        { header: '', render: (f) => `<button class="btn sm" data-prov="${f.id}">Provisionar</button> <button class="btn sm" data-pay="${f.id}" data-total="${f.total}">Pagar</button>` },
      ],
      rows: facs,
      empty: 'Sin facturas de ingreso en el mes',
    });
    $$('#ivFac [data-prov]').forEach((b) => b.addEventListener('click', async () => {
      try { const x = await api(cpath('/iva/provisionar'), { method: 'POST', body: { cfdiId: Number(b.dataset.prov) } }); toast(`Póliza ${x.polizaId} en borrador`); } catch (e) { toast(e.message, 'error'); }
    }));
    $$('#ivFac [data-pay]').forEach((b) => b.addEventListener('click', async () => {
      const monto = window.prompt('Importe del pago (pesos):', (Number(b.dataset.total) / 100).toFixed(2));
      if (!monto) return;
      try { const x = await api(cpath('/iva/pagar'), { method: 'POST', body: { cfdiId: Number(b.dataset.pay), monto, fecha: new Date().toISOString().slice(0, 10) } }); toast(`Póliza ${x.polizaId} en borrador`); } catch (e) { toast(e.message, 'error'); }
    }));
    $('#ivRun').addEventListener('click', () => VIEWS.ivaef.render());
  },
};

/* ---------------------------- Visor de CFDI ---------------------------- */

const VISOR = { lado: 'recibidos', rama: 'facturas', from: '', to: '', porCancelacion: false, cols: {}, orden: 'fecha', dir: 'desc', seleccion: new Set(), vistas: [], vistaActual: null };

const COLUMNAS_VISOR = {
  facturas: [
    ['fecha', 'Fecha comprobante', true], ['tipo_comprobante', 'Tipo comprobante', true], ['serie', 'Serie', true],
    ['folio', 'Folio', true], ['rfc_emisor', 'RFC emisor', true], ['nombre_emisor', 'Nombre emisor', true],
    ['descripcion', 'Descripción', true], ['total', 'Total', true], ['subtotal', 'Subtotal', true],
    ['iva_trasladado', 'Importe traslado', true], ['isr_retenido', 'Total ISR retenido', true],
    ['iva_retenido', 'Total IVA retenido', true], ['notas', 'Observaciones', true], ['uuid', 'UUID', true],
    ['metodo_pago', 'Método de pago', true], ['forma_pago', 'Forma de pago', true],
    ['estado_sat', 'Estado de cancelación', false], ['referencia', 'Referencia', false], ['responsable', 'Responsable', false], ['proceso', 'Proceso', false],
  ],
  pagos: [['fecha', 'Fecha de pago', true], ['rfc_emisor', 'RFC emisor', true], ['nombre_emisor', 'Nombre emisor', true], ['total', 'Monto', true], ['uuid', 'UUID', true], ['metodo_pago', 'Método', false]],
  nominas: [['fecha', 'Fecha', true], ['rfc_emisor', 'RFC patrón', true], ['nombre_emisor', 'Patrón', true], ['rfc_receptor', 'RFC empleado', true], ['nombre_receptor', 'Empleado', true], ['total', 'Neto', true], ['uuid', 'UUID', true]],
  retenciones: [['fecha', 'Fecha', true], ['rfc_emisor', 'RFC emisor', true], ['nombre_emisor', 'Emisor', true], ['total', 'Total', true], ['uuid', 'UUID', true]],
};

function visorColumnas() {
  const todas = COLUMNAS_VISOR[VISOR.rama] || COLUMNAS_VISOR.facturas;
  if (!VISOR.cols.visibles) return todas;
  const set = new Set(VISOR.cols.visibles);
  return todas.filter((c) => set.has(c[0]));
}

async function visorCargar() {
  const q = new URLSearchParams();
  q.set('type', VISOR.rama === 'facturas' ? 'I' : VISOR.rama === 'pagos' ? 'P' : VISOR.rama === 'nominas' ? 'N' : 'R');
  q.set('lado', VISOR.lado);
  if (VISOR.from) q.set('from', VISOR.from);
  if (VISOR.to) q.set('to', VISOR.to);
  if (VISOR.porCancelacion) q.set('dateField', 'cancelacion');
  if (Object.keys(VISOR.cols.filtros || {}).length) q.set('cols', JSON.stringify(VISOR.cols.filtros));
  q.set('orderBy', VISOR.orden); q.set('orderDir', VISOR.dir);
  return api(cpath(`/cfdi?${q.toString()}&limit=200`));
}

VIEWS.visor = {
  async render() {
    setHead('Visor de CFDI', 'Árbol por recibidos y emitidos, filtros, vistas guardadas y acciones por fila');
    setActions(`<button class="btn" id="vCargar">Cargar XML</button>
      <button class="btn" id="vExportar">Exportar</button>
      <button class="btn" id="vZip">ZIP</button>
      <button class="btn" id="vPreliminar">Preliminar</button>
      <button class="btn" id="vValidar">Validar</button>
      <button class="btn" id="vVerXml">Ver XML</button>
      <button class="btn" id="vVerPdf">Ver PDF</button>
      <button class="btn" id="vAsociar">Asociar</button>
      <button class="btn" id="vExpediente">Expediente</button>
      <button class="btn" id="vEfos">EFOS</button>
      <button class="btn" id="vAyuda">Ayuda</button>
      <button class="btn" id="vCerrar">Cerrar</button>`);
    const arbol = await api(cpath('/cfdi-arbol'));
    const vistas = await api(cpath('/cfdi-views'));
    VISOR.vistas = vistas;
    setAside(`<div class="tree" id="vTree">
      ${['recibidos', 'emitidos'].map((lado) => `
        <div class="tree-root">XML ${lado === 'recibidos' ? 'Recibidos' : 'Emitidos'}</div>
        ${['facturas', 'pagos', 'nominas', 'retenciones'].map((rama) => {
          const activo = VISOR.lado === lado && VISOR.rama === rama;
          return `<div class="tree-branch${activo ? ' active' : ''}" data-lado="${lado}" data-rama="${rama}">${rama.charAt(0).toUpperCase() + rama.slice(1)} <span class="badge">${arbol[lado][rama]}</span></div>`;
        }).join('')}`).join('')}
      <button class="btn sm" id="vVistasBtn" style="margin-top:10px">Listado de vistas</button>
    </div>`);
    setContent(`<div id="vBar"></div><div id="vGrid"></div>`);
    $$('#vTree .tree-branch').forEach((b) => b.addEventListener('click', () => {
      VISOR.lado = b.dataset.lado; VISOR.rama = b.dataset.rama; VISOR.seleccion = new Set();
      VISOR.cols = {}; VIEWS.visor.render();
    }));
    $$('#vTree .tree-branch').forEach((b) => b.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      const lado = b.dataset.lado; const rama = b.dataset.rama;
      const deRama = VISOR.vistas.filter((v) => v.rama === `${lado}/${rama}`);
      const bg = modal({ title: `Vistas guardadas · ${b.textContent.trim()}`, body: deRama.length
        ? `<ul class="plain">${deRama.map((v) => `<li><a href="#" data-vista="${v.id}">${esc(v.name)}</a></li>`).join('')}</ul>`
        : '<p class="muted">Sin vistas guardadas en esta rama.</p>',
        footer: '<button class="btn" data-close>Cerrar</button>' });
      $$('[data-vista]', bg).forEach((a) => a.addEventListener('click', (ev) => {
        ev.preventDefault();
        const v = VISOR.vistas.find((x) => Number(x.id) === Number(a.dataset.vista));
        const cfg = safeParse(v.config);
        VISOR.lado = lado; VISOR.rama = rama; VISOR.cols = cfg.cols || {}; VISOR.from = cfg.from || ''; VISOR.to = cfg.to || '';
        VISOR.orden = cfg.orden || 'fecha'; VISOR.dir = cfg.dir || 'desc'; VISOR.porCancelacion = !!cfg.porCancelacion;
        bg.remove(); VIEWS.visor.render();
      }));
    }));
    const data = await visorCargar();
    const filas = data.rows || [];
    const cols = visorColumnas();
    const valorCelda = (c, col) => {
      const v = c[col];
      if (['total', 'subtotal', 'iva_trasladado', 'isr_retenido', 'iva_retenido'].includes(col)) return money(v || 0);
      if (col === 'fecha') return dateMX(v);
      if (col === 'descripcion') return esc(c.descripcion || '');
      return esc(v === null || v === undefined ? '' : v);
    };
    $('#vGrid').innerHTML = `<table class="tbl"><thead>
      <tr>${cols.map(([k, label]) => `<th data-ord="${k}">${esc(label)}${VISOR.orden === k ? (VISOR.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th></th></tr>
      <tr class="filters">${cols.map(([k]) => `<th><input class="vfilter" data-col="${k}" value="${esc((VISOR.cols.filtros || {})[k] || '')}" placeholder="filtrar"></th>`).join('')}<th></th></tr>
      </thead><tbody>${filas.map((c) => `<tr data-id="${c.id}"${VISOR.seleccion.has(Number(c.id)) ? ' class="sel"' : ''}>
        ${cols.map(([k]) => `<td>${valorCelda(c, k)}</td>`).join('')}<td class="muted mono">${esc(String(c.uuid || '').slice(0, 8))}</td></tr>`).join('')}</tbody></table>`;
    $('#vBar').innerHTML = `<div class="filters-bar">
      <label>Del <input type="date" id="vFrom" value="${VISOR.from}"></label>
      <label>Al <input type="date" id="vTo" value="${VISOR.to}"></label>
      <label><input type="checkbox" id="vCanc"${VISOR.porCancelacion ? ' checked' : ''}> Fecha de cancelación</label>
      <button class="btn sm" id="vLimpiar">Limpiar filtros</button>
      <button class="btn sm" id="vGuardar">Guardar vista</button>
      <span class="muted">${filas.length} comprobantes</span></div>`;
    $('#vFrom').addEventListener('change', (e) => { VISOR.from = e.target.value; VIEWS.visor.render(); });
    $('#vTo').addEventListener('change', (e) => { VISOR.to = e.target.value; VIEWS.visor.render(); });
    $('#vCanc').addEventListener('change', (e) => { VISOR.porCancelacion = e.target.checked; VIEWS.visor.render(); });
    $('#vLimpiar').addEventListener('click', () => { VISOR.from = ''; VISOR.to = ''; VISOR.porCancelacion = false; VISOR.cols.filtros = {}; VIEWS.visor.render(); });
    $('#vGuardar').addEventListener('click', async () => {
      const nombre = window.prompt('Nombre de la vista:', 'Revisión mensual');
      if (!nombre) return;
      const config = { cols: VISOR.cols, from: VISOR.from, to: VISOR.to, orden: VISOR.orden, dir: VISOR.dir, porCancelacion: VISOR.porCancelacion };
      await api(cpath('/cfdi-views'), { method: 'POST', body: { name: nombre, rama: `${VISOR.lado}/${VISOR.rama}`, config } });
      toast('Vista guardada');
    });
    $$('#vGrid .filters .vfilter').forEach((inp) => inp.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      VISOR.cols.filtros = { ...(VISOR.cols.filtros || {}), [inp.dataset.col]: inp.value.trim() };
      if (!VISOR.cols.filtros[inp.dataset.col]) delete VISOR.cols.filtros[inp.dataset.col];
      VIEWS.visor.render();
    }));
    $$('#vGrid thead th[data-ord]').forEach((th) => th.addEventListener('click', () => {
      if (VISOR.orden === th.dataset.ord) VISOR.dir = VISOR.dir === 'asc' ? 'desc' : 'asc';
      else { VISOR.orden = th.dataset.ord; VISOR.dir = 'asc'; }
      VIEWS.visor.render();
    }));
    const trs = $$('#vGrid tbody tr');
    trs.forEach((tr, i) => {
      tr.addEventListener('click', (e) => {
        const id = Number(tr.dataset.id);
        if (e.ctrlKey || e.metaKey) { VISOR.seleccion.has(id) ? VISOR.seleccion.delete(id) : VISOR.seleccion.add(id); }
        else if (e.shiftKey) {
          const ultimo = Number(window.__vLast || filas[i].id);
          const desde = filas.findIndex((f) => Number(f.id) === ultimo);
          for (let k = Math.min(desde, i); k <= Math.max(desde, i); k += 1) VISOR.seleccion.add(Number(filas[k].id));
        } else VISOR.seleccion = new Set([id]);
        window.__vLast = id;
        VIEWS.visor.render();
      });
      tr.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (!VISOR.seleccion.has(Number(tr.dataset.id))) VISOR.seleccion = new Set([Number(tr.dataset.id)]);
        visorMenu(e.clientX, e.clientY);
      });
    });
    $('#vAyuda').addEventListener('click', () => modal({ title: 'Visor de CFDI', body: '<p>Elija una rama en el árbol (clic izquierdo) o sus vistas guardadas (clic derecho). Seleccione filas con clic, Ctrl o Shift; use clic derecho para editar referencia, observaciones, responsable y proceso. F9 asocia, Supr elimina.</p>', footer: '<button class="btn" data-close>Cerrar</button>' }));
    $('#vCerrar').addEventListener('click', () => go('panel'));
    $('#vZip').addEventListener('click', async () => {
      try { await download(cpath('/cfdi-zip?ids=' + [...VISOR.seleccion].join(',')), 'cfdi.zip'); } catch (e) { toast(e.message, 'error'); }
    });
    $('#vExportar').addEventListener('click', async () => {
      try { await download(cpath(`/cfdi/export/completo.xlsx?from=${VISOR.from}&to=${VISOR.to}`), 'cfdi_completo.xlsx'); } catch (e) { toast(e.message, 'error'); }
    });
    $('#vVerXml').addEventListener('click', () => { const ids = [...VISOR.seleccion]; if (ids.length) openCfdi(ids[0]); });
    $('#vAsociar').addEventListener('click', () => { const ids = [...VISOR.seleccion]; if (ids.length) { go('contabilizador'); } });
    $('#vPreliminar').addEventListener('click', async () => {
      const ids = [...VISOR.seleccion];
      if (!ids.length) { toast('Seleccione un CFDI', 'error'); return; }
      try {
        const d = await api(cpath(`/cfdi/${ids[0]}`));
        modal({ title: 'Vista preliminar del CFDI', wide: true, footer: '<button class="btn" data-close>Cerrar</button>', body: `
          <div class="form-grid">
            <div><label>Emisor</label><div>${esc(d.nombre_emisor)} <span class="mono">${esc(d.rfc_emisor)}</span></div></div>
            <div><label>Receptor</label><div>${esc(d.nombre_receptor)} <span class="mono">${esc(d.rfc_receptor)}</span></div></div>
            <div><label>Fecha</label><div>${dtMX(d.fecha)}</div></div>
            <div><label>UUID</label><div class="mono">${esc(String(d.uuid).slice(0, 13))}…</div></div>
          </div>
          ${d.items.length ? table({
            columns: [
              { header: 'Concepto', render: (x) => esc(x.descripcion) },
              { header: 'Cant.', num: true, render: (x) => String(x.cantidad) },
              { header: 'Unidad', render: (x) => esc(x.unidad || '') },
              { header: 'P. unitario', num: true, render: (x) => money(x.valor_unitario) },
              { header: 'Importe', num: true, render: (x) => money(x.importe) },
            ], rows: d.items, empty: 'Sin conceptos',
          }) : '<p class="muted">El CFDI no trae conceptos (pago, nómina o traslado).</p>'}
          <table class="totales"><tbody>
            <tr><td>Subtotal</td><td class="num">${money(d.subtotal)}</td></tr>
            <tr><td>IVA trasladado</td><td class="num">${money(d.iva_trasladado || 0)}</td></tr>
            <tr><td>Retenido (IVA + ISR)</td><td class="num">${money((Number(d.iva_retenido || 0) + Number(d.isr_retenido || 0)))}</td></tr>
            <tr class="total"><td>Total</td><td class="num">${money(d.total)}</td></tr>
          </tbody></table>
          <p class="muted">Vista preliminar en pantalla para revisar antes de generar el PDF o el XML.</p>` });
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#vValidar').addEventListener('click', async () => {
      const ids = [...VISOR.seleccion];
      if (!ids.length) { toast('Seleccione un CFDI', 'error'); return; }
      try {
        const v = await api(cpath(`/cfdi-validar/${ids[0]}`));
        modal({ title: v.ok ? 'Resultado de validación: sin errores' : `Resultado de validación: ${v.errores} error(es)`, wide: true,
          body: `<p class="muted">Revisión estructural del CFDI ${esc(String(v.uuid).slice(0, 8))}… por ${money(v.total)}. No sustituye la validación contra el XSD del SAT.</p>
            ${table({ columns: [{ header: 'Regla', render: (x) => esc(x.regla) }, { header: 'Resultado', render: (x) => `<span class="badge ${x.ok ? 'ok' : 'danger'}">${x.ok ? 'ok' : 'error'}</span>` }, { header: 'Detalle', render: (x) => esc(x.detalle) }], rows: v.revisiones, empty: 'Sin revisiones' })}`,
          footer: '<button class="btn" data-close>Cerrar</button>' });
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#vVerPdf').addEventListener('click', () => {
      const ids = [...VISOR.seleccion];
      if (!ids.length) { toast('Seleccione un CFDI', 'error'); return; }
      window.open(cpath(`/cfdi-pdf/${ids[0]}`), '_blank');
    });
    $('#vEfos').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/cfdi-efos'));
        abrirEfosVisor(r);
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#vExpediente').addEventListener('click', async () => {
      const ids = [...VISOR.seleccion];
      if (!ids.length) { toast('Seleccione un CFDI', 'error'); return; }
      const id = ids[0];
      const d = await api(cpath(`/cfdi/${id}`));
      modal({ title: `Expediente del CFDI ${String(d.uuid).slice(0, 8)}…`, wide: true, footer: '<button class="btn" data-close>Cerrar</button>', body: `
        <div class="form-grid">
          <div><label>UUID</label><div class="mono">${esc(d.uuid)}</div></div>
          <div><label>Fecha</label><div>${dtMX(d.fecha)}</div></div>
          <div><label>Total</label><div>${money(d.total)}</div></div>
          <div><label>Estado SAT</label><div>${esc(d.estado_sat || 'vigente')}</div></div>
        </div>
        <p class="muted">Emisor: ${esc(d.nombre_emisor)} (${esc(d.rfc_emisor)}) · Receptor: ${esc(d.nombre_receptor)} (${esc(d.rfc_receptor)})</p>
        <p class="muted">Pólizas: ${d.polizas.length ? d.polizas.map((p) => `#${p.number} ${esc(p.concept)} (${esc(p.status)})`).join(' · ') : 'sin póliza asociada'}</p>
        <p class="muted">Movimientos bancarios conciliados: ${d.matchedTransactions ? d.matchedTransactions.length : 0}</p>
        <div class="actions"><a class="btn" href="${esc(cpath(`/cfdi-pdf/${id}`))}" target="_blank" rel="noopener">Ver PDF</a>
          <a class="btn" href="${esc(cpath(`/cfdi/${id}/xml`))}" target="_blank" rel="noopener">Descargar XML</a></div>` });
    });

    document.onkeydown = (ev) => {
      if (ev.key === 'F9') { ev.preventDefault(); }
      if (ev.key === 'Delete' && VISOR.seleccion.size) { ev.preventDefault(); visorEliminar(); }
    };
  },
};


/** Lista de CFDI del RFC activo cuya contraparte está en las listas 69 / 69-B. */
function abrirEfosVisor(r) {
  const cuerpo = `<p class="muted">${r.rfcListados} RFC en listas · ${r.afectados.length} CFDI afectados · ${money(r.total || 0)}</p>
    ${r.afectados.length ? table({
      columns: [
        { header: 'Fecha', render: (x) => dateMX(x.fecha) }, { header: 'Sentido', render: (x) => esc(x.sentido) },
        { header: 'RFC', render: (x) => `<span class="mono">${esc(x.rfc)}</span>` }, { header: 'Tercero', render: (x) => esc(x.nombre || '') },
        { header: 'Situación', render: (x) => `<span class="badge warn">${esc(x.situacion)}</span>` }, { header: 'Lista', render: (x) => esc(`${x.lista} ${x.publicado}`) },
        { header: 'Total', num: true, render: (x) => money(x.total) },
      ], rows: r.afectados, empty: 'Sin afectados',
    }) : '<p class="muted">Ningún CFDI de este RFC tiene contraparte en las listas cargadas.</p>'}`;
  const bg = modal({ title: 'CFDI con contraparte en listas 69 / 69-B', wide: true, body: cuerpo,
    footer: `<a class="btn" href="${esc(cpath('/cfdi-efos.xlsx'))}" target="_blank" rel="noopener">Descargar Excel</a><button class="btn" data-close>Cerrar</button>` });
  return bg;
}

function safeParse(txt) { try { return JSON.parse(txt || '{}'); } catch (e) { return {}; } }

async function visorEditar(campo, etiqueta) {
  const ids = [...VISOR.seleccion];
  if (!ids.length) { toast('Seleccione al menos una fila', 'error'); return; }
  const valor = window.prompt(`${etiqueta} (${ids.length} CFDI):`, '');
  if (valor === null) return;
  try {
    await api(cpath('/cfdi-meta'), { method: 'POST', body: { ids, [campo]: valor } });
    toast(`${etiqueta} guardada en ${ids.length} CFDI`); VIEWS.visor.render();
  } catch (e) { toast(e.message, 'error'); }
}

async function visorEliminar() {
  const ids = [...VISOR.seleccion];
  try {
    const r = await api(cpath('/cfdi/delete'), { method: 'POST', body: { ids, motivo: 'Eliminado desde el visor' } });
    toast(`Eliminados ${r.eliminados ?? ids.length}`); VISOR.seleccion = new Set(); VIEWS.visor.render();
  } catch (e) { toast(e.message, 'error'); }
}

function visorMenu(x, y) {
  const viejo = $('#vMenu'); if (viejo) viejo.remove();
  const items = [
    ['Referencia', () => visorEditar('referencia', 'Referencia')],
    ['Observaciones', () => visorEditar('notas', 'Observaciones')],
    ['Responsable', () => visorEditar('responsable', 'Responsable')],
    ['Proceso', () => visorEditar('proceso', 'Proceso')],
    null,
    ['Exportar Excel', async () => { try { await download(cpath(`/cfdi/export/completo.xlsx?from=${VISOR.from}&to=${VISOR.to}`), 'cfdi_completo.xlsx'); } catch (e) { toast(e.message, 'error'); } }],
    ['Exportar ZIP', async () => { try { await download(cpath('/cfdi-zip?ids=' + [...VISOR.seleccion].join(',')), 'cfdi.zip'); } catch (e) { toast(e.message, 'error'); } }],
    ['Ver XML', () => { const ids = [...VISOR.seleccion]; if (ids.length) openCfdi(ids[0]); }],
    ['Asociar (F9)', () => go('contabilizador')],
    ['Eliminar (Supr)', () => visorEliminar()],
  ];
  document.body.insertAdjacentHTML('beforeend', '<div id="vMenu" class="ctx-menu"></div>');
  const div = document.getElementById('vMenu');
  div.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:9999;background:#fff;border:1px solid #ccd;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.18);min-width:200px;padding:4px 0`;
  div.innerHTML = items.map((it) => (it === null ? '<hr style="margin:4px 0;border:0;border-top:1px solid #eef">' : `<div class="ctx-item" style="padding:6px 12px;cursor:pointer">${esc(it[0])}</div>`)).join('');
  document.body.appendChild(div);
  const nodos = div.querySelectorAll('.ctx-item');
  let k = 0;
  for (const it of items) { if (it === null) continue; const n = nodos[k++]; n.addEventListener('click', () => { div.remove(); it[1](); }); }
  const cerrar = (ev) => { if (!div.contains(ev.target)) { div.remove(); document.removeEventListener('mousedown', cerrar); } };
  document.addEventListener('mousedown', cerrar);
}

/* ------------------------- Bloque 4 · Fiscal --------------------------- */

VIEWS.depreciacion = {
  async render() {
    setHead('Depreciación de activos', 'Activos fijos, tasa anual y depreciación mensual en línea recta');
    const d = await api(cpath('/fiscal/activos'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Activos fijos</h3><span class="badge ${d.activos.length ? 'ok' : ''}">${d.activos.length}</span></div>
        <div class="body">${d.activos.length ? table({
          columns: [
            { header: 'Activo', render: (r) => esc(r.nombre) },
            { header: 'Categoría', render: (r) => esc(r.categoria) },
            { header: 'Adquisición', render: (r) => dateMX(r.fecha_adquisicion) },
            { header: 'Monto', num: true, render: (r) => money(r.monto) },
            { header: 'Tasa', num: true, render: (r) => `${num(r.tasa_anual)} %` },
            { header: 'Mensual', num: true, render: (r) => money(r.mensual) },
            { header: 'Acumulada', num: true, render: (r) => money(r.depreciacion_acumulada) },
            { header: 'Pendiente', num: true, render: (r) => money(r.pendiente) },
            { header: 'Estado', render: (r) => (r.estatus === 'baja'
              ? `<span class="badge">baja ${dateMX(r.fecha_baja)}</span>`
              : `<span class="badge ${r.terminado ? '' : 'ok'}">${r.terminado ? 'agotado' : 'activo'}</span>`) },
            { header: '', render: (r) => (r.estatus === 'baja'
              ? (r.tipo_baja === 'siniestro' && Number(r.recuperacion_seguro || 0) < (Number(r.monto) - Number(r.depreciacion_acumulada))
                ? `<button class="btn sm" data-recupera="${r.id}">Recuperación de seguro</button>` : '')
              : `<button class="btn sm" data-baja="${r.id}">Dar de baja</button>`) },
          ], rows: d.activos, empty: 'Sin activos',
        }) : '<p class="muted">Sin activos registrados.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Nombre <input id="acNombre"></label>
          <label>Categoría <select id="acCat">${d.tasas.map((t) => `<option value="${esc(t.categoria)}">${esc(t.categoria)} · ${num(t.tasa_anual)} %</option>`).join('')}</select></label>
          <label>Fecha de adquisición <input type="date" id="acFecha"></label>
          <label>Monto sin IVA (pesos) <input id="acMonto" inputmode="decimal"></label>
          <label>Valor de salvamento (pesos) <input id="acSalv" inputmode="decimal"></label>
          <label>Cuenta del gasto <input id="acGasto" value="6104"></label>
          <label>Cuenta de depreciación acumulada <input id="acDep" value="1107"></label>
          <button class="btn primary" id="acOk">Registrar activo</button>
        </div></div></div>
      <div class="panel-block"><div class="head"><h3>Depreciar un mes</h3></div>
        <div class="body"><div class="form-grid">
          <label>Periodo <input type="month" id="depMes"></label>
          <button class="btn primary" id="depOk">Generar depreciación y póliza</button>
        </div>
        <p class="muted">Genera una póliza en borrador por el total del mes; requiere que el periodo esté abierto.</p></div></div>`);
    $('#acOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/activos'), { method: 'POST', body: { nombre: $('#acNombre').value, categoria: $('#acCat').value,
          fechaAdquisicion: $('#acFecha').value, monto: aCentavos($('#acMonto').value), valorSalvamento: aCentavos($('#acSalv').value),
          cuentaGasto: $('#acGasto').value, cuentaDepreciacion: $('#acDep').value } });
        toast(`Activo registrado: ${money(r.mensual)} al mes`); VIEWS.depreciacion.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $$('[data-recupera]').forEach((b) => b.addEventListener('click', () => {
      const a = d.activos.find((x) => String(x.id) === b.dataset.recupera);
      const bg = modal({ title: `Recuperación de seguro: ${a.nombre}`, body: `
        <p class="muted">Valor contable ${money(Number(a.monto) - Number(a.depreciacion_acumulada))} · recuperado ${money(a.recuperacion_seguro || 0)}</p>
        <label>Fecha del cobro <input type="date" id="rsFecha"></label>
        <label>Importe que pagó el seguro (pesos) <input id="rsMonto" inputmode="decimal"></label>
        <label>Cuenta de cobro (banco) <input id="rsCobro" value="1101"></label>
        <label>Cuenta de pérdida que se abonó en la baja <input id="rsPerdida" value="6104"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="rsOk">Registrar recuperación</button>' });
      $('#rsOk', bg).addEventListener('click', async () => {
        try {
          const r = await api(cpath(`/fiscal/activos/${a.id}/recuperacion`), { method: 'POST', body: { fecha: $('#rsFecha', bg).value,
            monto: aCentavos($('#rsMonto', bg).value), cuentaCobro: $('#rsCobro', bg).value, cuentaPerdida: $('#rsPerdida', bg).value } });
          bg.remove(); toast(`Recuperado ${money(r.recuperacion)} · pérdida neta ${money(r.perdida_neta)}`); VIEWS.depreciacion.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }));
    $$('[data-baja]').forEach((b) => b.addEventListener('click', () => {
      const a = d.activos.find((x) => String(x.id) === b.dataset.baja);
      const bg = modal({ title: `Baja de ${a.nombre}`, body: `
        <p class="muted">Valor original ${money(a.monto)} · depreciación acumulada ${money(a.depreciacion_acumulada)} · valor contable ${money(Number(a.monto) - Number(a.depreciacion_acumulada))}</p>
        <label>Fecha de la baja <input type="date" id="bjFecha"></label>
        <label>Tipo de baja <select id="bjTipo"><option value="venta">Venta</option><option value="siniestro">Siniestro (seguro)</option><option value="destruccion">Destrucción</option><option value="donacion">Donación</option></select></label>
        <label>Precio de venta o seguro (pesos) <input id="bjPrecio" inputmode="decimal" value="0"></label>
        <label>Cuenta de cobro (banco o clientes) <input id="bjCobro" value="1101"></label>
        <label>Cuenta de utilidad <input id="bjGan" value="7101"></label>
        <label>Cuenta de pérdida <input id="bjPer" value="6104"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="bjOk">Dar de baja</button>' });
      $('#bjOk', bg).addEventListener('click', async () => {
        try {
          const r = await api(cpath(`/fiscal/activos/${a.id}/baja`), { method: 'POST', body: { fecha: $('#bjFecha', bg).value,
            tipo: $('#bjTipo', bg).value, precioVenta: aCentavos($('#bjPrecio', bg).value), cuentaCobro: $('#bjCobro', bg).value,
            cuentaGanancia: $('#bjGan', bg).value, cuentaPerdida: $('#bjPer', bg).value } });
          bg.remove(); toast(`Baja registrada: ${r.resultado >= 0 ? 'utilidad' : 'pérdida'} ${money(Math.abs(r.resultado))}`); VIEWS.depreciacion.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }));
    $('#depOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/depreciar'), { method: 'POST', body: { periodo: $('#depMes').value } });
        toast(r.total ? `Depreciación ${money(r.total)} · póliza ${r.poliza_id ? 'en borrador' : 'sin póliza'}` : 'Sin activos por depreciar');
        VIEWS.depreciacion.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.moneda = {
  async render() {
    setHead('Moneda extranjera', 'Tipo de cambio y revaluación al cierre contra la cuenta de utilidad o pérdida cambiaria');
    const cuentas = await api(cpath('/fiscal/moneda'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Cuentas en moneda extranjera</h3></div>
        <div class="body">${cuentas.length ? table({
          columns: [
            { header: 'Cuenta', render: (r) => `<span class="mono">${esc(r.cuenta)}</span>` },
            { header: 'Moneda', render: (r) => esc(r.moneda) },
            { header: 'Saldo', num: true, render: (r) => money(r.saldo_me) },
            { header: 'TC original', num: true, render: (r) => String(r.tc_original) },
            { header: 'TC actual', num: true, render: (r) => String(r.tc_actual) },
            { header: 'Valor original', num: true, render: (r) => money(r.valor_original) },
            { header: 'Valor actual', num: true, render: (r) => money(r.valor_actual) },
            { header: 'Diferencia', num: true, render: (r) => money(r.diferencia) },
          ], rows: cuentas, empty: 'Sin cuentas',
        }) : '<p class="muted">Sin cuentas en moneda extranjera.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Cuenta <input id="mcCuenta" value="1101"></label>
          <label>Moneda <input id="mcMoneda" value="USD"></label>
          <label>Saldo en la moneda (pesos) <input id="mcSaldo" inputmode="decimal"></label>
          <label>Tipo de cambio original <input id="mcTc" inputmode="decimal" value="17"></label>
          <button class="btn" id="mcOk">Registrar cuenta</button>
        </div></div></div>
      <div class="panel-block"><div class="head"><h3>Revaluar al cierre</h3></div>
        <div class="body"><div class="form-grid">
          <label>Fecha <input type="date" id="rvFecha"></label>
          <label>Tipo de cambio nuevo <input id="rvTc" inputmode="decimal"></label>
          <label>Moneda (vacío = todas) <input id="rvMoneda"></label>
          <label>Cuenta de ganancia <input id="rvGan" value="702.01"></label>
          <label>Cuenta de pérdida <input id="rvPer" value="701.01"></label>
          <button class="btn primary" id="rvOk">Revaluar</button>
        </div>
        <div id="rvRes" class="muted"></div></div></div>`);
    $('#mcOk').addEventListener('click', async () => {
      try {
        await api(cpath('/fiscal/moneda/cuentas'), { method: 'POST', body: { cuenta: $('#mcCuenta').value, moneda: $('#mcMoneda').value,
          saldoMe: aCentavos($('#mcSaldo').value), tcOriginal: Number($('#mcTc').value) } });
        toast('Cuenta registrada'); VIEWS.moneda.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#rvOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/moneda/revaluar'), { method: 'POST', body: { fecha: $('#rvFecha').value, tipoCambio: Number($('#rvTc').value),
          moneda: $('#rvMoneda').value || null, cuentaGanancia: $('#rvGan').value, cuentaPerdida: $('#rvPer').value } });
        toast(`Revaluación: ganancia ${money(r.ganancia)}, pérdida ${money(r.perdida)}`); VIEWS.moneda.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.pagospro = {
  async render() {
    setHead('Pagos provisionales de ISR', 'Persona moral: ingresos acumulados × coeficiente de utilidad, menos pagos anteriores');
    const pagos = await api(cpath('/fiscal/pagos'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Pagos del ejercicio</h3></div>
        <div class="body">${pagos.length ? table({
          columns: [
            { header: 'Mes', render: (r) => `${String(r.mes).padStart(2, '0')}/${r.ejercicio}` },
            { header: 'Ingresos acumulados', num: true, render: (r) => money(r.ingresos_nominales) },
            { header: 'Coeficiente', num: true, render: (r) => String(r.coeficiente) },
            { header: 'Utilidad estimada', num: true, render: (r) => money(r.utilidad_estimada) },
            { header: 'Base', num: true, render: (r) => money(r.base) },
            { header: 'Impuesto 30 %', num: true, render: (r) => money(r.impuesto) },
            { header: 'Pagos anteriores', num: true, render: (r) => money(r.pagos_anteriores) },
            { header: 'A cargo', num: true, render: (r) => money(r.a_cargo) },
            { header: 'Pago en exceso', num: true, render: (r) => (Number(r.pago_en_exceso || 0) ? money(r.pago_en_exceso) : '—') },
          ], rows: pagos, empty: 'Sin pagos',
        }) : '<p class="muted">Sin pagos registrados.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Ejercicio <input id="ppAnio" type="number" value="${new Date().getFullYear()}"></label>
          <label>Mes <input id="ppMes" type="number" min="1" max="12" value="1"></label>
          <label>Ingresos nominales acumulados (pesos) <input id="ppIng" inputmode="decimal"></label>
          <label>Coeficiente de utilidad <input id="ppCoef" inputmode="decimal" value="0.08"></label>
          <label>PTU pagada (pesos) <input id="ppPtu" inputmode="decimal" value="0"></label>
          <label>Pérdidas aplicadas (pesos) <input id="ppPerd" inputmode="decimal" value="0"></label>
          <button class="btn primary" id="ppOk">Calcular y guardar</button>
        </div>
        <p class="muted">Los pagos anteriores se suman de los meses ya capturados del mismo ejercicio.</p></div></div>`);
    $('#ppOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/pagos'), { method: 'POST', body: { ejercicio: Number($('#ppAnio').value), mes: Number($('#ppMes').value),
          ingresosNominales: aCentavos($('#ppIng').value), coeficiente: Number($('#ppCoef').value), ptuPagada: aCentavos($('#ppPtu').value),
          perdidasAplicadas: aCentavos($('#ppPerd').value) } });
        toast(`A cargo ${money(r.a_cargo)}`); VIEWS.pagospro.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.perdidas = {
  async render() {
    setHead('Pérdidas fiscales', 'Registro por ejercicio y aplicación en los diez ejercicios siguientes, de la más antigua a la más reciente');
    const lista = await api(cpath('/fiscal/perdidas'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Pérdidas registradas</h3></div>
        <div class="body">${lista.length ? table({
          columns: [
            { header: 'Ejercicio', render: (r) => String(r.ejercicio_origen) },
            { header: 'Original', num: true, render: (r) => money(r.monto_original) },
            { header: 'Remanente', num: true, render: (r) => money(r.remanente) },
            { header: 'Vigente hasta', render: (r) => String(r.vigente_hasta) },
            { header: 'Estado', render: (r) => `<span class="badge ${r.agotada ? '' : 'ok'}">${r.agotada ? 'agotada' : 'vigente'}</span>` },
          ], rows: lista, empty: 'Sin pérdidas',
        }) : '<p class="muted">Sin pérdidas registradas.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Ejercicio de origen <input id="pfAnio" type="number" value="${new Date().getFullYear() - 1}"></label>
          <label>Monto (pesos) <input id="pfMonto" inputmode="decimal"></label>
          <button class="btn" id="pfOk">Registrar pérdida</button>
        </div>
        <div class="form-grid" style="margin-top:10px">
          <label>Ejercicio en que se aplica <input id="paAnio" type="number" value="${new Date().getFullYear()}"></label>
          <label>Monto a aplicar (pesos) <input id="paMonto" inputmode="decimal"></label>
          <button class="btn primary" id="paOk">Aplicar pérdida</button>
        </div>
        <div id="paRes" class="muted"></div></div></div>`);
    $('#pfOk').addEventListener('click', async () => {
      try { await api(cpath('/fiscal/perdidas'), { method: 'POST', body: { ejercicio: Number($('#pfAnio').value), monto: aCentavos($('#pfMonto').value) } }); toast('Pérdida registrada'); VIEWS.perdidas.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
    $('#paOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/perdidas/aplicar'), { method: 'POST', body: { ejercicio: Number($('#paAnio').value), monto: aCentavos($('#paMonto').value) } });
        toast(`Aplicado ${money(r.aplicado)}${r.aviso ? ' · ' + r.aviso : ''}`); VIEWS.perdidas.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.saldosfavor = {
  async render() {
    setHead('Saldos a favor y pago de lo indebido', 'Saldo por impuesto y ejercicio; compensaciones, devoluciones y actualización por factor');
    const l = await api(cpath('/fiscal/saldos'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Saldos</h3><span class="badge">${money(l.total)}</span></div>
        <div class="body">${l.saldos.length ? table({
          columns: [
            { header: 'Impuesto', render: (r) => esc(r.impuesto) },
            { header: 'Ejercicio', render: (r) => String(r.ejercicio) },
            { header: 'Origen', render: (r) => esc(r.origen) },
            { header: 'Monto', num: true, render: (r) => money(r.monto) },
            { header: 'Remanente', num: true, render: (r) => money(r.remanente) },
            { header: '', render: (r) => `<button class="btn sm" data-sf="${r.id}">Compensar</button> <button class="btn sm" data-sfa="${r.id}">Actualizar</button> <a class="btn sm" href="${esc(cpath(`/fiscal/saldos/${r.id}/constancia`))}" target="_blank" rel="noopener">Constancia</a>` },
          ], rows: l.saldos, empty: 'Sin saldos',
        }) : '<p class="muted">Sin saldos a favor.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Impuesto <select id="sfImp"><option>ISR</option><option>IVA</option></select></label>
          <label>Ejercicio <input id="sfAnio" type="number" value="${new Date().getFullYear() - 1}"></label>
          <label>Monto (pesos) <input id="sfMonto" inputmode="decimal"></label>
          <label>Origen <select id="sfOrigen"><option value="declaracion">Declaración</option><option value="pago_indebido">Pago de lo indebido</option></select></label>
          <button class="btn primary" id="sfOk">Registrar saldo</button>
        </div></div></div>
      <div class="panel-block"><div class="head"><h3>Movimientos</h3></div>
        <div class="body">${l.movimientos.length ? table({
          columns: [
            { header: 'Saldo', render: (r) => String(r.saldo_id) },
            { header: 'Fecha', render: (r) => dateMX(r.fecha) },
            { header: 'Tipo', render: (r) => esc(r.tipo) },
            { header: 'Monto', num: true, render: (r) => money(r.monto) },
            { header: 'Contra', render: (r) => esc(r.contra || '—') },
          ], rows: l.movimientos, empty: 'Sin movimientos',
        }) : '<p class="muted">Sin movimientos.</p>'}</div></div>`);
    $('#sfOk').addEventListener('click', async () => {
      try {
        await api(cpath('/fiscal/saldos'), { method: 'POST', body: { impuesto: $('#sfImp').value, ejercicio: Number($('#sfAnio').value),
          monto: aCentavos($('#sfMonto').value), origen: $('#sfOrigen').value } });
        toast('Saldo registrado'); VIEWS.saldosfavor.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $$('[data-sf]').forEach((b) => b.addEventListener('click', async () => {
      const monto = window.prompt('Monto a compensar (pesos):');
      if (!monto) return;
      try {
        const r = await api(cpath(`/fiscal/saldos/${b.dataset.sf}/aplicar`), { method: 'POST', body: { monto: aCentavos(monto), contra: 'compensación' } });
        toast(`Remanente ${money(r.remanente)}`); VIEWS.saldosfavor.render();
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-sfa]').forEach((b) => b.addEventListener('click', async () => {
      const factor = window.prompt('Factor de actualización por INPC:', '1.05');
      if (!factor) return;
      try {
        const r = await api(cpath(`/fiscal/saldos/${b.dataset.sfa}/actualizar`), { method: 'POST', body: { factor: Number(factor) } });
        toast(`Remanente actualizado ${money(r.remanente)}`); VIEWS.saldosfavor.render();
      } catch (e) { toast(e.message, 'error'); }
    }));
  },
};

VIEWS.cufin = {
  async render() {
    setHead('CUFIN y CUCA', 'Utilidad fiscal neta, saldo de CUFIN, ISR del excedente y capital de aportación actualizado');
    const d = await api(cpath('/fiscal/cufin'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>CUFIN por ejercicio</h3></div>
        <div class="body">${d.cufin.length ? table({
          columns: [
            { header: 'Ejercicio', render: (r) => String(r.ejercicio) }, { header: 'Saldo inicial', num: true, render: (r) => money(r.saldo_inicial) },
            { header: 'Utilidad fiscal', num: true, render: (r) => money(r.utilidad_fiscal) }, { header: 'ISR', num: true, render: (r) => money(r.isr_ejercicio) },
            { header: 'UFIN', num: true, render: (r) => money(r.ufin) }, { header: 'Dividendos', num: true, render: (r) => money(r.dividendos) },
            { header: 'ISR de dividendos', num: true, render: (r) => money(r.isr_dividendos) }, { header: 'Saldo final', num: true, render: (r) => money(r.saldo_final) },
          ], rows: d.cufin, empty: 'Sin CUFIN',
        }) : '<p class="muted">Sin cálculos de CUFIN.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Ejercicio <input id="cuAnio" type="number" value="${new Date().getFullYear()}"></label>
          <label>CUFIN inicial (pesos) <input id="cuIni" inputmode="decimal"></label>
          <label>Utilidad fiscal (pesos) <input id="cuUtil" inputmode="decimal"></label>
          <label>ISR del ejercicio (pesos) <input id="cuIsr" inputmode="decimal"></label>
          <label>PTU pagada (pesos) <input id="cuPtu" inputmode="decimal" value="0"></label>
          <label>Dividendos pagados (pesos) <input id="cuDiv" inputmode="decimal" value="0"></label>
          <label>Acciones en circulación <input id="cuAcc" inputmode="numeric" value="0"></label>
          <button class="btn primary" id="cuOk">Calcular CUFIN</button>
        </div></div></div>
      <div class="panel-block"><div class="head"><h3>CUCA por ejercicio</h3></div>
        <div class="body">${d.cuca.length ? table({
          columns: [
            { header: 'Ejercicio', render: (r) => String(r.ejercicio) }, { header: 'Saldo inicial', num: true, render: (r) => money(r.saldo_inicial) },
            { header: 'Aportaciones', num: true, render: (r) => money(r.aportaciones) }, { header: 'Reembolsos', num: true, render: (r) => money(r.reembolsos) },
            { header: 'Saldo final', num: true, render: (r) => money(r.saldo_final) },
          ], rows: d.cuca, empty: 'Sin CUCA',
        }) : '<p class="muted">Sin cálculos de CUCA.</p>'}
        <div class="form-grid" style="margin-top:10px">
          <label>Ejercicio <input id="caAnio" type="number" value="${new Date().getFullYear()}"></label>
          <label>CUCA inicial (pesos) <input id="caIni" inputmode="decimal"></label>
          <label>INPC inicio <input id="caInpc1" inputmode="decimal" value="1"></label>
          <label>INPC final <input id="caInpc2" inputmode="decimal" value="1"></label>
          <label>Aportaciones (pesos) <input id="caAp" inputmode="decimal" value="0"></label>
          <label>Reembolsos (pesos) <input id="caRe" inputmode="decimal" value="0"></label>
          <button class="btn primary" id="caOk">Calcular CUCA</button>
        </div></div></div>`);
    $('#cuOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/cufin'), { method: 'POST', body: { ejercicio: Number($('#cuAnio').value), saldoInicial: aCentavos($('#cuIni').value),
          utilidadFiscal: aCentavos($('#cuUtil').value), isrEjercicio: aCentavos($('#cuIsr').value), ptu: aCentavos($('#cuPtu').value), dividendos: aCentavos($('#cuDiv').value), acciones: Number($('#cuAcc').value) } });
        toast(`CUFIN final ${money(r.saldo_final)}`); VIEWS.cufin.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#caOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/cuca'), { method: 'POST', body: { ejercicio: Number($('#caAnio').value), saldoInicial: aCentavos($('#caIni').value),
          inpcInicio: Number($('#caInpc1').value), inpcFinal: Number($('#caInpc2').value), aportaciones: aCentavos($('#caAp').value), reembolsos: aCentavos($('#caRe').value) } });
        toast(`CUCA final ${money(r.saldo_final)}`); VIEWS.cufin.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.isn = {
  async render() {
    setHead('Impuesto sobre nómina', 'Tasa estatal con fuente y vigencia; cálculo sobre la base gravable');
    const tarifas = await api(cpath('/fiscal/isn'));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Tarifas por estado</h3></div>
        <div class="body">${tarifas.length ? table({
          columns: [
            { header: 'Estado', render: (r) => esc(r.estado) }, { header: 'Tasa', num: true, render: (r) => `${num(r.tasa)} %` },
            { header: 'Fuente', render: (r) => esc(r.fuente || '—') }, { header: 'Vigencia desde', render: (r) => dateMX(r.vigencia_desde) },
          ], rows: tarifas, empty: 'Sin tarifas',
        }) : '<p class="muted">Sin tarifas capturadas.</p>'}
        ${state.user?.is_superadmin ? `<div class="form-grid" style="margin-top:10px">
          <label>Estado <input id="isnEstado"></label><label>Tasa % <input id="isnTasa" inputmode="decimal"></label>
          <label>Fuente <input id="isnFuente"></label><label>Vigencia desde <input type="date" id="isnVig"></label>
          <button class="btn" id="isnOk">Agregar tarifa</button></div>` : '<p class="muted">Las tarifas las carga el superadministrador.</p>'}</div></div>
      <div class="panel-block"><div class="head"><h3>Calcular ISN</h3></div>
        <div class="body"><div class="form-grid">
          <label>Estado <input id="isnC"></label><label>Fecha <input type="date" id="isnF"></label>
          <label>Base gravable (pesos) <input id="isnBase" inputmode="decimal"></label>
          <label>Provisionado (pesos) <input id="isnProv" inputmode="decimal" value="0"></label>
          <button class="btn primary" id="isnCalc">Calcular</button>
        </div><div id="isnRes" class="muted"></div></div></div>`);
    if (state.user?.is_superadmin) {
      $('#isnOk').addEventListener('click', async () => {
        try { await api(cpath('/fiscal/isn/tarifas'), { method: 'POST', body: { estado: $('#isnEstado').value, tasa: Number($('#isnTasa').value), fuente: $('#isnFuente').value, vigenciaDesde: $('#isnVig').value } }); toast('Tarifa guardada'); VIEWS.isn.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
    }
    $('#isnCalc').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/fiscal/isn/calcular'), { method: 'POST', body: { estado: $('#isnC').value, fecha: $('#isnF').value, base: aCentavos($('#isnBase').value), provisionado: aCentavos($('#isnProv').value) } });
        $('#isnRes').textContent = `ISN ${money(r.impuesto)} (${num(r.tasa)} %) · diferencia contra lo provisionado ${money(r.diferencia)}`;
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.ema = {
  async render() {
    setHead('Emisiones EMA y EBA', 'Cuotas del IMSS por rama importadas del archivo, cruzadas contra lo provisionado');
    const periodo = new Date().toISOString().slice(0, 7);
    const cr = await api(cpath(`/fiscal/ema?periodo=${periodo}`));
    setContent(`
      <div class="panel-block"><div class="head"><h3>Cruce del periodo ${esc(periodo)}</h3></div>
        <div class="body">${cr.ramas.length ? table({
          columns: [{ header: 'Rama', render: (r) => esc(r.rama) }, { header: 'Importe', num: true, render: (r) => money(r.importe) }],
          rows: cr.ramas, empty: 'Sin ramas',
        }) : '<p class="muted">Sin emisiones importadas en el periodo.</p>'}
        <p class="muted">Total emisiones ${money(cr.total)} · provisionado ${money(cr.provisionado)} · diferencia ${money(cr.diferencia)}</p></div></div>
      <div class="panel-block"><div class="head"><h3>Importar emisiones</h3></div>
        <div class="body"><div class="form-grid">
          <label>Periodo <input type="month" id="emaPeriodo" value="${esc(periodo)}"></label>
          <label>Provisionado (pesos) <input id="emaProv" inputmode="decimal" value="0"></label>
        </div>
        <textarea id="emaTexto" rows="4" placeholder="registro patronal, rama, importe"></textarea>
        <button class="btn primary" id="emaOk">Importar y cruzar</button></div></div>`);
    $('#emaOk').addEventListener('click', async () => {
      try {
        await api(cpath('/fiscal/ema'), { method: 'POST', body: { periodo: $('#emaPeriodo').value, texto: $('#emaTexto').value } });
        toast('Emisiones importadas'); VIEWS.ema.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.pld = {
  async render() {
    setHead('Actividades vulnerables (PLD)', 'Umbral en UMA, detección desde CFDI, aviso del mes y expediente del cliente');
    const d = await api(cpath(`/pld?periodo=${new Date().toISOString().slice(0, 7)}`));
    const sup = !!state.user?.is_superadmin;
    const cal = d.calendario;
    setContent(`
      <div class="panel-block"><div class="head"><h3>Actividad de la empresa</h3>
        <span class="badge ${d.config ? 'ok' : 'warn'}">${d.config ? esc(d.config.actividad) : 'sin configurar'}</span></div>
        <div class="body"><div class="form-grid">
          <label>Actividad <select id="plAct">${(d.umbrales.length ? d.umbrales : []).map((u) => `<option value="${esc(u.actividad)}">${esc(u.actividad)} · ${num(u.umbral_uma)} UMA</option>`).join('') || '<option value="">(cargue umbrales primero)</option>'}</select></label>
          <button class="btn" id="plCfg">Guardar actividad</button>
          <button class="btn primary" id="plDet">Detectar operaciones en efectivo del mes</button>
        </div>
        ${sup ? `<div class="form-grid" style="margin-top:8px">
          <label>Actividad nueva <input id="umAct"></label><label>Umbral (UMA) <input id="umUma" inputmode="decimal"></label>
          <label>Fuente <input id="umFuente"></label><label>Vigencia desde <input type="date" id="umVig"></label>
          <button class="btn" id="umOk">Agregar umbral</button></div>` : '<p class="muted">Los umbrales en UMA los carga el superadministrador con su fuente y vigencia.</p>'}
        </div></div>
      <div class="panel-block"><div class="head"><h3>Acumulado por tercero · ${esc(d.periodo)}</h3><span class="badge">${money(d.acumulado.total)}</span></div>
        <div class="body">${d.acumulado.terceros.length ? table({
          columns: [
            { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc || '—')}</span>` },
            { header: 'Tercero', render: (r) => esc(r.tercero || '') },
            { header: 'Operaciones', num: true, render: (r) => String(r.operaciones) },
            { header: 'Acumulado', num: true, render: (r) => money(r.monto) },
            { header: 'Umbral', render: (r) => (r.relevante ? '<span class="badge danger">alcanzado</span>' : '<span class="muted">no</span>') },
          ], rows: d.acumulado.terceros, empty: 'Sin operaciones',
        }) : '<p class="muted">Sin operaciones detectadas en el mes.</p>'}
        <p class="muted">Umbral vigente: ${money(d.acumulado.umbral_pesos)}</p></div></div>
      <div class="panel-block"><div class="head"><h3>Aviso del mes</h3>
        <span class="badge ${cal.presentado ? 'ok' : cal.requiere_aviso ? 'danger' : 'warn'}">${cal.presentado ? 'presentado' : cal.requiere_aviso ? (cal.vencido ? 'vencido' : 'por presentar') : 'no requiere'}</span></div>
        <div class="body"><p class="muted">Vence el ${dateMX(cal.fecha_limite)} · ${cal.operaciones} operaciones · acumulado ${money(cal.acumulado)}</p>
        <div class="form-grid">
          <label>Folio del aviso <input id="avFolio"></label>
          <label>Acuse (texto o archivo) <input id="avAcuse"></label>
          <button class="btn" id="avOk">Registrar presentación</button>
        </div>
        <div class="actions" style="margin-top:8px">
          <a class="btn" href="${esc(cpath(`/pld/aviso/${d.periodo}`))}" target="_blank" rel="noopener">Aviso CSV</a>
          <a class="btn" href="${esc(cpath(`/pld/aviso/${d.periodo}?formato=xml`))}" target="_blank" rel="noopener">Aviso XML</a>
          <a class="btn" href="${esc(cpath(`/pld/ceros/${d.periodo}`))}" target="_blank" rel="noopener">Informe en ceros (PDF)</a>
        </div>
        <p class="muted">El archivo sirve para capturar el aviso en el portal del SPPLD; la presentación la hace usted.</p></div></div>
      <div class="panel-block"><div class="head"><h3>Expediente del cliente</h3></div>
        <div class="body">${d.expedientes.length ? table({
          columns: [
            { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc)}</span>` }, { header: 'Nombre', render: (r) => esc(r.nombre || '') },
            { header: 'Identificación', render: (r) => (r.identificacion ? 'sí' : 'no') }, { header: 'Comprobante', render: (r) => (r.comprobante_domicilio ? 'sí' : 'no') },
            { header: 'PEP', render: (r) => (r.pep ? 'sí' : 'no') }, { header: 'Riesgo', render: (r) => esc(r.riesgo || '—') },
            { header: 'Expediente', render: (r) => `<span class="badge ${r.completo ? 'ok' : 'warn'}">${r.completo ? 'completo' : 'incompleto'}</span>` },
          ], rows: d.expedientes, empty: 'Sin expedientes',
        }) : '<p class="muted">Sin expedientes.</p>'}
        <div class="form-grid" style="margin-top:8px">
          <label>RFC <input id="exRfc"></label><label>Nombre <input id="exNom"></label>
          <label>Identificación <select id="exId"><option value="1">sí</option><option value="0">no</option></select></label>
          <label>Comprobante de domicilio <select id="exDom"><option value="1">sí</option><option value="0">no</option></select></label>
          <label>PEP <select id="exPep"><option value="0">no</option><option value="1">sí</option></select></label>
          <button class="btn" id="exOk">Guardar expediente</button>
        </div></div></div>`);
    $('#plCfg').addEventListener('click', async () => {
      try { await api(cpath('/pld/config'), { method: 'POST', body: { actividad: $('#plAct').value } }); toast('Actividad guardada'); VIEWS.pld.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
    $('#plDet').addEventListener('click', async () => {
      try { const r = await api(cpath('/pld/detectar'), { method: 'POST', body: { periodo: d.periodo } }); toast(`${r.nuevas} operaciones nuevas de ${r.cfdis_en_efectivo} CFDI en efectivo`); VIEWS.pld.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
    if (sup) {
      $('#umOk').addEventListener('click', async () => {
        try { await api(cpath('/pld/umbrales'), { method: 'POST', body: { actividad: $('#umAct').value, umbralUma: Number($('#umUma').value), fuente: $('#umFuente').value, vigenciaDesde: $('#umVig').value } }); toast('Umbral guardado'); VIEWS.pld.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
    }
    $('#avOk').addEventListener('click', async () => {
      try { await api(cpath('/pld/avisos/presentar'), { method: 'POST', body: { periodo: d.periodo, folio: $('#avFolio').value, acuse: $('#avAcuse').value } }); toast('Aviso registrado'); VIEWS.pld.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
    $('#exOk').addEventListener('click', async () => {
      try { await api(cpath('/pld/expedientes'), { method: 'POST', body: { rfc: $('#exRfc').value, nombre: $('#exNom').value, identificacion: $('#exId').value === '1', comprobanteDomicilio: $('#exDom').value === '1', pep: $('#exPep').value === '1' } }); toast('Expediente guardado'); VIEWS.pld.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.iacontable = {
  async render() {
    setHead('Contabilizar por instrucciones', 'Escriba la operación en español: la IA propone la póliza en borrador y usted la acepta');
    const [cons, lista] = await Promise.all([api(cpath('/ai/consentimiento')), api(cpath('/ai/instrucciones'))]);
    setContent(`
      <div class="panel-block"><div class="head"><h3>Consentimiento de la empresa</h3>
        <span class="badge ${cons.aceptado ? 'ok' : 'warn'}">${cons.aceptado ? 'aceptado' : 'pendiente'}</span></div>
        <div class="body"><p class="muted">La IA lee los CFDI, las pólizas y el catálogo de este RFC. No envía datos a terceros y nunca contabiliza: sólo propone pólizas en borrador.</p>
        <button class="btn" id="iaCons">${cons.aceptado ? 'Revocar consentimiento' : 'Aceptar consentimiento'}</button></div></div>
      <div class="panel-block"><div class="head"><h3>Instrucción</h3></div>
        <div class="body"><textarea id="iaTexto" rows="2" placeholder="Ejemplo: pagamos renta de marzo por 25,000.00 el 05/03/2026"></textarea>
        <button class="btn primary" id="iaOk">Proponer póliza</button><div id="iaRes" class="muted"></div></div></div>
      <div class="panel-block"><div class="head"><h3>Propuestas</h3></div>
        <div class="body">${lista.length ? table({
          columns: [
            { header: 'Instrucción', render: (r) => esc(r.texto) },
            { header: 'Monto', num: true, render: (r) => money(r.resultado?.monto || 0) },
            { header: 'Cuenta', render: (r) => esc(r.resultado?.cuenta || '—') },
            { header: 'Póliza', render: (r) => (r.poliza_id ? `#${r.poliza_id}` : '—') },
            { header: 'Estado', render: (r) => `<span class="badge ${r.estado === 'aceptada' ? 'ok' : r.estado === 'pregunta' ? 'warn' : ''}">${esc(r.estado)}</span>` },
            { header: '', render: (r) => (r.estado === 'propuesta' ? `<button class="btn sm" data-acep="${r.id}">Aceptar</button> <button class="btn sm" data-desc="${r.id}">Descartar</button>`
              : r.estado === 'pregunta' ? `${esc(r.pregunta || '')} <input placeholder="cuenta" style="width:90px" data-resp="${r.id}"> <button class="btn sm" data-respbtn="${r.id}">Responder</button>` : '') },
          ], rows: lista, empty: 'Sin instrucciones',
        }) : '<p class="muted">Sin instrucciones todavía.</p>'}</div></div>`);
    $('#iaCons').addEventListener('click', async () => {
      try {
        if (cons.aceptado) await api(cpath('/ai/consentimiento/revocar'), { method: 'POST', body: {} });
        else await api(cpath('/ai/consentimiento'), { method: 'POST', body: {} });
        toast('Consentimiento actualizado'); VIEWS.iacontable.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#iaOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/ai/instrucciones'), { method: 'POST', body: { texto: $('#iaTexto').value } });
        $('#iaRes').textContent = r.estado === 'pregunta' ? `Pregunta: ${r.pregunta}` : r.explicacion;
        VIEWS.iacontable.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $$('[data-acep]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(cpath(`/ai/instrucciones/${b.dataset.acep}/aceptar`), { method: 'POST', body: {} }); toast('Propuesta aceptada: la póliza sigue en borrador'); VIEWS.iacontable.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-respbtn]').forEach((b) => b.addEventListener('click', async () => {
      const cuenta = document.querySelector(`[data-resp="${b.dataset.respbtn}"]`).value;
      try {
        const r = await api(cpath(`/ai/instrucciones/${b.dataset.respbtn}/responder`), { method: 'POST', body: { cuenta } });
        toast(`Aprendido: «${r.regla.concepto}» va a ${r.regla.cuenta} ${r.regla.nombre}`); VIEWS.iacontable.render();
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-desc]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(cpath(`/ai/instrucciones/${b.dataset.desc}/descartar`), { method: 'POST', body: {} }); toast('Propuesta descartada'); VIEWS.iacontable.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
  },
};

/* --------------------------- Cartera de clientes -------------------------- */

const REGIMENES = [
  ['601', 'General de Ley Personas Morales'], ['603', 'Personas Morales con Fines no Lucrativos'],
  ['605', 'Sueldos y Salarios e Ingresos Asimilados a Salarios'], ['606', 'Arrendamiento'],
  ['612', 'Personas Físicas con Actividades Empresariales y Profesionales'], ['616', 'Sin obligaciones fiscales'],
  ['621', 'Incorporación Fiscal'], ['626', 'Régimen Simplificado de Confianza'],
];

VIEWS.clientes = {
  filtro: { texto: '', regimen: '', alerta: '', orden: 'nombre', archivados: false },
  async render() {
    setHead('Mis clientes', 'Cartera de RFC: cada uno aislado, con sus pendientes y alertas');
    setActions('<button class="btn primary" id="cliNuevo">Agregar RFC</button><button class="btn" id="cliRefrescar">Actualizar</button>');
    setAside(`<h3>Cómo funciona</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Cada RFC es un libro aparte: sus cuentas, pólizas, CFDI, periodos y archivos están aislados. Un colaborador sólo ve los RFC a los que fue invitado.</p>`);
    const f = this.filtro;
    const datos = await api(`/clientes${f.archivados ? '?archivados=1' : ''}`);
    const texto = f.texto.trim().toLowerCase();
    let filas = datos.filter((c) => (!texto || c.rfc.toLowerCase().includes(texto) || c.legal_name.toLowerCase().includes(texto))
      && (!f.regimen || c.tax_regime === f.regimen) && (!f.alerta || c.alertas.some((a) => a.tipo === f.alerta)));
    filas = filas.slice().sort((a, b) => (f.orden === 'pendientes' ? b.pendientes - a.pendientes : a.legal_name.localeCompare(b.legal_name)));
    const regimenes = [...new Set(datos.map((c) => c.tax_regime).filter(Boolean))];
    setContent(`
      <div class="panel-block"><div class="head"><h3>Cartera</h3><span class="badge">${filas.length} RFC</span></div>
        <div class="body">
          <div class="form-grid">
            <label>Buscar <input id="cliBuscar" placeholder="RFC o razón social" value="${esc(f.texto)}"></label>
            <label>Régimen <select id="cliRegimen"><option value="">Todos</option>${regimenes.map((r) => `<option value="${esc(r)}" ${f.regimen === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
            <label>Alerta <select id="cliAlerta"><option value="">Todas</option><option value="sellos" ${f.alerta === 'sellos' ? 'selected' : ''}>Sellos por vencer</option><option value="opinion" ${f.alerta === 'opinion' ? 'selected' : ''}>Opinión negativa</option><option value="buzon" ${f.alerta === 'buzon' ? 'selected' : ''}>Buzón con plazo</option><option value="conciliacion" ${f.alerta === 'conciliacion' ? 'selected' : ''}>Conciliación pendiente</option></select></label>
            <label>Orden <select id="cliOrden"><option value="nombre" ${f.orden === 'nombre' ? 'selected' : ''}>Por nombre</option><option value="pendientes" ${f.orden === 'pendientes' ? 'selected' : ''}>Por pendientes</option></select></label>
            <label>Archivados <select id="cliArchivados"><option value="0" ${!f.archivados ? 'selected' : ''}>No mostrar</option><option value="1" ${f.archivados ? 'selected' : ''}>Incluir</option></select></label>
          </div>
          ${filas.length ? table({
            columns: [
              { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc)}</span>` },
              { header: 'Razón social', render: (r) => esc(r.legal_name) },
              { header: 'Régimen', render: (r) => esc(r.tax_regime || '—') },
              { header: 'Último periodo abierto', render: (r) => esc(r.ultimo_periodo || '—') },
              { header: 'Pólizas en borrador', num: true, render: (r) => num(r.polizas_borrador) },
              { header: 'CFDI sin contabilizar', num: true, render: (r) => num(r.cfdi_sin_contabilizar) },
              { header: 'Alertas', render: (r) => (r.alertas.length ? r.alertas.map((a) => `<span class="badge warn">${esc(a.texto)}</span>`).join(' ') : '<span class="muted">—</span>') },
              { header: 'Estado', render: (r) => (r.eliminacion_pendiente ? `<span class="badge danger">eliminación ${dateMX(r.delete_after)}</span>` : r.archivado ? '<span class="badge">archivado</span>' : `<span class="badge ok">${esc(r.role)}</span>`) },
              { header: '', render: (r) => `${r.eliminacion_pendiente ? '' : r.archivado ? `<button class="btn sm" data-reactivar="${r.id}">Reactivar</button>` : `<button class="btn sm primary" data-abrir="${r.id}">Abrir</button>`}
                  <button class="btn sm" data-equipo="${r.id}">Equipo</button>
                  ${r.archivado ? '' : `<button class="btn sm" data-archivar="${r.id}">Archivar</button>`}
                  ${r.eliminacion_pendiente ? `<button class="btn sm" data-cancelar="${r.id}">Cancelar eliminación</button>` : `<button class="btn sm" data-eliminar="${r.id}">Eliminar</button>`}` },
            ], rows: filas, empty: 'Sin RFC que coincidan',
          }) : '<p class="muted">Aún no tiene RFC en su cartera. Use «Agregar RFC».</p>'}
        </div></div>`);
    const re = () => { VIEWS.clientes.filtro = { texto: $('#cliBuscar').value, regimen: $('#cliRegimen').value, alerta: $('#cliAlerta').value, orden: $('#cliOrden').value, archivados: $('#cliArchivados').value === '1' }; VIEWS.clientes.render(); };
    $('#cliBuscar').addEventListener('change', re);
    ['#cliRegimen', '#cliAlerta', '#cliOrden', '#cliArchivados'].forEach((s) => $(s).addEventListener('change', re));
    $('#cliRefrescar').addEventListener('click', () => VIEWS.clientes.render());
    $('#cliNuevo').addEventListener('click', () => abrirAsistenteRfc());
    $$('[data-abrir]').forEach((b) => b.addEventListener('click', async () => {
      state.company = state.companies.find((c) => String(c.id) === b.dataset.abrir);
      state.cache = {};
      localStorage.setItem(`ultimoRfc:${state.user?.id}`, state.company.rfc);
      $('#companySel').value = state.company.id;
      $('#rfcTag').textContent = state.company.rfc;
      await go('dashboard');
    }));
    $$('[data-archivar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/clientes/${b.dataset.archivar}/archivar`, { method: 'POST', body: {} }); toast('RFC archivado'); await recargarCartera(); VIEWS.clientes.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-bitacora]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const filas = await api(cpath(`/boveda/${b.dataset.bitacora}/bitacora`));
        modal({ title: 'Bitácora del acceso', wide: true, footer: '<button class="btn" data-close>Cerrar</button>', body: table({
          columns: [
            { header: 'Fecha', render: (x) => dtMX(x.fecha) }, { header: 'Usuario', render: (x) => esc(x.usuario) },
            { header: 'Acción', render: (x) => `<span class="badge ${/denegado/.test(x.accion) ? 'danger' : 'ok'}">${esc(x.accion)}</span>` },
            { header: 'Detalle', render: (x) => esc(x.detalle) }, { header: 'IP', render: (x) => esc(x.ip || '—') },
          ], rows: filas, empty: 'Sin movimientos',
        }) });
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-reactivar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/clientes/${b.dataset.reactivar}/reactivar`, { method: 'POST', body: {} }); toast('RFC reactivado'); await recargarCartera(); VIEWS.clientes.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-cancelar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/clientes/${b.dataset.cancelar}/eliminar/cancelar`, { method: 'POST', body: {} }); toast('Eliminación cancelada'); await recargarCartera(); VIEWS.clientes.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-eliminar]').forEach((b) => b.addEventListener('click', () => abrirEliminar(b.dataset.eliminar, datos.find((x) => String(x.id) === b.dataset.eliminar))));
    $$('[data-equipo]').forEach((b) => b.addEventListener('click', () => abrirEquipo(b.dataset.equipo, datos.find((x) => String(x.id) === b.dataset.equipo))));
  },
};

async function recargarCartera() {
  state.companies = await api('/companies');
  if (state.company && !state.companies.some((c) => c.id === state.company.id)) state.company = state.companies[0] || null;
  renderShell();
}

/** Asistente de alta de RFC: datos, catálogo, ejercicio y migración opcional. */
function abrirAsistenteRfc() {
  const bg = modal({ title: 'Agregar RFC', wide: true, body: '<div id="wzBody"></div>', footer: '<button class="btn" data-close>Cancelar</button>' });
  const est = { paso: 1, datos: {} };
  const paso1 = () => `
    <p class="muted">Paso 1 de 3 · Datos del RFC</p>
    <div class="form-grid">
      <label>RFC <input id="wzRfc" maxlength="13" placeholder="XAXX010101000" style="text-transform:uppercase"></label>
      <label>Razón social <input id="wzNombre"></label>
      <label>Régimen <select id="wzRegimen">${REGIMENES.map(([k, v]) => `<option value="${k}">${k} · ${v}</option>`).join('')}</select></label>
      <label>Código postal <input id="wzCp" maxlength="5"></label>
      <label>Llenar desde la Constancia (PDF) <input type="file" id="wzCsf" accept="application/pdf"></label>
    </div>
    <p class="muted" id="wzCsfMsg"></p>
    <div class="actions" style="margin-top:10px"><button class="btn primary" id="wzSig">Siguiente</button></div>`;
  const paso2 = () => `
    <p class="muted">Paso 2 de 3 · Catálogo de cuentas</p>
    <div class="form-grid">
      <label>Catálogo <select id="wzCat"><option value="sat">SAT por omisión (máscara 3-2-4)</option><option value="base">Base del despacho (4-3-3)</option><option value="vacio">Vacío</option></select></label>
    </div>
    <div class="actions" style="margin-top:10px"><button class="btn" id="wzAtras">Atrás</button><button class="btn primary" id="wzSig2">Siguiente</button></div>`;
  const paso3 = () => `
    <p class="muted">Paso 3 de 3 · Ejercicio y periodos</p>
    <div class="form-grid">
      <label>Ejercicio <input id="wzAnio" type="number" value="${new Date().getFullYear()}"></label>
      <label>Periodos abiertos <select id="wzPer"><option value="1">Enero</option><option value="3">Enero a marzo</option><option value="6">Enero a junio</option><option value="12" selected>Todo el año</option></select></label>
    </div>
    <div class="actions" style="margin-top:10px"><button class="btn" id="wzAtras2">Atrás</button><button class="btn primary" id="wzCrear">Crear RFC</button></div>`;
  const paso4 = (r) => `
    <p><span class="badge ok">RFC creado</span> ${esc(r.rfc)} · ${num(r.cuentas?.creadas || 0)} cuentas</p>
    <p class="muted">Paso opcional: si viene de CONTPAQi puede importar catálogo, saldos iniciales y pólizas con el archivo de ese sistema.</p>
    <div class="actions"><button class="btn" id="wzImportar">Importar desde CONTPAQi</button><button class="btn primary" id="wzFin">Terminar</button></div>`;
  const pintar = () => {
    $('#wzBody', bg).innerHTML = est.paso === 1 ? paso1() : est.paso === 2 ? paso2() : est.paso === 3 ? paso3() : paso4(est.res);
    if (est.paso === 1) {
      $('#wzSig', bg).addEventListener('click', () => {
        const rfc = $('#wzRfc', bg).value.toUpperCase().trim();
        if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) { toast('El RFC no tiene un formato válido', 'error'); return; }
        if (!$('#wzNombre', bg).value.trim()) { toast('Escriba la razón social', 'error'); return; }
        est.datos = { ...est.datos, rfc, legalName: $('#wzNombre', bg).value.trim(), taxRegime: $('#wzRegimen', bg).value, zipCode: $('#wzCp', bg).value };
        est.paso = 2; pintar();
      });
      $('#wzCsf', bg).addEventListener('change', async (e) => {
        const archivo = e.target.files[0];
        if (!archivo) return;
        const msg = $('#wzCsfMsg', bg);
        msg.textContent = 'Leyendo la constancia…';
        try {
          const r = await uploadFiles('/clientes/csf', [archivo]);
          if (r.rfc) $('#wzRfc', bg).value = r.rfc;
          if (r.nombre) $('#wzNombre', bg).value = r.nombre;
          if (r.regimen) $('#wzRegimen', bg).value = r.regimen;
          if (r.cp) $('#wzCp', bg).value = r.cp;
          msg.textContent = r.avisos.length ? `Leído. ${r.avisos.join(' · ')}` : 'Datos leídos de la constancia. Revise y continúe.';
        } catch (err) { msg.textContent = err.message; }
      });
    }
    if (est.paso === 2) {
      $('#wzAtras', bg).addEventListener('click', () => { est.paso = 1; pintar(); });
      $('#wzSig2', bg).addEventListener('click', () => { est.datos = { ...est.datos, catalogo: $('#wzCat', bg).value }; est.paso = 3; pintar(); });
    }
    if (est.paso === 3) {
      $('#wzAtras2', bg).addEventListener('click', () => { est.paso = 2; pintar(); });
      $('#wzCrear', bg).addEventListener('click', async () => {
        try {
          const r = await api('/clientes', { method: 'POST', body: { ...est.datos, fiscalYear: Number($('#wzAnio', bg).value), periodosHasta: Number($('#wzPer', bg).value) } });
          est.res = r; est.paso = 4; pintar();
        } catch (e) { toast(e.message, 'error'); }
      });
    }
    if (est.paso === 4) {
      $('#wzFin', bg).addEventListener('click', async () => { bg.remove(); await recargarCartera(); VIEWS.clientes.render(); });
      $('#wzImportar', bg).addEventListener('click', () => { bg.remove(); go('herramientas'); });
    }
  };
  pintar();
}

function abrirEliminar(id, cli) {
  const bg = modal({ title: `Eliminar definitivamente ${cli.rfc}`, body: `
    <p class="muted">Se generará y guardará un respaldo (JSON + XML de CFDI) y el RFC quedará en «eliminación pendiente» por 30 días; puede cancelarla. Al cumplirse el plazo se borran sus datos y archivos.</p>
    <label>Escriba el RFC para confirmar <input id="elRfc"></label>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn danger" id="elOk">Eliminar</button>' });
  $('#elOk', bg).addEventListener('click', async () => {
    try {
      const r = await api(`/clientes/${id}/eliminar`, { method: 'POST', body: { confirmacion: $('#elRfc', bg).value } });
      toast(`Respaldo ${num(r.respaldo_bytes)} bytes · se purga el ${dateMX(r.purga)}`);
      bg.remove(); await recargarCartera(); VIEWS.clientes.render();
    } catch (e) { toast(e.message, 'error'); }
  });
}

function abrirEquipo(id, cli) {
  const bg = modal({ title: `Equipo de ${cli.rfc}`, wide: true, body: '<div id="eqBody">Cargando…</div>', footer: '<button class="btn" data-close>Cerrar</button>' });
  const pintar = async () => {
    const eq = await api(`/clientes/${id}/equipo`);
    $('#eqBody', bg).innerHTML = `
      ${table({ columns: [
        { header: 'Usuario', render: (r) => esc(r.name || r.email) }, { header: 'Correo', render: (r) => esc(r.email) },
        { header: 'Rol', render: (r) => `<span class="badge">${esc(r.role)}</span>` },
        { header: '', render: (r) => `<button class="btn sm" data-quitar="${r.user_id}">Quitar</button>` },
      ], rows: eq, empty: 'Sin colaboradores' })}
      <div class="form-grid" style="margin-top:10px">
        <label>Correo del colaborador <input id="eqEmail"></label>
        <label>Rol <select id="eqRol"><option value="auxiliar">Auxiliar</option><option value="revisor">Revisor</option><option value="contador">Contador</option><option value="consulta">Consulta (cliente)</option></select></label>
        <button class="btn primary" id="eqOk">Invitar</button>
      </div>
      <div class="form-grid" style="margin-top:10px">
        <label>Transferir el RFC a otro despacho (correo del nuevo administrador) <input id="eqTransf"></label>
        <button class="btn" id="eqTransfOk">Invitar como administrador</button>
        <button class="btn" id="eqSalir">Salir de este RFC</button>
      </div>
      <div id="eqRes" class="muted"></div>`;
    $$('[data-quitar]', bg).forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/clientes/${id}/equipo/quitar`, { method: 'POST', body: { userId: Number(b.dataset.quitar) } }); pintar(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $('#eqOk', bg).addEventListener('click', async () => {
      try {
        const r = await api(`/clientes/${id}/equipo`, { method: 'POST', body: { email: $('#eqEmail', bg).value, role: $('#eqRol', bg).value } });
        $('#eqRes', bg).textContent = r.modo === 'invitacion' ? `Invitación creada: ${location.origin}/?invitacion=${r.token}` : 'Acceso otorgado';
        pintar();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#eqTransfOk', bg).addEventListener('click', async () => {
      try {
        const r = await api(`/clientes/${id}/transferir`, { method: 'POST', body: { email: $('#eqTransf', bg).value } });
        $('#eqRes', bg).textContent = r.modo === 'invitacion' ? `Invitación de administrador: ${location.origin}/?invitacion=${r.token}` : 'Invitado como administrador';
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#eqSalir', bg).addEventListener('click', async () => {
      try { await api(`/clientes/${id}/salir`, { method: 'POST', body: {} }); bg.remove(); await recargarCartera(); VIEWS.clientes.render(); }
      catch (e) { toast(e.message, 'error'); }
    });
  };
  pintar();
}

VIEWS.indices = {
  async render() {
    setHead('Índices oficiales', 'UMA e INPC por fecha, con fuente: los carga el superadministrador');
    const lista = await api(cpath('/indices'));
    const sup = !!state.user?.is_superadmin;
    setContent(`
      <div class="panel-block"><div class="head"><h3>Valores cargados</h3></div>
        <div class="body">${lista.length ? table({
          columns: [
            { header: 'Índice', render: (r) => esc(r.clave) },
            { header: 'Fecha', render: (r) => (String(r.fecha).length === 7 ? esc(r.fecha) : dateMX(r.fecha)) },
            { header: 'Valor', num: true, render: (r) => String(r.valor) },
            { header: 'Fuente', render: (r) => esc(r.fuente || '—') },
          ], rows: lista, empty: 'Sin índices',
        }) : '<p class="muted">Sin valores cargados. Sin UMA no se puede calcular PLD; sin INPC se aplica factor 1 en pérdidas y CUCA.</p>'}
        ${sup ? `<div class="form-grid" style="margin-top:10px">
          <label>Índice <select id="ixClave"><option value="UMA">UMA (diaria)</option><option value="INPC">INPC (mensual)</option></select></label>
          <label>Fecha <input type="date" id="ixFecha"></label>
          <label>Valor <input id="ixValor" inputmode="decimal"></label>
          <label>Fuente <input id="ixFuente" placeholder="DOF, INEGI…"></label>
          <button class="btn primary" id="ixOk">Guardar valor</button>
        </div>` : '<p class="muted">Los valores los carga el superadministrador.</p>'}</div></div>`);
    if (sup) {
      $('#ixOk').addEventListener('click', async () => {
        try {
          await api(cpath('/indices'), { method: 'POST', body: { clave: $('#ixClave').value, fecha: $('#ixFecha').value, valor: Number($('#ixValor').value), fuente: $('#ixFuente').value } });
          toast('Valor guardado'); VIEWS.indices.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }
  },
};

VIEWS.expediente = {
  periodo: null,
  async render() {
    setHead('Expediente mensual', 'CSF y opiniones de cumplimiento: SAT, IMSS e Infonavit');
    const hoy = new Date().toISOString().slice(0, 10);
    const mesCerrado = new Date(new Date().getFullYear(), new Date().getMonth(), 0).toISOString().slice(0, 7);
    if (!this.periodo) this.periodo = mesCerrado;
    const [exp, enlaces, fon] = await Promise.all([
      api(cpath(`/expediente/${this.periodo}`)), api(cpath('/enlaces')), api(cpath('/fonacot')),
    ]);
    const porTipo = new Map(exp.documentos.map((d) => [d.tipo, d]));
    const tipos = ['csf', 'opinion_sat', 'opinion_imss', 'opinion_infonavit'];
    setContent(`
      <div class="panel-block"><div class="head"><h3>Expediente de ${esc(this.periodo)}</h3>
        <button class="btn sm" id="expAnual">Ver el año</button>
        <div class="row"><input type="month" id="expMes" value="${esc(this.periodo)}"><span class="badge ${exp.completo ? 'ok' : 'warn'}">${exp.completo ? 'completo' : 'incompleto'}</span></div></div>
        <div class="body">
          ${table({
            columns: [
              { header: 'Documento', render: (r) => esc(r.nombre) },
              { header: 'Fecha', render: (r) => (r.fecha ? dateMX(r.fecha) : '—') },
              { header: 'Folio', render: (r) => esc(r.folio || '—') },
              { header: 'Resultado', render: (r) => `<span class="badge ${r.resultado === 'negativa' ? 'danger' : r.resultado === 'positiva' ? 'ok' : 'warn'}">${esc(r.resultado)}</span>` },
              { header: 'Régimen / domicilio', render: (r) => esc([r.regimen, r.domicilio].filter(Boolean).join(' · ') || '—') },
              { header: 'PDF', render: (r) => (r.file_id ? `<a class="btn sm" href="${esc(cpath(`/expediente-doc/${r.id}/archivo`))}" target="_blank" rel="noopener">Descargar</a>` : '<span class="muted">falta</span>') },
            ],
            rows: tipos.filter((t) => porTipo.has(t)).map((t) => porTipo.get(t)),
            empty: 'Sin documentos en este mes',
          })}
          ${exp.alertas.length ? `<ul class="bullets">${exp.alertas.map((a) => `<li><span class="badge warn">${esc(a.tipo)}</span> ${esc(a.detalle)}</li>`).join('')}</ul>` : '<p class="muted">Sin alertas en el mes.</p>'}
          <div class="form-grid" style="margin-top:10px">
            <label>Documento <select id="xdTipo">${[['csf','Constancia de Situación Fiscal'],['opinion_sat','Opinión SAT'],['opinion_imss','Opinión IMSS'],['opinion_infonavit','Opinión Infonavit']].map(([k,v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
            <label>Fecha <input type="date" id="xdFecha"></label>
            <label>Resultado <select id="xdRes"><option>positiva</option><option>negativa</option><option>sin_opinion</option><option>no_aplica</option></select></label>
            <label>Folio <input id="xdFolio"></label>
            <label>Régimen (CSF) <input id="xdRegimen"></label>
            <label>Domicilio (CSF) <input id="xdDom"></label>
            <label>PDF <input type="file" id="xdPdf" accept="application/pdf"></label>
            <button class="btn primary" id="xdOk">Registrar documento</button>
          </div>
        </div></div>
      <div class="panel-block"><div class="head"><h3>Enlaces de interés (editables)</h3></div>
        <div class="body">${table({
          columns: [
            { header: 'Clave', render: (r) => `<span class="mono">${esc(r.clave)}</span>` },
            { header: 'Título', render: (r) => esc(r.titulo) },
            { header: 'URL', render: (r) => `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url.slice(0, 48))}</a>` },
            { header: '', render: (r) => `<button class="btn sm" data-ed="${esc(r.clave)}">Editar</button>` },
          ], rows: enlaces, empty: 'Sin enlaces',
        })}</div></div>
      <div class="panel-block"><div class="head"><h3>Fonacot</h3></div>
        <div class="body">
          <p class="muted">${fon.totales.activos} créditos activos · descuento mensual ${money(fon.totales.descuento_mensual)} · saldo ${money(fon.totales.saldo)}</p>
          ${fon.creditos.length ? table({
            columns: [
              { header: 'Trabajador', render: (r) => esc(r.trabajador) },
              { header: 'Crédito', render: (r) => esc(r.numero_credito || '—') },
              { header: 'Descuento mensual', num: true, render: (r) => money(r.descuento_mensual) },
              { header: 'Saldo', num: true, render: (r) => money(r.saldo) },
              { header: 'Estatus', render: (r) => `<span class="badge ${r.estatus === 'activo' ? 'ok' : ''}">${esc(r.estatus)}</span>` },
              { header: '', render: (r) => (r.estatus === 'activo'
                ? `<button class="btn sm" data-fonliq="${r.id}">Liquidar</button> <button class="btn sm" data-fonsusp="${r.id}">Suspender</button>`
                : `<button class="btn sm" data-fonact="${r.id}">Reactivar</button>`) },
            ], rows: fon.creditos, empty: 'Sin créditos',
          }) : '<p class="muted">Sin créditos registrados.</p>'}
          ${fon.avisos.length ? `<ul class="bullets">${fon.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
          <div class="form-grid" style="margin-top:8px">
            <label>Trabajador <input id="foTrab"></label>
            <label>No. crédito <input id="foNum"></label>
            <label>Descuento mensual (pesos) <input id="foDesc" inputmode="decimal"></label>
            <label>Saldo (pesos) <input id="foSaldo" inputmode="decimal"></label>
            <button class="btn" id="foOk">Registrar crédito</button>
          </div>
        </div></div>`);
    $('#expMes').addEventListener('change', (e) => { this.periodo = e.target.value || mesCerrado; this.render(); });
    $('#expAnual').addEventListener('click', async () => {
      try {
        const r = await api(cpath(`/expediente-anual/${String(this.periodo).slice(0, 4)}`));
        modal({ title: `Expediente ${r.anio}: ${r.completos} de 12 meses completos`, wide: true, footer: '<button class="btn" data-close>Cerrar</button>', body: table({
          columns: [
            { header: 'Mes', render: (x) => esc(x.periodo) },
            { header: 'Documentos', num: true, render: (x) => String(x.documentos) },
            { header: 'Estado', render: (x) => `<span class="badge ${x.completo ? 'ok' : 'warn'}">${x.completo ? 'completo' : 'incompleto'}</span>` },
            { header: 'Faltantes', render: (x) => esc(x.faltantes.join(', ') || '—') },
            { header: 'Alertas', num: true, render: (x) => String(x.alertas) },
          ], rows: r.meses, empty: 'Sin meses',
        }) });
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#xdOk').addEventListener('click', async () => {
      const body = { periodo: this.periodo, tipo: $('#xdTipo').value, fecha: $('#xdFecha').value, resultado: $('#xdRes').value,
        folio: $('#xdFolio').value, regimen: $('#xdRegimen').value, domicilio: $('#xdDom').value };
      try {
        const input = $('#xdPdf');
        if (input.files && input.files[0]) await uploadFiles(cpath('/expediente'), [input.files[0]], body);
        else await api(cpath('/expediente'), { method: 'POST', body });
        toast('Documento registrado'); this.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $$('[data-ed]').forEach((b) => b.addEventListener('click', () => {
      const row = enlaces.find((x) => x.clave === b.dataset.ed);
      const bg = modal({ title: `Editar enlace: ${row.clave}`, body: `<label>Título <input id="enT" value="${esc(row.titulo)}"></label>
        <label>URL <input id="enU" value="${esc(row.url)}"></label><label>Notas <input id="enN" value="${esc(row.notas || '')}"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="enOk">Guardar</button>' });
      $('#enOk', bg).addEventListener('click', async () => {
        try { await api(cpath('/enlaces'), { method: 'POST', body: { clave: row.clave, titulo: $('#enT', bg).value, url: $('#enU', bg).value, notas: $('#enN', bg).value } }); bg.remove(); toast('Enlace guardado'); VIEWS.expediente.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
    }));
    const cambiarFon = async (id, estatus) => {
      try { await api(cpath(`/fonacot/${id}/estatus`), { method: 'POST', body: { estatus } }); toast(`Crédito ${estatus}`); VIEWS.expediente.render(); }
      catch (e) { toast(e.message, 'error'); }
    };
    $$('[data-fonliq]').forEach((b) => b.addEventListener('click', () => cambiarFon(b.dataset.fonliq, 'liquidado')));
    $$('[data-fonsusp]').forEach((b) => b.addEventListener('click', () => cambiarFon(b.dataset.fonsusp, 'suspendido')));
    $$('[data-fonact]').forEach((b) => b.addEventListener('click', () => cambiarFon(b.dataset.fonact, 'activo')));
    $('#foOk').addEventListener('click', async () => {
      try {
        await api(cpath('/fonacot'), { method: 'POST', body: { trabajador: $('#foTrab').value, numero: $('#foNum').value,
          descuento: aCentavos($('#foDesc').value), saldo: aCentavos($('#foSaldo').value) } });
        toast('Crédito registrado'); this.render();
      } catch (e) { toast(e.message, 'error'); }
    });
  },
};

VIEWS.cumplimiento = {
  async render() {
    setHead('Cumplimiento', 'Bóveda de accesos y listas 69 / 69-B (EFOS, EDOS)');
    const [items, efos, sellos, buzon] = await Promise.all([api(cpath('/boveda')), api(cpath('/efos')), api(cpath('/sellos')), api(cpath('/buzon'))]);
    const sup = !!state.user?.is_superadmin;
    setContent(`
      <div class="panel-block"><div class="head"><h3>Vigencia de sellos (CSD y e.firma)</h3></div>
        <div class="body">
          ${sellos.length ? table({
            columns: [
              { header: 'Tipo', render: (r) => esc(r.tipo) },
              { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc)}</span>` },
              { header: 'Nombre', render: (r) => esc(r.nombre || '') },
              { header: 'Serie', render: (r) => `<span class="mono">${esc(r.serie || '')}</span>` },
              { header: 'Inicio', render: (r) => dateMX(r.inicio) },
              { header: 'Vence', render: (r) => dateMX(r.fin) },
              { header: 'Días', num: true, render: (r) => String(r.dias) },
              { header: 'Estado', render: (r) => `<span class="badge ${r.estado === 'vigente' ? 'ok' : r.estado === 'vencido' ? 'danger' : 'warn'}">${esc(r.estado)}</span>` },
            ], rows: sellos, empty: 'Sin certificados',
          }) : '<p class="muted">Sin certificados cargados.</p>'}
          <div class="form-grid" style="margin-top:8px">
            <label>Archivo .cer <input type="file" id="sCer" accept=".cer"></label>
            <label>Tipo <select id="sTipo"><option>CSD</option><option>FIEL</option></select></label>
            <button class="btn" id="sSubir">Registrar certificado</button>
          </div>
          <p class="muted">Sólo se pide el certificado público (.cer); nunca la llave privada.</p>
        </div></div>
      <div class="panel-block"><div class="head"><h3>Buzón SAT / IMSS</h3></div>
        <div class="body">
          ${buzon.length ? table({
            columns: [
              { header: 'Buzón', render: (r) => esc(r.buzon) },
              { header: 'Notificación', render: (r) => dateMX(r.fecha) },
              { header: 'Autoridad', render: (r) => esc(r.autoridad || '') },
              { header: 'Tipo', render: (r) => esc(r.tipo || '') },
              { header: 'Folio', render: (r) => esc(r.folio || '') },
              { header: 'Plazo', num: true, render: (r) => String(r.plazo_dias) },
              { header: 'Vence', render: (r) => dateMX(r.vencimiento) },
              { header: 'Días', num: true, render: (r) => String(r.dias_restantes) },
              { header: 'Situación', render: (r) => `<span class="badge ${r.situacion === 'atendida' ? 'ok' : r.situacion === 'vencida' ? 'danger' : 'warn'}">${esc(r.situacion)}</span>` },
              { header: '', render: (r) => (r.estado === 'atendida'
                ? `${r.evidencia_file_id ? `<a class="btn sm" href="${esc(cpath(`/buzon/${r.id}/evidencia`))}" target="_blank" rel="noopener">Evidencia</a> <button class="btn sm" data-reevid="${r.id}">Reemplazar</button>` : `<button class="btn sm" data-reevid="${r.id}">Adjuntar evidencia</button>`}
                   <span class="muted">${r.atendida_at ? dateMX(r.atendida_at) : ''}</span>`
                : `<button class="btn sm" data-atender="${r.id}">Atender</button>`) },
            ], rows: buzon, empty: 'Sin notificaciones',
          }) : '<p class="muted">Sin notificaciones registradas.</p>'}
          <div class="form-grid" style="margin-top:8px">
            <label>Buzón <select id="zb"><option>SAT</option><option>IMSS</option></select></label>
            <label>Fecha <input type="date" id="zf"></label>
            <label>Autoridad <input id="za"></label>
            <label>Tipo <input id="zt"></label>
            <label>Plazo (días hábiles) <input id="zp" type="number" value="10"></label>
            <button class="btn" id="zOk">Registrar</button>
          </div>
        </div></div>
      <div class="panel-block"><div class="head"><h3>Bóveda de accesos</h3><button class="btn sm" id="bvNuevo">Nuevo acceso</button></div>
        <div class="body">${items.length ? table({
          columns: [
            { header: 'Tipo', render: (r) => esc(r.kind) },
            { header: 'Título', render: (r) => esc(r.title) },
            { header: 'Usuario', render: (r) => esc(r.username || '—') },
            { header: 'URL', render: (r) => (r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">abrir</a>` : '—') },
            { header: 'Contraseña', render: (r) => (r.revocado ? '<span class="badge danger">revocado</span>' : r.has_secret ? '<span class="badge ok">guardada</span>' : '<span class="muted">—</span>') },
            { header: '', render: (r) => `${r.has_secret && !r.revocado ? `<button class="btn sm" data-ver="${r.id}">Ver</button>` : ''}
                <button class="btn sm" data-editar="${r.id}">Editar</button>
                <button class="btn sm" data-duplicar="${r.id}">Duplicar</button>
                ${state.user?.is_superadmin ? (r.revocado ? `<button class="btn sm" data-reactivar="${r.id}">Reactivar</button>` : `<button class="btn sm danger" data-revocar="${r.id}">Revocar</button>`) : ''}
                <button class="btn sm" data-bitacora="${r.id}">Bitácora</button>` },
          ],
          rows: items, empty: 'Sin accesos guardados',
        }) : '<p class="muted">Sin accesos guardados.</p>'}
        <div id="bvSecreto" class="muted" style="margin-top:8px"></div></div></div>
      <div class="panel-block"><div class="head"><h3>Cruce con listas 69 / 69-B</h3></div>
        <div class="body">
          <p class="muted">${efos.rfcListados} RFC en lista · ${efos.afectados.length} CFDI afectados · total ${money(efos.total || 0)}</p>
          ${efos.afectados.length ? table({
            columns: [
              { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc)}</span>` },
              { header: 'Tercero', render: (r) => esc(r.nombre || '') },
              { header: 'Situación', render: (r) => `<span class="badge warn">${esc(r.situacion)}</span>` },
              { header: 'Lista', render: (r) => esc(`${r.lista} · ${r.publicado}`) },
              { header: 'Sentido', render: (r) => esc(r.sentido) },
              { header: 'UUID', render: (r) => esc(String(r.uuid).slice(0, 8)) },
              { header: 'Total', num: true, render: (r) => money(r.total) },
            ], rows: efos.afectados, empty: 'Sin coincidencias',
          }) : '<p class="muted">Sin coincidencias con las listas cargadas.</p>'}
        </div></div>
      ${sup ? `<div class="panel-block"><div class="head"><h3>Cargar lista (superadministrador)</h3></div>
        <div class="body"><div class="form-grid">
          <label>Lista <select id="efLista"><option value="69B">69-B</option><option value="69">69</option></select></label>
          <label>Publicado <input type="date" id="efFecha"></label>
        </div>
        <textarea id="efTexto" rows="5" placeholder="Pegue el CSV de la lista publicado por el SAT"></textarea>
        <button class="btn primary" id="efCargar">Cargar</button></div></div>` : ''}`);

    const [inhab, miembros] = await Promise.all([api(cpath('/dias-inhabiles')), api(cpath('/miembros'))]);
    $('#content').insertAdjacentHTML('beforeend', `
      <div class="panel-block"><div class="head"><h3>Días inhábiles</h3></div>
        <div class="body">
          <p class="muted">Se descuentan del plazo de las notificaciones del buzón. Los carga el superadministrador.</p>
          ${inhab.length ? table({ columns: [
            { header: 'Fecha', render: (r) => dateMX(r.fecha) }, { header: 'Descripción', render: (r) => esc(r.descripcion || '—') },
          ], rows: inhab, empty: 'Sin días' }) : '<p class="muted">Sin días inhábiles cargados.</p>'}
          ${state.user?.is_superadmin ? `<div class="form-grid" style="margin-top:8px">
            <label>Fecha <input type="date" id="diFecha"></label><label>Descripción <input id="diDesc"></label>
            <button class="btn" id="diOk">Agregar día inhábil</button></div>` : ''}
        </div></div>
      <div class="panel-block"><div class="head"><h3>Revocar accesos de un usuario</h3></div>
        <div class="body"><p class="muted">El superadministrador revoca los accesos que ese usuario guardó en la bóveda de este RFC.</p>
          ${state.user?.is_superadmin ? `<div class="form-grid">
            <label>Usuario <select id="rvUser">${miembros.map((m) => `<option value="${m.user_id}">${esc(m.name || m.email)}</option>`).join('')}</select></label>
            <button class="btn danger" id="rvOk">Revocar accesos</button></div>` : '<p class="muted">Sólo el superadministrador.</p>'}
        </div></div>`);
    if (state.user?.is_superadmin) {
      const di = $('#diFecha');
      if (di) di.addEventListener('change', () => {});
      const btnDi = $('#diOk');
      if (btnDi) btnDi.addEventListener('click', async () => {
        try { await api(cpath('/dias-inhabiles'), { method: 'POST', body: { fecha: $('#diFecha').value, descripcion: $('#diDesc').value } }); toast('Día inhábil agregado'); VIEWS.cumplimiento.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
      const btnRv = $('#rvOk');
      if (btnRv) btnRv.addEventListener('click', async () => {
        try { const r = await api(cpath('/boveda/revocar'), { method: 'POST', body: { userId: Number($('#rvUser').value) } }); toast(`Accesos revocados: ${r.revocados}`); VIEWS.cumplimiento.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
    }

    $$('[data-atender]').forEach((b) => b.addEventListener('click', () => {
      const bg = modal({ title: 'Atender notificación', body: `
        <label>Nota de atención <input id="atNota"></label>
        <label>Acuse o folio <input id="atAcuse"></label>
        <label>Evidencia (PDF, opcional) <input type="file" id="atPdf" accept="application/pdf"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="atOk">Marcar atendida</button>' });
      $('#atOk', bg).addEventListener('click', async () => {
        try {
          const pdf = $('#atPdf', bg).files[0];
          const cuerpo = { nota: $('#atNota', bg).value, acuse: $('#atAcuse', bg).value };
          if (pdf) await uploadFiles(cpath(`/buzon/${b.dataset.atender}/atender`), [pdf], cuerpo);
          else await api(cpath(`/buzon/${b.dataset.atender}/atender`), { method: 'POST', body: cuerpo });
          bg.remove(); toast('Notificación atendida'); VIEWS.cumplimiento.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }));
    $$('[data-bitacora]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const filas = await api(cpath(`/boveda/${b.dataset.bitacora}/bitacora`));
        modal({ title: 'Bitácora del acceso', wide: true, footer: '<button class="btn" data-close>Cerrar</button>', body: table({
          columns: [
            { header: 'Fecha', render: (x) => dtMX(x.fecha) }, { header: 'Usuario', render: (x) => esc(x.usuario) },
            { header: 'Acción', render: (x) => `<span class="badge ${/denegado/.test(x.accion) ? 'danger' : 'ok'}">${esc(x.accion)}</span>` },
            { header: 'Detalle', render: (x) => esc(x.detalle) }, { header: 'IP', render: (x) => esc(x.ip || '—') },
          ], rows: filas, empty: 'Sin movimientos',
        }) });
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-reactivar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(cpath(`/boveda/${b.dataset.reactivar}/reactivar`), { method: 'POST', body: {} }); toast('Acceso reactivado'); VIEWS.cumplimiento.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-reevid]').forEach((b) => b.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'application/pdf';
      input.addEventListener('change', async () => {
        try { await uploadFiles(cpath(`/buzon/${b.dataset.reevid}/evidencia`), [input.files[0]]); toast('Evidencia actualizada'); VIEWS.cumplimiento.render(); }
        catch (e) { toast(e.message, 'error'); }
      });
      input.click();
    }));
    $$('[data-revocar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(cpath(`/boveda/${b.dataset.revocar}/revocar`), { method: 'POST', body: {} }); toast('Acceso revocado'); VIEWS.cumplimiento.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-duplicar]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(cpath(`/boveda/${b.dataset.duplicar}/duplicar`), { method: 'POST', body: {} }); toast('Acceso duplicado'); VIEWS.cumplimiento.render(); }
      catch (e) { toast(e.message, 'error'); }
    }));
    $$('[data-editar]').forEach((b) => b.addEventListener('click', () => {
      const row = items.find((x) => String(x.id) === b.dataset.editar);
      const bg = modal({ title: 'Editar acceso', body: `
        <label>Tipo <select id="edKind">${['imss', 'infonavit', 'isn', 'fonacot', 'ciec', 'otro'].map((k) => `<option value="${k}" ${row.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label>Título <input id="edTitulo" value="${esc(row.title)}"></label>
        <label>Usuario <input id="edUsuario" value="${esc(row.username || '')}"></label>
        <label>Contraseña (vacío = no cambiar) <input id="edSecreto" type="password"></label>
        <label>URL <input id="edUrl" value="${esc(row.url || '')}"></label>
        <label>Notas <input id="edNotas" value="${esc(row.notes || '')}"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="edOk">Guardar</button>' });
      $('#edOk', bg).addEventListener('click', async () => {
        try {
          await api(cpath('/boveda'), { method: 'POST', body: { id: row.id, kind: $('#edKind', bg).value, title: $('#edTitulo', bg).value,
            username: $('#edUsuario', bg).value, secret: $('#edSecreto', bg).value || undefined, url: $('#edUrl', bg).value, notes: $('#edNotas', bg).value } });
          bg.remove(); toast('Acceso actualizado'); VIEWS.cumplimiento.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }));
    $('#bvNuevo').addEventListener('click', () => {
      const bg = modal({ title: 'Nuevo acceso', body: `<div class="form-grid"><label>Tipo <select id="bvKind">${['imss','infonavit','isn','fonacot','ciec','otro'].map((k) => `<option>${k}</option>`).join('')}</select></label>
        <label>Título <input id="bvTitle"></label><label>Usuario <input id="bvUser"></label><label>Contraseña <input id="bvPass" type="password"></label></div>
        <label>URL <input id="bvUrl"></label><label>Notas <input id="bvNotes"></label>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="bvOk">Guardar</button>' });
      $('#bvOk', bg).addEventListener('click', async () => {
        try {
          await api(cpath('/boveda'), { method: 'POST', body: { kind: $('#bvKind', bg).value, title: $('#bvTitle', bg).value, username: $('#bvUser', bg).value, secret: $('#bvPass', bg).value, url: $('#bvUrl', bg).value, notes: $('#bvNotes', bg).value } });
          bg.remove(); toast('Acceso guardado'); VIEWS.cumplimiento.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    });
    $$('[data-ver]').forEach((b) => b.addEventListener('click', async () => {
      const pass = window.prompt('Confirme su contraseña para ver la contraseña guardada:');
      if (!pass) return;
      try {
        const r = await api(cpath(`/boveda/${b.dataset.ver}/revelar`), { method: 'POST', body: { password: pass } });
        $('#bvSecreto').textContent = `Contraseña: ${r.secreto} (se oculta en ${r.visible_hasta_seg} s)`;
        setTimeout(() => { const el = $('#bvSecreto'); if (el) el.textContent = 'Contraseña oculta'; }, r.visible_hasta_seg * 1000);
      } catch (e) { toast(e.message, 'error'); }
    }));
    $('#sSubir').addEventListener('click', async () => {
      const input = $('#sCer');
      if (!input.files || !input.files[0]) { toast('Elija el archivo .cer', 'error'); return; }
      try {
        const r = await uploadFiles(cpath('/sellos'), [input.files[0]], { tipo: $('#sTipo').value });
        toast(`Certificado de ${r.rfc} vence el ${dateMX(r.fin)}`); VIEWS.cumplimiento.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#zOk').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/buzon'), { method: 'POST', body: { buzon: $('#zb').value, fecha: $('#zf').value, autoridad: $('#za').value, tipo: $('#zt').value, plazoDias: Number($('#zp').value) } });
        toast(`Vence el ${dateMX(r.vencimiento)}`); VIEWS.cumplimiento.render();
      } catch (e) { toast(e.message, 'error'); }
    });
    if (sup) {
      $('#efCargar').addEventListener('click', async () => {
        try {
          const r = await api(cpath('/efos'), { method: 'POST', body: { texto: $('#efTexto').value, lista: $('#efLista').value, publicado: $('#efFecha').value } });
          toast(`Lista ${r.lista}: ${r.cargados} RFC`); VIEWS.cumplimiento.render();
        } catch (e) { toast(e.message, 'error'); }
      });
    }
  },
};

/* --------------------------------- Admin -------------------------------- */

VIEWS.admin = {
  async render() {
    setHead('Administración y configuración', 'Usuarios, permisos, auditoría, respaldos y claves de IA');
    setActions('<button class="btn primary" id="adBackup">Respaldar empresa</button><button class="btn" id="adRestore">Restaurar respaldo</button>');
    setAside(`<h3>Seguridad</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Contraseñas con scrypt. Sesiones con token opaco (sólo se guarda su hash). Todas las escrituras quedan en la bitácora. Las claves de API de IA se cifran con AES-256-GCM y nunca se envían al navegador.</p>`);
    const [users, audit] = await Promise.all([api(cpath('/users')), api(cpath('/audit')).catch(() => [])]);
    setContent(`
      <div class="split">
        <div class="panel-block"><h4>Usuarios y roles</h4><div class="body" style="padding:0">
          ${table({ columns: [{ header: 'Nombre', key: 'name' }, { header: 'Correo', key: 'email' }, { header: 'Rol', render: (u) => badge(u.role, 'info') }], rows: users, empty: 'Sin usuarios' })}
        </div></div>
        <div class="panel-block"><h4>Claves de IA</h4><div class="body">
          <p class="muted">Se guardan cifradas. Sin clave configurada, el asistente responde con el motor determinista sobre la base de datos.</p>
          <div class="form-grid">
            <div><label>Proveedor</label><input id="aiProv" placeholder="openai / compatible"></div>
            <div><label>Modelo</label><input id="aiModel" placeholder="modelo"></div>
            <div class="full"><label>URL base (opcional)</label><input id="aiBase"></div>
            <div class="full"><label>Clave API</label><input id="aiKey" type="password"></div>
          </div>
          <button class="btn primary" id="aiSave" style="margin-top:10px">Guardar clave</button>
        </div></div>
      </div>
      <div class="panel-block"><h4>Bitácora de actividad (últimos 300 eventos)</h4><div class="body" style="padding:0">
        ${table({
          columns: [
            { header: 'Fecha', render: (a) => dtMX(a.created_at) },
            { header: 'Usuario', render: (a) => esc(a.user_id || '—') },
            { header: 'Entidad', key: 'entity' },
            { header: 'ID', render: (a) => esc(a.entity_id || ''), mono: true },
            { header: 'Acción', key: 'action' },
            { header: 'IP', render: (a) => esc(a.ip || ''), mono: true },
          ],
          rows: audit,
          empty: 'Sin eventos',
        })}
      </div></div>`);
    $('#aiSave').addEventListener('click', async () => {
      try {
        await api(cpath('/ai/keys'), { method: 'POST', body: { provider: $('#aiProv').value, apiKey: $('#aiKey').value, baseUrl: $('#aiBase').value, model: $('#aiModel').value } });
        toast('Clave guardada cifrada', 'ok');
        $('#aiKey').value = '';
      } catch (e) {
        toast(e.message, 'err');
      }
    });
    $('#adBackup').addEventListener('click', async () => {
      try {
        const r = await api(cpath('/backup'), { method: 'POST' });
        toast(`Respaldo generado (${Math.round(r.size / 1024)} KB, checksum ${r.checksum.slice(0, 12)}…)`, 'ok');
      } catch (e) {
        toast(e.message, 'err');
      }
    });
    $('#adRestore').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.json' });
      if (!files.length) return;
      const ok = await confirmDialog('Restaurar reemplaza los datos de esta empresa con el contenido del respaldo. Escriba RESTAURAR en el siguiente paso para confirmar.', { danger: true, okText: 'Continuar' });
      if (!ok) return;
      const word = prompt('Escriba RESTAURAR para confirmar');
      if (word !== 'RESTAURAR') return toast('Restauración cancelada', 'err');
      const form = new FormData();
      form.append('files', files[0]);
      form.append('confirm', 'RESTAURAR');
      try {
        const r = await api(cpath('/restore'), { method: 'POST', form });
        toast(`Restauración completa: ${r.restored} registros`, 'ok');
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  },
};

VIEWS.captura = {
  async render() {
    await CAP.render();
  },
};

VIEWS.mapeo = {
  async render() {
    setHead('Mapeo de cuentas del motor', 'El sistema usa estas cuentas para provisiones y Contabilizador · confírmelas');
    setActions('<button class="btn primary" id="mapGuardar">Confirmar mapeo</button><button class="btn" id="mapRefrescar">Actualizar</button>');
    setAside('<h3>Por qué</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Las cuentas no se deducen del nombre. Cada clave se asigna aquí y el motor la respeta; si falta una, la provisión lo advierte en lugar de suponer.</p>');
    const [datos, cuentas] = await Promise.all([api(cpath('/account-map')), api(cpath('/accounts'))]);
    const postables = cuentas.filter((a) => a.is_postable && a.is_active);
    setContent(`
      <div class="cards">
        <div class="card ${datos.faltantes.length ? 'alert' : 'good'}"><div class="label">Claves confirmadas</div><div class="value">${datos.detalle.length - datos.faltantes.length}/${datos.detalle.length}</div></div>
        <div class="card ${datos.faltantes.length ? 'bad' : 'good'}"><div class="label">Sin asignar</div><div class="value">${datos.faltantes.length}</div><div class="sub">${esc(datos.faltantes.slice(0, 4).join(', ') || 'ninguna')}</div></div>
      </div>
      <div class="panel-block"><h4>Asignación</h4><div class="body">
        <div class="form-grid">
          ${datos.detalle
            .map(
              (d) => `<div><label>${esc(d.label)}</label>
                <select data-clave="${d.clave}">
                  <option value="">— sin asignar —</option>
                  ${postables.map((a) => `<option value="${a.id}" ${Number(a.id) === Number(d.account_id) ? 'selected' : ''}>${esc(a.code)} ${esc(a.name)}</option>`).join('')}
                </select></div>`,
            )
            .join('')}
        </div>
      </div></div>`);
    $('#mapGuardar').addEventListener('click', async () => {
      const mapa = {};
      $$('#content [data-clave]').forEach((sel) => {
        if (sel.value) mapa[sel.dataset.clave] = Number(sel.value);
      });
      try {
        await api(cpath('/account-map'), { method: 'PATCH', body: mapa });
        toast('Mapeo confirmado', 'ok');
        VIEWS.mapeo.render();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
    $('#mapRefrescar').addEventListener('click', () => VIEWS.mapeo.render());
  },
};

/* ------------------------- Catálogos y consultas ------------------------ */

VIEWS.sat_catalogo = {
  async render() {
    setHead('Código agrupador SAT', 'Catálogo global del Anexo 24 · se carga desde archivo');
    setActions('<button class="btn primary" id="satImportar">Importar Anexo 24</button><button class="btn" id="satRefrescar">Actualizar</button>');
    setAside('<h3>Formato</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Columnas: código, descripción, nivel, código padre. CSV o XLSX. Ver docs/CATALOGO_SAT.md.</p>');
    const filas = await api('/sat-groups');
    const sinVerificar = filas.filter((f) => !f.is_verified).length;
    setContent(`
      <div class="cards">
        <div class="card"><div class="label">Agrupadores</div><div class="value">${filas.length}</div></div>
        <div class="card ${sinVerificar ? 'alert' : 'good'}"><div class="label">Sin confirmar</div><div class="value">${sinVerificar}</div><div class="sub">semilla inicial</div></div>
      </div>
      ${table({
        columns: [
          { header: 'Código', key: 'code', mono: true },
          { header: 'Descripción', key: 'name' },
          { header: 'Nivel', key: 'level', num: true },
          { header: 'Padre', render: (r) => esc(r.parent_code || '—'), mono: true },
          { header: 'Origen', render: (r) => badge(r.source, r.source === 'importado' ? 'ok' : 'mute') },
          { header: 'Confirmado', render: (r) => badge(r.is_verified ? 'Sí' : 'No', r.is_verified ? 'ok' : 'warn') },
        ],
        rows: filas,
        empty: 'Sin agrupadores cargados',
      })}`);
    $('#satRefrescar').addEventListener('click', () => VIEWS.sat_catalogo.render());
    $('#satImportar').addEventListener('click', async () => {
      const files = await pickFile({ accept: '.csv,.xlsx' });
      if (!files.length) return;
      try {
        const r = await uploadFiles('/sat-groups/import', files);
        toast(`${r.imported} agrupadores importados`, 'ok');
        VIEWS.sat_catalogo.render();
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  },
};

VIEWS.terceros = {
  async render() {
    setHead('Terceros', 'Clientes y proveedores de la empresa');
    setActions('<button class="btn" id="terRefresh">Actualizar</button>');
    setAside('');
    const filas = await api(cpath('/third-parties'));
    setContent(table({
      columns: [
        { header: 'RFC', render: (r) => `<span class="mono">${esc(r.rfc)}</span>` },
        { header: 'Nombre', key: 'name' },
        { header: 'Tipo', render: (r) => badge(r.kind, 'info') },
        { header: 'Tipo DIOT', render: (r) => esc(r.diot_type || ''), mono: true },
        { header: 'Extranjero', render: (r) => badge(r.is_foreign ? 'Sí' : 'No', r.is_foreign ? 'warn' : 'mute') },
        {
          header: 'Retención ISR',
          render: (r) => (r.kind === 'proveedor'
            ? `<select data-ret="${r.id}" class="ret-isr" style="max-width:150px">
                 <option value="">Sin definir</option>
                 ${[['sueldos', 'Sueldos y salarios'], ['servicios', 'Servicios profesionales'], ['arrendamiento', 'Arrendamiento'], ['otro', 'Otro']]
                   .map(([v, t]) => `<option value="${v}"${r.isr_retention_type === v ? ' selected' : ''}>${t}</option>`).join('')}
               </select>${r.isr_retention_origin === 'propuesta' ? ' <span class="badge warn" title="Sugerido por la clave del CFDI; confírmelo">propuesta</span>' : ''}`
            : '<span class="muted">—</span>'),
        },
      ],
      rows: filas,
      empty: 'Sin terceros: se crean al importar CFDI',
    }));
    $$('.ret-isr').forEach((sel) => sel.addEventListener('change', async () => {
      try {
        await api(cpath(`/third-parties/${sel.dataset.ret}`), { method: 'PUT', body: { isr_retention_type: sel.value } });
        toast('Tipo de retención guardado', 'ok');
        VIEWS.terceros.render();
      } catch (e) { toast(e.message, 'error'); }
    }));
    $('#terRefresh').addEventListener('click', () => VIEWS.terceros.render());
  },
};

VIEWS.centros = {
  async render() {
    setHead('Centros de costos y obras', 'Distribución de gastos e ingresos');
    setActions('<button class="btn primary" id="ccNuevo">Nuevo centro</button>');
    setAside('');
    const filas = await api(cpath('/cost-centers'));
    setContent(table({
      columns: [
        { header: 'Código', key: 'code', mono: true },
        { header: 'Nombre', key: 'name' },
        { header: 'Tipo', render: (r) => badge(r.kind, 'mute') },
        { header: 'Responsable', render: (r) => esc(r.responsible || '—') },
        { header: 'Estado', render: (r) => badge(r.is_active ? 'Activo' : 'Inactivo', r.is_active ? 'ok' : 'mute') },
      ],
      rows: filas,
      empty: 'Sin centros de costos',
    }));
    $('#ccNuevo').addEventListener('click', () => {
      const bg = modal({
        title: 'Nuevo centro de costos',
        body: `<div class="form-grid">
          <div><label>Código</label><input id="ccCode"></div>
          <div><label>Nombre</label><input id="ccName"></div>
          <div><label>Tipo</label><select id="ccKind"><option value="centro">Centro</option><option value="obra">Obra</option><option value="proyecto">Proyecto</option></select></div>
          <div><label>Responsable</label><input id="ccResp"></div>
        </div>`,
        footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ccGuardar">Guardar</button>',
      });
      $('#ccGuardar', bg).addEventListener('click', async () => {
        try {
          await api(cpath('/cost-centers'), {
            method: 'POST',
            body: { code: $('#ccCode', bg).value, name: $('#ccName', bg).value, kind: $('#ccKind', bg).value, responsible: $('#ccResp', bg).value },
          });
          bg.remove();
          toast('Centro creado', 'ok');
          VIEWS.centros.render();
        } catch (e) {
          toast(e.message, 'err');
        }
      });
    });
  },
};

/* Alias de navegación: reutilizan vistas ya construidas. */
VIEWS.bancos_catalogo = { render: () => VIEWS.bancos.render() };
VIEWS.respaldos = {
  async render() {
    await VIEWS.admin.render();
    setHead('Respaldos', 'Respaldo y restauración por empresa');
  },
};
VIEWS.herramientas = {
  async render() {
    setHead('Importar y exportar', 'CONTPAQi, Excel, PDF y respaldos');
    setActions('');
    setAside('');
    setContent(`
      <div class="split">
        <div class="panel-block"><h4>Migrar desde CONTPAQi</h4><div class="body stack">
          <p class="muted" style="margin:0">Traiga catálogo, saldos iniciales y pólizas del ejercicio. Cada paso valida antes de escribir.</p>
          <button class="btn primary" id="hMigrar">Abrir asistente de migración</button>
        </div></div>
        <div class="panel-block"><h4>Exportar</h4><div class="body stack">
          <button class="btn" id="hPolizas">Pólizas a CONTPAQi (TXT)</button>
          <button class="btn" id="hBalanzaX">Balanza a Excel</button>
          <button class="btn" id="hBalanzaP">Balanza a PDF</button>
          <button class="btn" id="hCatalogo">Catálogo de cuentas a Excel</button>
        </div></div>
        <div class="panel-block"><h4>Importar</h4><div class="body stack">
          <button class="btn" id="hCfdi">CFDI (XML o ZIP)</button>
          <button class="btn" id="hEstado">Estado de cuenta</button>
          <button class="btn" id="hCuentas">Catálogo de cuentas (CSV/XLSX)</button>
          <button class="btn" id="hSat">Código agrupador SAT</button>
        </div></div>
      </div>`);
    $('#hMigrar').addEventListener('click', migrarWizard);
    $('#hPolizas').addEventListener('click', () => {
      const from = `${state.year}-${String(state.month).padStart(2, '0')}-01`;
      const to = `${state.year}-${String(state.month).padStart(2, '0')}-${new Date(Date.UTC(state.year, state.month, 0)).getUTCDate()}`;
      download(cpath(`/polizas/export/contpaqi.txt?from=${from}&to=${to}`), `polizas_${from}.txt`);
    });
    $('#hBalanzaX').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=xlsx`), 'balanza.xlsx'));
    $('#hBalanzaP').addEventListener('click', () => download(cpath(`/reports/balanza/export?year=${state.year}&month=${state.month}&format=pdf`), 'balanza.pdf'));
    $('#hCatalogo').addEventListener('click', () => download(cpath('/accounts/export?format=xlsx'), 'catalogo.xlsx'));
    $('#hCfdi').addEventListener('click', () => go('cfdi'));
    $('#hEstado').addEventListener('click', () => go('bancos'));
    $('#hCuentas').addEventListener('click', () => go('catalogo'));
    $('#hSat').addEventListener('click', () => go('sat_catalogo'));
  },
};

const vistaLibro = (kind) => ({
    async render() {
      setHead(kind === 'diario' ? 'Libro diario' : 'Libro mayor', `${periodLabel()}`);
      setActions('<button class="btn" id="libRefresh">Actualizar</button>');
      setAside('');
      const rango = `from=${state.year}-${String(state.month).padStart(2, '0')}-01&to=${state.year}-${String(state.month).padStart(2, '0')}-${new Date(Date.UTC(state.year, state.month, 0)).getUTCDate()}`;
      if (kind === 'diario') {
        const filas = await api(cpath(`/reports/diario?${rango}`));
        setContent(filas.length
          ? filas.map((p) => `<div class="panel-block"><h4>${p.type}-${p.number} · ${dateMX(p.date)} · ${esc(p.concept)}</h4><div class="body" style="padding:0">
            <table class="grid"><thead><tr><th>Cuenta</th><th>Nombre</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>
            ${p.lines.map((l) => `<tr><td class="mono">${esc(l.account_code)}</td><td>${esc(l.account_name)}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td></tr>`).join('')}
            </tbody></table></div></div>`).join('')
          : '<div class="empty">Sin pólizas contabilizadas en el periodo</div>');
      } else {
        const filas = await api(cpath(`/reports/mayor?${rango}`));
        setContent(table({
          columns: [
            { header: 'Cuenta', render: (r) => r.account.code, mono: true },
            { header: 'Nombre', render: (r) => r.account.name },
            { header: 'Saldo inicial', num: true, render: (r) => money(r.account.initial) },
            { header: 'Cargos', num: true, render: (r) => money(r.account.debit) },
            { header: 'Abonos', num: true, render: (r) => money(r.account.credit) },
            { header: 'Saldo final', num: true, render: (r) => money(r.account.final) },
            { header: 'Movs.', num: true, render: (r) => r.movements.length },
          ],
          rows: filas,
          empty: 'Sin movimientos en el periodo',
        }));
      }
      $('#libRefresh').addEventListener('click', () => vistaLibro.render());
    },
});

VIEWS.diario = vistaLibro('diario');
vistaLibro.render = VIEWS.diario.render;
VIEWS.mayor = { render: (() => { const v = vistaLibro('mayor'); return () => v.render(); })() };
VIEWS.diario = { render: (() => { const v = vistaLibro('diario'); return () => v.render(); })() };

/* ------------------- E2 · Conciliación bancaria (propuestas) ------------- */

/**
 * Corre el emparejamiento sobre el último estado de cuenta y muestra cada
 * movimiento con sus propuestas: nivel de confianza, puntaje y razones. El
 * contador acepta o descarta; aceptar sólo amarra el movimiento con la factura,
 * no contabiliza.
 */
async function reporteMesWizard() {
  const bancos = await api(cpath('/banks'));
  if (!bancos.length) { toast('Registre primero una cuenta bancaria', 'error'); return; }
  const b = bancos[0];
  const y = state.year; const m = state.month;
  let r;
  try { r = await api(cpath(`/conciliacion/mes?bankAccountId=${b.id}&year=${y}&month=${m}`)); } catch (e) { toast(e.message, 'error'); return; }
  const bg = modal({ title: 'Conciliación del mes', body: `<div class="cards">
      <div class="card"><div class="label">Saldo según banco</div><div class="value">${money(r.saldoBanco)}</div></div>
      <div class="card"><div class="label">Saldo según libros</div><div class="value">${money(r.saldoLibros)}</div></div>
      <div class="card ${r.diferencia ? 'bad' : 'good'}"><div class="label">Diferencia</div><div class="value">${money(r.diferencia)}</div></div></div>
    <p class="muted">${r.movimientos} movimientos · ${r.partidasTransito.length} partidas en tránsito (sin póliza) por ${money(r.montoTransito)}.</p>
    ${r.partidasTransito.length ? `<table class="tbl"><thead><tr><th>Fecha</th><th>Concepto</th><th class="num">Importe</th></tr></thead><tbody>${r.partidasTransito.map((t) => `<tr><td>${dateMX(t.date)}</td><td>${esc(t.description)}</td><td class="num">${money(t.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
    <p class="muted">${r.cerrado ? 'Mes cerrado.' : r.diferencia ? 'Para cerrar, las partidas en tránsito deben tener póliza.' : 'El mes cuadra: puede cerrarlo.'}</p>`,
    footer: `<button class="btn" data-close>Cerrar</button><button class="btn primary" id="btnCerrarMes"${r.cerrado || r.diferencia ? ' disabled' : ''}>Cerrar el mes</button>` });
  $('#btnCerrarMes', bg).addEventListener('click', async (ev) => {
    try { await api(cpath('/conciliacion/mes/cerrar'), { method: 'POST', body: { bankAccountId: b.id, year: y, month: m } }); toast('Mes cerrado'); ev.target.closest('.modal-bg').remove(); } catch (e) { toast(e.message, 'error'); }
  });
}

async function conciliarWizard(estado) {
  if (!estado) {
    await infoHtml('Sin estados de cuenta', '<p>Primero importe un estado de cuenta.</p>');
    return;
  }
  const bg = modal({
    title: `Conciliación · ${estado.file_name || 'estado de cuenta'}`,
    body: '<div class="muted">Analizando movimientos…</div>',
    footer: '<button class="btn" data-close>Cerrar</button><button class="btn" id="btnRestablecer">Restablecer descartes</button>',
  });
  const cont = $('.modal-body', bg) || bg;
  try {
    const r = await api(cpath('/conciliacion/analizar'), { method: 'POST', body: { statementId: estado.id, days: 5 } });
    const filas = r.detalle.filter((f) => f.propuestas.length);
    if (!filas.length) {
      cont.innerHTML = `<p class="badge warn">Ningún movimiento tiene propuesta con el criterio actual. Revise el Contabilizador movimiento por movimiento.</p>`;
      return;
    }
    const nivelBadge = (n) => (n === 'alta' ? 'ok' : n === 'media' ? 'warn' : 'bad');
    cont.innerHTML = `
      <p class="badge warn">Papel de trabajo: la propuesta se acepta o se descarta; aceptar no contabiliza.</p>
      <p class="muted" style="font-size:11.5px">${r.movimientos} movimientos revisados · ${r.propuestas} propuestas · ventana de fechas ±5 días.</p>
      ${filas.map((f) => `
        <div class="panel-block" style="padding:10px;margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <strong class="mono">${f.date.slice(0, 10).split('-').reverse().join('/')}</strong>
            <strong class="num">${money(Math.abs(f.amount))}</strong>
          </div>
          ${f.propuestas.map((p) => `
            <div style="border-top:1px solid var(--linea);margin-top:8px;padding-top:8px">
              <div>
                <span class="badge ${nivelBadge(p.nivel)}">${p.nivel} · ${p.score}</span>
                <span class="mono">${esc(p.tipo)}</span>
                ${p.cfdi ? `<span class="muted"> · ${esc(p.cfdi.uuid || '')}</span>` : ''}
              </div>
              <ul class="reasons">${p.razones.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
              <button class="btn sm primary" data-aceptar="${p.matchIds.join(',')}">Aceptar</button>
              <button class="btn sm" data-descartar="${p.matchIds[0]}">Descartar</button>
            </div>`).join('')}
        </div>`).join('')}`;
    $('#btnRestablecer', bg)?.addEventListener('click', async () => {
      try {
        const x = await api(cpath('/conciliacion/restablecer'), { method: 'POST', body: { statementId: estado.id } });
        toast(`Descartes olvidados: ${x.descartesOlvidados} · propuestas: ${x.propuestas}`, 'ok');
        bg.remove();
        conciliarWizard(estado);
      } catch (e) {
        toast(e.message, 'bad');
      }
    });
    cont.querySelectorAll('[data-aceptar]').forEach((b) => b.addEventListener('click', async () => {
      const ids = b.dataset.aceptar.split(',').map(Number);
      try {
        let ultimo = null;
        for (const id of ids) ultimo = await api(cpath(`/conciliacion/${id}/aceptar`), { method: 'POST', body: {} });
        if (ultimo?.poliza && ultimo.poliza.polizaId) toast(`Propuesta aceptada · póliza ${ultimo.poliza.number || '#' + ultimo.poliza.polizaId} en borrador`, 'ok');
        else if (ultimo?.aviso) toast(`Propuesta aceptada sin póliza: ${ultimo.aviso}`, 'ok');
        else toast('Propuesta aceptada', 'ok');
        bg.remove();
        conciliarWizard(estado);
      } catch (e) { toast(e.message, 'err'); }
    }));
    cont.querySelectorAll('[data-descartar]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api(cpath(`/conciliacion/${b.dataset.descartar}/descartar`), { method: 'POST', body: {} });
        b.closest('div').remove();
      } catch (e) { toast(e.message, 'err'); }
    }));
  } catch (e) {
    cont.innerHTML = `<p class="badge danger">${esc(e.message)}</p>`;
  }
}
/* ---------------------------- Leyes fiscales ---------------------------- */

// Último resultado de carga: se conserva al repintar la pantalla para que el
// usuario (y la prueba de extremo a extremo) vean qué quedó cargado.
let LEY_ESTADO = '';

VIEWS.leyes = {
  async render() {
    if (!state.user?.is_superadmin) {
      setHead('Leyes fiscales', 'Sólo el superadministrador');
      setContent('<div class="empty">Esta pantalla es del superadministrador de la plataforma.</div>');
      return;
    }
    setHead('Leyes fiscales', 'Textos que usa la asesoría fiscal para citar fundamento');
    setActions('<button class="btn" id="leyRefresh">Actualizar</button>');
    setAside(`<h3>Cómo se divide</h3><p class="muted" style="font-size:11.5px;line-height:1.6">Cada texto se parte por el <strong>encabezado de línea</strong> del artículo («Artículo 27.-», «Artículo 1o.-A.-», «Artículo 18-J.-»), no por las menciones internas. Los transitorios se guardan aparte con clave LEY-TRANS-PRIMERO. En la RMF se corta por número de regla (3.1.1., 2.7.1.21.).</p>
      <p class="muted" style="font-size:11.5px;line-height:1.6;margin-top:8px">Volver a cargar una ley <strong>reemplaza</strong> los artículos de esa ley: no se duplican claves. La fecha de publicación se guarda y se muestra en cada cita.</p>
      <p class="muted" style="font-size:11.5px;line-height:1.6;margin-top:8px">Los textos se toman de la Cámara de Diputados (LeyesBiblio) y del DOF/SAT para la RMF. La plataforma no los descarga sola.</p>`);

    const docs = await api(cpath('/ia/kb'));
    const porLey = {};
    for (const d of docs) {
      const ley = String(d.clave).split('-')[0];
      porLey[ley] = porLey[ley] || { ley, n: 0, publicado: '', fuente: '' };
      porLey[ley].n += 1;
      if (d.publicado && d.publicado > porLey[ley].publicado) porLey[ley].publicado = d.publicado;
      porLey[ley].fuente = d.fuente || porLey[ley].fuente;
    }
    const leyes = Object.values(porLey).sort((a, b) => a.ley.localeCompare(b.ley));

    setContent(`<div class="panel-block" style="margin-bottom:10px">
      <div class="head"><h3>Cargar o recargar una ley</h3></div>
      <div class="body">
        <div class="form-grid">
          <div><label>Ley (clave)</label><input id="leyClave" placeholder="LIVA" maxlength="12"></div>
          <div><label>Fuente</label><input id="leyFuente" value="Cámara de Diputados"></div>
          <div><label>Publicación</label><input id="leyPublicado" type="date"></div>
          <div><label>Enlace</label><input id="leyUrl" placeholder="https://www.diputados.gob.mx/…"></div>
          <div class="full"><label>Texto de la ley (pegar) o archivo .txt / .docx</label>
            <textarea id="leyTexto" rows="7" placeholder="Artículo 1o.- …" style="width:100%;font-family:ui-monospace,monospace;font-size:11.5px"></textarea></div>
          <div class="full"><label>…o subir archivo</label><input id="leyFile" type="file" accept=".txt,.docx"></div>
        </div>
        <div style="margin-top:10px;display:flex;gap:8px;align-items:center">
          <button class="btn primary" id="leySubir">Cargar ley</button>
          <span class="muted" id="leyEstado" style="font-size:11.5px">${esc(LEY_ESTADO)}</span>
        </div>
      </div>
    </div>
    <div class="panel-block">
      <div class="head"><h3>Leyes cargadas</h3><span class="muted">${docs.length} documento(s)</span></div>
      <div class="body">${leyes.length ? `<table class="tbl">
        <thead><tr><th>Ley</th><th>Artículos</th><th>Publicación</th><th>Fuente</th></tr></thead>
        <tbody>${leyes.map((l) => `<tr><td><strong>${esc(l.ley)}</strong></td><td class="num">${l.n}</td><td>${esc(l.publicado || '—')}</td><td>${esc(l.fuente || '—')}</td></tr>`).join('')}</tbody>
      </table>` : '<div class="empty">Todavía no hay textos cargados. Sin ellos, la asesoría fiscal responde «no tengo fundamento suficiente».</div>'}</div>
    </div>`);

    $('#leyRefresh').addEventListener('click', () => VIEWS.leyes.render());
    $('#leySubir').addEventListener('click', async () => {
      const ley = $('#leyClave').value.trim().toUpperCase();
      const estado = $('#leyEstado');
      if (!ley) { toast('Indique la clave de la ley (por ejemplo LIVA)', 'err'); return; }
      const file = $('#leyFile').files[0];
      const texto = $('#leyTexto').value;
      if (!file && texto.trim().length < 50) { toast('Pegue el texto o suba un archivo', 'err'); return; }
      estado.textContent = 'Cargando…';
      try {
        const campos = {
          ley,
          fuente: $('#leyFuente').value.trim(),
          publicado: $('#leyPublicado').value,
          url: $('#leyUrl').value.trim(),
        };
        let r;
        if (file) {
          const form = new FormData();
          form.append('files', file);
          for (const [k, v] of Object.entries(campos)) form.append(k, v || '');
          r = await api(cpath('/ia/kb'), { method: 'POST', form });
        } else {
          r = await api(cpath('/ia/kb'), { method: 'POST', body: { ...campos, texto } });
        }
        LEY_ESTADO = `${r.ley}: ${r.articulos} documento(s) cargados`;
        toast(`${r.ley}: ${r.articulos} artículos cargados`, 'ok');
        await VIEWS.leyes.render();
      } catch (e) {
        estado.textContent = e.message;
        toast(e.message, 'err');
      }
    });
  },
};

/* ------------------------------ Esqueletos ------------------------------ */

/**
 * Módulos del mapa que todavía no se implementan. La pantalla describe lo que
 * hará y lo que falta; no hay tabla ni botón que parezca funcionar y sus rutas
 * responden 501. La descripción sale de src/domain/mapa.js.
 */
const IDS_ESQUELETO = new Set([
  'nomina_trabajadores', 'nomina_altas', 'nomina_contratos', 'nomina_firmada',
  'nomina_finiquitos', 'nomina_creditos', 'nomina_incapacidades', 'nomina_polizas',
  'fac_emitir', 'fac_cancelar', 'fac_catalogos', 'fac_csd', 'fac_correo',
]);

let MAPA = null;
async function mapa() {
  if (!MAPA) {
    try {
      MAPA = await api('/mapa');
    } catch {
      MAPA = [];
    }
  }
  return MAPA;
}

for (const id of IDS_ESQUELETO) {
  VIEWS[id] = {
    async render() {
      const mod = (await mapa()).find((m) => m.id === id) || {};
      const nombre = mod.nombre || (MENU.find((m) => m[0] === id) || [])[1] || 'Módulo';
      setHead(nombre, 'Módulo planeado: la pantalla describe el alcance, no ejecuta nada');
      setActions('<span class="badge warn">PRÓXIMAMENTE</span>');
      setAside(`<h3>Por qué aparece así</h3><p class="muted" style="font-size:11.5px;line-height:1.6">La herramienta completa queda mapeada desde ahora, pero un esqueleto no se disfraza de función terminada: no hay tabla vacía, no hay botón que guarde y las rutas de este módulo responden 501.</p>
        <p class="muted" style="font-size:11.5px;line-height:1.6;margin-top:8px">El avance completo está en docs/MAPA_PRODUCTO.md.</p>`);
      const pantallas = (mod.pantallas || []).map((x) => `<li>${esc(x)}</li>`).join('');
      setContent(`<div class="panel-block">
        <div class="head"><h3>Qué hará</h3><span class="muted">Fase ${esc(mod.fase || '—')} · esqueleto</span></div>
        <div class="body">
          <p style="font-size:12.5px;line-height:1.6">${esc(mod.objetivo || 'Módulo planeado.')}</p>
          <div class="section-title" style="margin-top:12px">Datos que usará</div>
          <p class="muted" style="font-size:11.5px;line-height:1.6">${esc(mod.datos || 'Por definir.')}</p>
          <div class="section-title" style="margin-top:12px">De qué depende</div>
          <p class="muted" style="font-size:11.5px;line-height:1.6">${esc((mod.depende || []).join(' · ') || 'Nada.')}</p>
          <div class="section-title" style="margin-top:12px">Qué falta para que funcione</div>
          <p class="muted" style="font-size:11.5px;line-height:1.6">${esc(mod.falta || 'Por definir.')}</p>
          <div class="section-title" style="margin-top:12px">Pantallas planeadas</div>
          ${pantallas ? `<ul class="reasons" style="font-size:11.5px">${pantallas}</ul>` : '<p class="muted">Por definir.</p>'}
        </div>
      </div>`);
    },
  };
}

VIEWS.plataforma = {
  async render() {
    await PLAT.renderPanel();
  },
};

/* --------------------------------- Arranque ------------------------------ */

const CAP = initCaptura({
  api, state, esc, money, dateMX, dtMX, badge, table, modal, toast, confirmDialog,
  setHead, setActions, setContent, setAside, go,
  cpath: (p) => `/c/${state.company.id}${p}`,
});

const PLAT = initPlataforma({
  api, state, esc, money, dateMX, dtMX, badge, table, modal, toast, confirmDialog,
  setHead, setActions, setContent, setAside, go,
});

async function boot() {
  // Contraseña temporal: nada más se muestra hasta cambiarla.
  if (state.user?.must_change_password) {
    PLAT.renderCambioObligatorio();
    return;
  }
  if (!state.companies.length) state.companies = await api('/companies');
  // Se recuerda el último RFC usado para este usuario; si ya no está, el primero.
  const ultimo = localStorage.getItem(`ultimoRfc:${state.user?.id || ''}`);
  if (!state.company) state.company = state.companies.find((c) => c.rfc === ultimo) || state.companies[0];
  state.role = state.company.role;
  renderShell();
  // Al entrar, el contador ve su cartera de clientes.
  await go(state.companies.length > 1 ? 'clientes' : 'dashboard');
}

const params = new URLSearchParams(window.location.search);
if (params.get('invitacion')) {
  await PLAT.renderAceptarInvitacion(params.get('invitacion'));
} else if (params.get('reset')) {
  PLAT.renderRestablecer(params.get('reset'));
} else try {
  const me = await api('/me');
  state.user = me.user;
  state.companies = me.companies;
  state.csrf = me.csrf || null;
  if (!state.companies.length) renderLogin();
  else await boot();
} catch {
  renderLogin();
}
