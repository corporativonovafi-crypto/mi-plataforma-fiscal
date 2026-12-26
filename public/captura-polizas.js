/**
 * Captura de pólizas con teclado, al estilo CONTPAQi.
 *
 *  Tab / Shift+Tab : campo anterior / siguiente (comportamiento nativo)
 *  Enter           : siguiente campo; en el último de la fila crea otra partida
 *  F2              : buscador de cuentas (flechas para navegar, Enter para elegir)
 *  Ctrl+S          : guardar (bloqueado si la póliza no cuadra)
 *  Esc             : cancelar con confirmación
 *
 * Totales de cargos, abonos y diferencia siempre visibles. El concepto de la
 * póliza se copia como concepto de cada partida nueva.
 */

let C = null;
let estado = { cuentas: [], filas: [], tipo: 'D', fecha: '', concepto: '', indiceCuenta: -1, filaBuscador: null };

export function init(ctx) {
  C = ctx;
  return { render };
}

const pesos = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const fmt = (cents) => (cents / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const COLUMNAS = ['cuenta', 'cargo', 'abono', 'referencia', 'concepto'];

export async function render() {
  C.setHead('Capturar póliza', 'Teclado: Enter avanza · F2 busca cuenta · Ctrl+S guarda · Esc cancela');
  C.setActions(`<button class="btn primary" id="capGuardar">Guardar (Ctrl+S)</button>
    <button class="btn" id="capCancelar">Cancelar (Esc)</button>
    <span class="sep"></span>
    <button class="btn" id="capAyuda">Atajos</button>`);
  C.setAside(`<h3>Reglas</h3>
    <p class="muted" style="font-size:11.5px;line-height:1.6">Cargos = abonos para poder guardar. Una póliza de Orden sólo admite cuentas de orden. F2 abre el buscador de cuentas.</p>
    <div class="kv"><span>Cargos</span><span id="asCargos">0.00</span></div>
    <div class="kv"><span>Abonos</span><span id="asAbonos">0.00</span></div>
    <div class="kv"><span>Diferencia</span><span id="asDif">0.00</span></div>`);

  estado = { cuentas: [], filas: [], tipo: 'D', fecha: `${C.state.year}-${String(C.state.month).padStart(2, '0')}-01`, concepto: '', indiceCuenta: -1, filaBuscador: null };
  estado.cuentas = (await C.api(C.cpath('/accounts'))).filter((a) => a.is_postable && a.is_active);

  C.setContent(`
    <div class="panel-block"><h4>Datos de la póliza</h4><div class="body">
      <div class="form-grid">
        <div><label>Tipo</label><select id="capTipo">
          <option value="I">1 · Ingresos</option><option value="E">2 · Egresos</option>
          <option value="D" selected>3 · Diario</option><option value="O">4 · Orden</option>
        </select></div>
        <div><label>Fecha</label><input id="capFecha" type="date" value="${estado.fecha}"></div>
        <div><label>Número</label><input id="capNumero" value="automático" disabled></div>
        <div><label>Concepto</label><input id="capConcepto" placeholder="Concepto de la póliza"></div>
      </div>
    </div></div>

    <div class="panel-block"><h4>Partidas</h4><div class="body" style="padding:0">
      <div class="table-wrap"><table class="grid" id="capTabla" style="min-width:660px">
        <thead><tr><th style="width:30px">#</th><th style="width:112px">Cuenta</th><th style="width:122px" class="num">Cargo</th><th style="width:122px" class="num">Abono</th><th style="width:104px">Referencia</th><th>Concepto</th><th style="width:34px"></th></tr></thead>
        <tbody></tbody>
      </table>
      </div></div></div>

    <div class="panel-block" id="capTotales"><div class="body" style="display:flex;gap:28px;align-items:center;font-size:13px">
      <span>Cargos <strong id="totCargos" class="mono">0.00</strong></span>
      <span>Abonos <strong id="totAbonos" class="mono">0.00</strong></span>
      <span>Diferencia <strong id="totDif" class="mono" style="color:#a52a2a">0.00</strong></span>
      <span id="capEstado" class="muted"></span>
    </div></div>`);

  document.getElementById('capTipo').addEventListener('change', (e) => { estado.tipo = e.target.value; validarTipoCuentas(); });
  document.getElementById('capFecha').addEventListener('change', (e) => { estado.fecha = e.target.value; });
  document.getElementById('capConcepto').addEventListener('input', (e) => { estado.concepto = e.target.value; });
  document.getElementById('capConcepto').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); enfocar(0, 'cuenta'); }
  });

  agregarFila();
  agregarFila();
  enfocar(0, 'cuenta');

  document.getElementById('capGuardar').addEventListener('click', guardar);
  document.getElementById('capCancelar').addEventListener('click', cancelar);
  document.getElementById('capAyuda').addEventListener('click', ayuda);

  document.addEventListener('keydown', atajos);
  window.__capAtajos = atajos;
}

function agregarFila(datos = {}) {
  const i = estado.filas.length;
  estado.filas.push({ cuenta: '', account_id: null, nombre: '', cargo: '', abono: '', referencia: '', concepto: datos.concepto || estado.concepto || '' });
  const tbody = document.querySelector('#capTabla tbody');
  const tr = document.createElement('tr');
  tr.dataset.fila = String(i);
  tr.innerHTML = `
    <td class="idx">${i + 1}</td>
    <td><input class="cap-cuenta" data-fila="${i}" data-col="cuenta" autocomplete="off" placeholder="F2"></td>
    <td class="num"><input class="cap-importe" data-fila="${i}" data-col="cargo" style="text-align:right;width:100%"></td>
    <td class="num"><input class="cap-importe" data-fila="${i}" data-col="abono" style="text-align:right;width:100%"></td>
    <td><input data-fila="${i}" data-col="referencia" style="width:100%"></td>
    <td><input data-fila="${i}" data-col="concepto" style="width:100%" value="${C.esc(datos.concepto || estado.concepto || '')}"></td>
    <td><button class="btn sm danger" data-borrar="${i}">×</button></td>`;
  tbody.appendChild(tr);

  tr.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const f = estado.filas[Number(e.target.dataset.fila)];
      f[e.target.dataset.col] = e.target.value;
      if (e.target.dataset.col === 'cuenta') resolverCuenta(f, e.target.value);
      recalcular();
    });
    inp.addEventListener('keydown', (e) => manejarTecla(e, Number(e.target.dataset.fila), e.target.dataset.col));
    // Al salir del campo la lista de sugerencias no debe quedar abierta encima
    // de la partida siguiente.
    if (inp.dataset.col === 'cuenta') inp.addEventListener('blur', () => cerrarSugerencias());
    // Importes: al entrar se quitan las comas; al salir se muestran con
    // separador de miles y dos decimales.
    if (inp.dataset.col === 'cargo' || inp.dataset.col === 'abono') {
      inp.addEventListener('focus', () => { inp.value = inp.value.replace(/,/g, ''); inp.select(); });
      inp.addEventListener('blur', () => {
        const c = pesos(inp.value);
        if (c) inp.value = fmt(c);
        recalcular();
      });
    }
    if (inp.dataset.col === 'cuenta') inp.addEventListener('focus', () => abrirSugerencias(Number(inp.dataset.fila)));
  });
  tr.querySelector('[data-borrar]').addEventListener('click', () => {
    if (estado.filas.length <= 2) return C.toast('La póliza necesita al menos dos partidas', 'err');
    estado.filas.splice(Number(tr.dataset.borrar), 1);
    redibujar();
  });
}

function redibujar() {
  const tbody = document.querySelector('#capTabla tbody');
  tbody.innerHTML = '';
  const filas = [...estado.filas];
  estado.filas = [];
  filas.forEach((f) => agregarFila(f));
  recalcular();
}

function resolverCuenta(fila, texto) {
  const t = String(texto || '').trim().toLowerCase();
  const exacta = estado.cuentas.find((c) => c.code === texto.trim());
  const parcial = estado.cuentas.filter((c) => c.code.startsWith(t) || c.name.toLowerCase().includes(t)).slice(0, 8);
  const elegida = exacta || (parcial.length === 1 ? parcial[0] : null);
  fila.account_id = elegida ? elegida.id : null;
  fila.nombre = elegida ? elegida.name : '';
  const tr = document.querySelector(`#capTabla tr[data-fila="${estado.filas.indexOf(fila)}"]`);
  const celda = tr?.querySelector('.cap-nombre');
  if (celda) celda.textContent = fila.nombre || (parcial.length ? `${parcial.length} coincidencias` : '');
  if (elegida) validarTipoCuentas();
}

function enfocar(fila, col) {
  const inp = document.querySelector(`#capTabla input[data-fila="${fila}"][data-col="${col}"]`);
  if (inp) { inp.focus(); inp.select?.(); }
}

function manejarTecla(e, fila, col) {
  if (e.key === 'F2') { e.preventDefault(); abrirBuscador(fila); return; }
  // Tab se maneja aquí para que el foco nunca caiga en el botón de borrar y
  // para que, al final de la última partida, abra una nueva.
  if (e.key === 'Tab') {
    e.preventDefault();
    const idx = COLUMNAS.indexOf(col);
    const dir = e.shiftKey ? -1 : 1;
    let destinoFila = fila;
    let destino = idx + dir;
    if (destino < 0) {
      if (fila === 0) return enfocar(0, 'cuenta');
      destinoFila = fila - 1;
      destino = COLUMNAS.length - 1;
    } else if (destino >= COLUMNAS.length) {
      if (fila === estado.filas.length - 1) {
        agregarFila();
        recalcular();
      }
      destinoFila = fila + 1;
      destino = 0;
    }
    return enfocar(destinoFila, COLUMNAS[destino]);
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const idx = COLUMNAS.indexOf(col);
    if (idx < COLUMNAS.length - 1) return enfocar(fila, COLUMNAS[idx + 1]);
    // Última columna: nueva partida.
    if (fila === estado.filas.length - 1) {
      agregarFila();
      recalcular();
      return enfocar(fila + 1, 'cuenta');
    }
    return enfocar(fila + 1, 'cuenta');
  }
}

function atajos(e) {
  if (!document.getElementById('capTabla')) {
    document.removeEventListener('keydown', atajos);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); guardar(); return; }
  if (e.key === 'Escape') {
    if (document.querySelector('.modal-bg')) return; // el modal maneja su Esc
    e.preventDefault();
    cancelar();
  }
}

/* --------------------------- Buscador de cuentas ------------------------ */

function abrirSugerencias(fila) {
  const inp = document.querySelector(`#capTabla input[data-fila="${fila}"][data-col="cuenta"]`);
  cerrarSugerencias();
  const cont = document.createElement('div');
  cont.className = 'sugerencias';
  cont.id = 'capSugerencias';
  cont.style.cssText = 'position:absolute;z-index:60;background:#fff;border:1px solid #d8e0e8;box-shadow:0 8px 20px rgba(0,0,0,.15);max-height:240px;overflow:auto;width:320px';
  document.body.appendChild(cont);
  const r = inp.getBoundingClientRect();
  cont.style.left = `${r.left + window.scrollX}px`;
  cont.style.top = `${r.bottom + window.scrollY}px`;
  cont.dataset.fila = String(fila);
  pintarSugerencias('');
}

function pintarSugerencias(texto) {
  const cont = document.getElementById('capSugerencias');
  if (!cont) return;
  const t = String(texto || '').toLowerCase();
  const lista = estado.cuentas.filter((c) => !t || c.code.toLowerCase().includes(t) || c.name.toLowerCase().includes(t)).slice(0, 60);
  estado.sugerencias = lista;
  estado.indiceCuenta = Math.min(estado.indiceCuenta < 0 ? 0 : estado.indiceCuenta, Math.max(lista.length - 1, 0));
  cont.innerHTML = lista.length
    ? lista.map((c, i) => `<div data-i="${i}" style="padding:6px 9px;cursor:pointer;font-size:12px;background:${i === estado.indiceCuenta ? '#e8f2f8' : '#fff'}"><strong class="mono">${C.esc(c.code)}</strong> ${C.esc(c.name)}</div>`).join('')
    : '<div style="padding:8px;font-size:12px" class="muted">Sin coincidencias</div>';
  cont.querySelectorAll('[data-i]').forEach((d) =>
    d.addEventListener('mousedown', (ev) => { ev.preventDefault(); elegirSugerencia(Number(d.dataset.i)); }),
  );
}

function cerrarSugerencias() {
  document.getElementById('capSugerencias')?.remove();
  estado.indiceCuenta = -1;
}

function elegirSugerencia(i) {
  const cont = document.getElementById('capSugerencias');
  const lista = estado.sugerencias || [];
  const cuenta = lista[i];
  if (!cuenta || !cont) return;
  const fila = Number(cont.dataset.fila);
  const inp = document.querySelector(`#capTabla input[data-fila="${fila}"][data-col="cuenta"]`);
  inp.value = cuenta.code;
  estado.filas[fila].cuenta = cuenta.code;
  estado.filas[fila].account_id = cuenta.id;
  estado.filas[fila].nombre = cuenta.name;
  const celdaNombre = inp.closest('tr').querySelector('.cap-nombre');
  if (celdaNombre) celdaNombre.textContent = cuenta.name;
  cerrarSugerencias();
  validarTipoCuentas();
  enfocar(fila, 'cargo');
}

/** F2: buscador modal con lista navegable con flechas. */
function abrirBuscador(fila) {
  const bg = C.modal({
    title: 'Buscar cuenta (F2)',
    body: `<input id="capBuscar" placeholder="Número o nombre de cuenta" style="width:100%;padding:8px;border:1px solid #d8e0e8;border-radius:3px" autocomplete="off">
      <div id="capLista" style="max-height:320px;overflow:auto;margin-top:8px"></div>
      <p class="muted" style="font-size:11px;margin-top:8px">↑ ↓ para moverse · Enter para elegir · Esc para cerrar</p>`,
    footer: '<button class="btn" data-close>Cerrar</button>',
  });
  const input = document.getElementById('capBuscar');
  let indice = 0;
  let lista = estado.cuentas.slice(0, 60);

  const pintar = () => {
    document.getElementById('capLista').innerHTML = lista.length
      ? lista.map((c, i) => `<div data-i="${i}" style="padding:6px 9px;font-size:12px;cursor:pointer;background:${i === indice ? '#e8f2f8' : '#fff'}"><strong class="mono">${C.esc(c.code)}</strong> ${C.esc(c.name)}</div>`).join('')
      : '<div class="muted" style="padding:8px;font-size:12px">Sin coincidencias</div>';
    document.querySelectorAll('#capLista [data-i]').forEach((d) => d.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      elegir(Number(d.dataset.i));
    }));
  };
  const filtrar = () => {
    const t = input.value.trim().toLowerCase();
    lista = estado.cuentas.filter((c) => !t || c.code.toLowerCase().includes(t) || c.name.toLowerCase().includes(t)).slice(0, 60);
    indice = 0;
    pintar();
  };
  const elegir = (i) => {
    const cuenta = lista[i];
    if (!cuenta) return;
    const f = estado.filas[fila];
    f.cuenta = cuenta.code;
    f.account_id = cuenta.id;
    f.nombre = cuenta.name;
    const inp = document.querySelector(`#capTabla input[data-fila="${fila}"][data-col="cuenta"]`);
    inp.value = cuenta.code;
    const celdaNombre = inp.closest('tr').querySelector('.cap-nombre');
  if (celdaNombre) celdaNombre.textContent = cuenta.name;
    bg.remove();
    validarTipoCuentas();
    enfocar(fila, 'cargo');
  };

  input.addEventListener('input', filtrar);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); indice = Math.min(indice + 1, lista.length - 1); pintar(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); indice = Math.max(indice - 1, 0); pintar(); }
    else if (e.key === 'Enter') { e.preventDefault(); elegir(indice); }
  });
  pintar();
  setTimeout(() => input.focus(), 30);
}

/* ------------------------------- Totales -------------------------------- */

function totales() {
  const cargos = estado.filas.reduce((a, f) => a + pesos(f.cargo), 0);
  const abonos = estado.filas.reduce((a, f) => a + pesos(f.abono), 0);
  return { cargos, abonos, dif: cargos - abonos };
}

function recalcular() {
  const { cargos, abonos, dif } = totales();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('totCargos', fmt(cargos));
  set('totAbonos', fmt(abonos));
  set('totDif', fmt(dif));
  set('asCargos', fmt(cargos));
  set('asAbonos', fmt(abonos));
  set('asDif', fmt(dif));
  const el = document.getElementById('totDif');
  if (el) el.style.color = dif === 0 && cargos > 0 ? '#1c7a4f' : '#a52a2a';

  const estadoTxt = document.getElementById('capEstado');
  const btn = document.getElementById('capGuardar');
  // El tipo de cuenta se valida ANTES del cuadre: una póliza de Orden con una
  // cuenta que no es de orden se rechaza por eso, no por el importe faltante.
  const errorTipo = mensajeTipoCuenta();
  if (errorTipo) {
    if (estadoTxt) { estadoTxt.textContent = errorTipo; estadoTxt.style.color = '#a52a2a'; }
    if (btn) btn.disabled = true;
    return;
  }
  if (estadoTxt) {
    estadoTxt.style.color = '';
    estadoTxt.textContent = cargos > 0 && dif === 0 ? 'Póliza cuadrada' : dif !== 0 ? `Faltan ${fmt(Math.abs(dif))} por ${dif > 0 ? 'abonar' : 'cargar'}` : '';
  }
  if (btn) btn.disabled = !(cargos > 0 && dif === 0);
}

/** La póliza de Orden sólo admite cuentas de orden, y viceversa. */
function mensajeTipoCuenta() {
  const porId = new Map(estado.cuentas.map((c) => [Number(c.id), c]));
  const malas = estado.filas
    .filter((f) => f.account_id)
    .map((f) => porId.get(Number(f.account_id)))
    .filter((c) => c && ((estado.tipo === 'O' && c.type !== 'orden') || (estado.tipo !== 'O' && c.type === 'orden')));
  if (!malas.length) return '';
  return estado.tipo === 'O'
    ? `La cuenta ${malas[0].code} no es de orden`
    : `La cuenta ${malas[0].code} es de orden: use una póliza de Orden`;
}

/** Compatibilidad con las llamadas existentes. */
function validarTipoCuentas() { recalcular(); }

/* ------------------------------- Guardar -------------------------------- */

async function guardar() {
  const { cargos, abonos, dif } = totales();
  if (cargos === 0) return C.toast('Agregue al menos una partida con importe', 'err');
  if (dif !== 0) return C.toast(`La póliza no cuadra: diferencia ${fmt(Math.abs(dif))}`, 'err');

  const lineas = estado.filas
    .filter((f) => f.account_id && (pesos(f.cargo) || pesos(f.abono)))
    .map((f) => ({
      account_id: f.account_id,
      debit: pesos(f.cargo) / 100,
      credit: pesos(f.abono) / 100,
      reference: f.referencia || null,
      concept: f.concepto || estado.concepto || null,
    }));
  if (lineas.length < 2) return C.toast('La póliza necesita al menos dos partidas', 'err');

  try {
    const r = await C.api(C.cpath('/polizas'), {
      method: 'POST',
      body: { type: estado.tipo, date: estado.fecha, concept: estado.concepto || 'Póliza capturada', lines: lineas },
    });
    C.toast(`Póliza ${r.type}-${r.number} guardada`, 'ok');
    document.removeEventListener('keydown', atajos);
    await C.go('polizas');
  } catch (e) {
    C.toast(e.message + (Array.isArray(e.details) ? `: ${e.details.join(' ')}` : ''), 'err');
  }
}

async function cancelar() {
  const { cargos } = totales();
  if (cargos > 0 && !(await C.confirmDialog('Se perderán las partidas capturadas. ¿Cancelar la póliza?', { danger: true, okText: 'Descartar' }))) return;
  document.removeEventListener('keydown', atajos);
  await C.go('polizas');
}

function ayuda() {
  C.modal({
    title: 'Atajos de captura',
    body: `<table class="grid"><tbody>
      <tr><td class="mono">Tab</td><td>Campo siguiente</td></tr>
      <tr><td class="mono">Shift+Tab</td><td>Campo anterior</td></tr>
      <tr><td class="mono">Enter</td><td>Campo siguiente; en el último de la fila crea otra partida</td></tr>
      <tr><td class="mono">F2</td><td>Buscador de cuentas (↑ ↓ y Enter)</td></tr>
      <tr><td class="mono">Ctrl+S</td><td>Guardar</td></tr>
      <tr><td class="mono">Esc</td><td>Cancelar con confirmación</td></tr>
    </tbody></table>`,
    footer: '<button class="btn" data-close>Cerrar</button>',
  });
}
