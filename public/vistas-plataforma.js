/**
 * Pantallas de la Fase B.
 *
 *  - Panel de plataforma (solo superadministrador).
 *  - Aceptar invitación, olvidé mi contraseña y restablecer (sin sesión).
 *  - Cambio obligatorio de contraseña (con sesión, bloquea el resto).
 *
 * Todas las escrituras pasan por `api()`, que añade el token CSRF.
 */

let C = null; // contexto inyectado desde app.js

export function init(ctx) {
  C = ctx;
  return { renderAceptarInvitacion, renderOlvide, renderRestablecer, renderCambioObligatorio, renderPanel };
}

/* --------------------------- Utilidades locales ------------------------- */

const tarjeta = (titulo, subtitulo, cuerpo, pie = '') => `
  <div class="login-wrap">
    <form class="login-card" id="pf">
      <h1>${C.esc(titulo)}</h1>
      <p class="sub">${C.esc(subtitulo)}</p>
      ${cuerpo}
      ${pie}
      <div class="login-error" id="pferr"></div>
    </form>
  </div>`;

const error = (msg) => {
  const el = document.getElementById('pferr');
  if (el) el.textContent = msg || '';
};

/* ------------------------ Aceptar invitación ---------------------------- */

export async function renderAceptarInvitacion(token) {
  document.body.innerHTML = tarjeta(
    'Aceptar invitación',
    'Defina su nombre y contraseña para entrar',
    `<div id="pfDatos" class="muted" style="margin-bottom:12px">Cargando invitación…</div>
     <label for="pfNombre">Nombre completo</label>
     <input id="pfNombre" required autocomplete="name">
     <label for="pfPass">Contraseña (mínimo 10 caracteres)</label>
     <input id="pfPass" type="password" required autocomplete="new-password">
     <label for="pfPass2">Repetir contraseña</label>
     <input id="pfPass2" type="password" required autocomplete="new-password">`,
    '<button class="btn primary" type="submit">Crear cuenta y entrar</button>',
  );

  let datos;
  try {
    datos = await C.api(`/auth/invitation/${encodeURIComponent(token)}`);
    document.getElementById('pfDatos').innerHTML = `Invitación para <strong>${C.esc(datos.email)}</strong>${
      datos.empresa ? ` · empresa <strong>${C.esc(datos.empresa)}</strong>` : ''
    } · rol <strong>${C.esc(datos.role)}</strong>`;
    if (datos.name) document.getElementById('pfNombre').value = datos.name;
  } catch (e) {
    document.getElementById('pfDatos').textContent = `No se puede usar esta invitación: ${e.message}`;
    document.querySelector('#pf button[type=submit]').disabled = true;
    return;
  }

  document.getElementById('pf').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error('');
    const p1 = document.getElementById('pfPass').value;
    const p2 = document.getElementById('pfPass2').value;
    if (p1 !== p2) return error('Las contraseñas no coinciden');
    if (p1.length < 10) return error('La contraseña debe tener al menos 10 caracteres');
    try {
      await C.api(`/auth/invitation/${encodeURIComponent(token)}`, {
        method: 'POST',
        body: { password: p1, name: document.getElementById('pfNombre').value },
      });
      document.body.innerHTML = tarjeta('Cuenta creada', 'Ya puede iniciar sesión', '<p class="muted">Use su correo y la contraseña que acaba de definir.</p>', '<button class="btn primary" type="button" id="pfIr">Ir al inicio de sesión</button>');
      document.getElementById('pfIr').addEventListener('click', () => window.location.assign('/'));
    } catch (e) {
      error(e.message);
    }
  });
}

/* ------------------------- Olvidé mi contraseña ------------------------- */

export function renderOlvide() {
  document.body.innerHTML = tarjeta(
    'Recuperar contraseña',
    'Le enviaremos un enlace de un solo uso',
    `<label for="pfEmail">Correo</label><input id="pfEmail" type="email" required autocomplete="username">`,
    '<button class="btn primary" type="submit">Enviar enlace</button><button class="btn ghost" type="button" id="pfVolver" style="width:100%;margin-top:8px">Volver</button>',
  );
  document.getElementById('pfVolver').addEventListener('click', () => window.location.assign('/'));

  document.getElementById('pf').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error('');
    try {
      const r = await C.api('/auth/forgot', { method: 'POST', body: { email: document.getElementById('pfEmail').value } });
      if (r.manual) {
        error('No hay proveedor de correo configurado. Pida a su administrador un enlace o una contraseña temporal.');
      } else {
        error('');
        document.getElementById('pferr').style.color = '#1c7a4f';
        document.getElementById('pferr').textContent = 'Si el correo existe, recibirá un enlace en unos minutos.';
      }
    } catch (e) {
      error(e.message);
    }
  });
}

/* -------------------------- Restablecer -------------------------------- */

export function renderRestablecer(token) {
  document.body.innerHTML = tarjeta(
    'Nueva contraseña',
    'Elija una contraseña para su cuenta',
    `<label for="pfPass">Contraseña (mínimo 10 caracteres)</label>
     <input id="pfPass" type="password" required autocomplete="new-password">
     <label for="pfPass2">Repetir contraseña</label>
     <input id="pfPass2" type="password" required autocomplete="new-password">`,
    '<button class="btn primary" type="submit">Guardar contraseña</button>',
  );
  document.getElementById('pf').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error('');
    const p1 = document.getElementById('pfPass').value;
    if (p1 !== document.getElementById('pfPass2').value) return error('Las contraseñas no coinciden');
    try {
      await C.api('/auth/reset', { method: 'POST', body: { token, password: p1 } });
      document.body.innerHTML = tarjeta('Contraseña actualizada', 'Ya puede entrar', '<p class="muted">Por seguridad se cerraron las sesiones anteriores.</p>', '<button class="btn primary" type="button" id="pfIr">Ir al inicio de sesión</button>');
      document.getElementById('pfIr').addEventListener('click', () => window.location.assign('/'));
    } catch (e) {
      error(e.message);
    }
  });
}

/* --------------------- Cambio obligatorio de contraseña ----------------- */

export function renderCambioObligatorio() {
  document.body.innerHTML = tarjeta(
    'Cambio de contraseña obligatorio',
    'Su contraseña es temporal. Defina una nueva para continuar.',
    `<label for="pfPass">Nueva contraseña (mínimo 10 caracteres)</label>
     <input id="pfPass" type="password" required autocomplete="new-password">
     <label for="pfPass2">Repetir contraseña</label>
     <input id="pfPass2" type="password" required autocomplete="new-password">`,
    '<button class="btn primary" type="submit">Cambiar y continuar</button>',
  );
  document.getElementById('pf').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error('');
    const p1 = document.getElementById('pfPass').value;
    if (p1 !== document.getElementById('pfPass2').value) return error('Las contraseñas no coinciden');
    try {
      await C.api('/me/password', { method: 'POST', body: { password: p1 } });
      window.location.reload();
    } catch (e) {
      error(e.message);
    }
  });
}

/* --------------------------- Panel de plataforma ------------------------ */

let filtroBitacora = { userId: '', action: '', from: '', to: '' };

export async function renderPanel() {
  C.setHead('Plataforma', 'Usuarios, cuentas, uso y bitácora · solo superadministrador');
  C.setActions(`<button class="btn primary" id="pfInvitar">Invitar usuario</button>
    <button class="btn" id="pfCrearCuenta">Nueva cuenta</button>
    <button class="btn" id="pfActualizar">Actualizar</button>`);
  C.setAside('');

  const [usuarios, orgs, empresas] = await Promise.all([
    C.api('/admin/users'),
    C.api('/admin/orgs'),
    C.api('/admin/companies'),
  ]);

  const tarjetas = [
    ['Usuarios', usuarios.length, `${usuarios.filter((u) => u.status === 'activo').length} activos`, ''],
    ['Cuentas', orgs.length, `${orgs.filter((o) => o.status === 'activa').length} activas`, ''],
    ['Empresas', empresas.length, 'en todas las cuentas', ''],
    ['Superadministradores', usuarios.filter((u) => u.is_superadmin).length, 'acceso a plataforma', ''],
  ];

  C.setContent(`
    <div class="cards">${tarjetas
      .map(([l, v, s, cls]) => `<div class="card ${cls}"><div class="label">${C.esc(l)}</div><div class="value">${v}</div><div class="sub">${C.esc(s)}</div></div>`)
      .join('')}</div>

    <div class="panel-block"><h4>Usuarios</h4><div class="body" style="padding:0">
      ${C.table({
        columns: [
          { header: 'Nombre', render: (u) => C.esc(u.name) + (u.is_superadmin ? ' ' + C.badge('superadmin', 'info') : '') },
          { header: 'Correo', render: (u) => `<span class="mono">${C.esc(u.email)}</span>` },
          { header: 'Empresas', render: (u) => (u.empresas.length ? u.empresas.map((e) => `${C.esc(e.legal_name)} <span class="muted">(${e.role})</span>`).join('<br>') : '<span class="muted">—</span>') },
          { header: 'Estado', render: (u) => C.badge(u.status, u.status === 'activo' ? 'ok' : u.status === 'suspendido' ? 'warn' : 'bad') },
          { header: 'Último acceso', render: (u) => (u.last_login_at ? C.dtMX(u.last_login_at) : '<span class="muted">nunca</span>') },
          {
            header: 'Acciones',
            render: (u) => `<div class="row-gap" style="gap:4px">
              ${u.status === 'activo'
                ? `<button class="btn sm" data-susp="${u.id}">Suspender</button>`
                : `<button class="btn sm" data-act="${u.id}">Reactivar</button>`}
              <button class="btn sm" data-reset="${u.id}">Restablecer</button>
              <button class="btn sm" data-kick="${u.id}">Cerrar sesiones</button>
              <button class="btn sm" data-uso="${u.id}">Uso</button>
            </div>`,
          },
        ],
        rows: usuarios,
        empty: 'Sin usuarios',
      })}
    </div></div>

    <div class="split">
      <div class="panel-block"><h4>Cuentas</h4><div class="body" style="padding:0">
        ${C.table({
          columns: [
            { header: 'Cuenta', key: 'name' },
            { header: 'Tipo', render: (o) => C.badge(o.kind, 'mute') },
            { header: 'Empresas', key: 'empresas', num: true },
            { header: 'Usuarios', key: 'usuarios', num: true },
            { header: 'Estado', render: (o) => C.badge(o.status, o.status === 'activa' ? 'ok' : 'bad') },
            { header: '', render: (o) => `<button class="btn sm" data-org="${o.id}" data-estado="${o.status === 'activa' ? 'suspendida' : 'activa'}">${o.status === 'activa' ? 'Suspender' : 'Activar'}</button>` },
          ],
          rows: orgs,
          empty: 'Sin cuentas',
        })}
      </div></div>
      <div class="panel-block"><h4>Empresas</h4><div class="body" style="padding:0">
        ${C.table({
          columns: [
            { header: 'Razón social', render: (c) => C.esc(c.legal_name) },
            { header: 'RFC', render: (c) => `<span class="mono">${C.esc(c.rfc)}</span>` },
            { header: 'Cuenta', render: (c) => C.esc(c.org_name || '—') },
            { header: 'Usuarios', key: 'usuarios', num: true },
          ],
          rows: empresas,
          empty: 'Sin empresas',
        })}
      </div></div>
    </div>

    <div class="panel-block"><h4>Bitácora</h4><div class="body">
      <div class="filters" style="padding:0 0 10px">
        <select id="bitUser"><option value="">Todos los usuarios</option>${usuarios.map((u) => `<option value="${u.id}">${C.esc(u.email)}</option>`).join('')}</select>
        <input id="bitAction" placeholder="Acción (login, crear, estado…)" value="${C.esc(filtroBitacora.action)}">
        <label>Desde <input type="date" id="bitFrom" value="${filtroBitacora.from}"></label>
        <label>Hasta <input type="date" id="bitTo" value="${filtroBitacora.to}"></label>
        <button class="btn sm" id="bitBuscar">Filtrar</button>
      </div>
      <div id="bitTabla"></div>
    </div></div>`);

  const recargarBitacora = async () => {
    const q = new URLSearchParams();
    if (filtroBitacora.userId) q.set('userId', filtroBitacora.userId);
    if (filtroBitacora.action) q.set('action', filtroBitacora.action);
    if (filtroBitacora.from) q.set('from', filtroBitacora.from);
    if (filtroBitacora.to) q.set('to', filtroBitacora.to);
    const filas = await C.api(`/admin/audit?${q}`);
    document.getElementById('bitTabla').innerHTML = C.table({
      columns: [
        { header: 'Fecha', render: (a) => C.dtMX(a.created_at) },
        { header: 'Usuario', render: (a) => C.esc(a.email || '—') },
        { header: 'Empresa', render: (a) => (a.company_id ? `#${a.company_id}` : '<span class="muted">plataforma</span>') },
        { header: 'Entidad', render: (a) => C.esc(a.entity) },
        { header: 'Acción', render: (a) => C.badge(a.action, 'mute') },
        { header: 'IP', render: (a) => `<span class="mono">${C.esc(a.ip || '')}</span>` },
      ],
      rows: filas,
      empty: 'Sin eventos con ese filtro',
    });
  };
  await recargarBitacora();

  document.getElementById('bitBuscar').addEventListener('click', async () => {
    filtroBitacora = {
      userId: document.getElementById('bitUser').value,
      action: document.getElementById('bitAction').value,
      from: document.getElementById('bitFrom').value,
      to: document.getElementById('bitTo').value,
    };
    await recargarBitacora();
  });

  const accion = async (fn, mensaje) => {
    try {
      await fn();
      C.toast(mensaje, 'ok');
      await renderPanel();
    } catch (e) {
      C.toast(e.message, 'err');
    }
  };

  document.querySelectorAll('[data-susp]').forEach((b) =>
    b.addEventListener('click', () => accion(() => C.api(`/admin/users/${b.dataset.susp}/status`, { method: 'POST', body: { status: 'suspendido' } }), 'Usuario suspendido; sus sesiones se cerraron')),
  );
  document.querySelectorAll('[data-act]').forEach((b) =>
    b.addEventListener('click', () => accion(() => C.api(`/admin/users/${b.dataset.act}/status`, { method: 'POST', body: { status: 'activo' } }), 'Usuario reactivado')),
  );
  document.querySelectorAll('[data-kick]').forEach((b) =>
    b.addEventListener('click', () => accion(() => C.api(`/admin/users/${b.dataset.kick}/revoke-sessions`, { method: 'POST' }), 'Sesiones cerradas')),
  );
  document.querySelectorAll('[data-org]').forEach((b) =>
    b.addEventListener('click', () => accion(() => C.api(`/admin/orgs/${b.dataset.org}/status`, { method: 'POST', body: { status: b.dataset.estado } }), 'Cuenta actualizada')),
  );
  document.querySelectorAll('[data-reset]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        const r = await C.api(`/admin/users/${b.dataset.reset}/reset`, { method: 'POST' });
        C.modal({
          title: 'Enlace de restablecimiento',
          body: `<p class="muted">Válido por 2 horas y de un solo uso. Entréguelo por un canal seguro.</p>
                 <pre class="xml" style="white-space:pre-wrap">${C.esc(r.enlace)}</pre>`,
          footer: '<button class="btn" data-close>Cerrar</button>',
        });
      } catch (e) {
        C.toast(e.message, 'err');
      }
    }),
  );
  document.querySelectorAll('[data-uso]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        const r = await C.api(`/admin/usage/${b.dataset.uso}`);
        C.modal({
          title: `Uso de ${r.user.email}`,
          wide: true,
          body: `
            <div class="kv"><span>Alta</span><span>${C.dtMX(r.user.created_at)}</span></div>
            <div class="kv"><span>Último acceso</span><span>${r.user.last_login_at ? C.dtMX(r.user.last_login_at) : 'nunca'}</span></div>
            <div class="kv"><span>Sesiones activas</span><span>${r.sesionesActivas}</span></div>
            <div class="kv"><span>Almacenamiento</span><span>${(r.almacenamiento.bytes / 1024 / 1024).toFixed(2)} MB en ${r.almacenamiento.archivos} archivo(s)</span></div>
            <div class="section-title">Sesiones</div>
            ${C.table({
              columns: [
                { header: 'Dispositivo', render: (s) => C.esc(s.dispositivo) },
                { header: 'Navegador', render: (s) => C.esc(s.navegador) },
                { header: 'IP', render: (s) => `<span class="mono">${C.esc(s.ip || '')}</span>` },
                { header: 'Inicio', render: (s) => C.dtMX(s.created_at) },
                { header: 'Último uso', render: (s) => C.dtMX(s.last_seen_at) },
                { header: 'Estado', render: (s) => C.badge(s.activa ? 'activa' : 'cerrada', s.activa ? 'ok' : 'mute') },
              ],
              rows: r.sesiones,
              empty: 'Sin sesiones',
            })}
            <div class="section-title">Acciones recientes</div>
            ${C.table({
              columns: [
                { header: 'Fecha', render: (a) => C.dtMX(a.created_at) },
                { header: 'Acción', render: (a) => C.badge(a.action, 'mute') },
                { header: 'Entidad', render: (a) => C.esc(a.entity) },
              ],
              rows: r.acciones,
              empty: 'Sin acciones',
            })}`,
          footer: '<button class="btn" data-close>Cerrar</button>',
        });
      } catch (e) {
        C.toast(e.message, 'err');
      }
    }),
  );

  document.getElementById('pfInvitar').addEventListener('click', () => modalInvitacion(empresas, orgs));
  document.getElementById('pfCrearCuenta').addEventListener('click', () => modalCuenta());
  document.getElementById('pfActualizar').addEventListener('click', () => renderPanel());
}

function modalInvitacion(empresas, orgs) {
  const bg = C.modal({
    title: 'Invitar usuario',
    body: `<div class="form-grid">
      <div class="full"><label>Correo</label><input id="invEmail" type="email"></div>
      <div class="full"><label>Nombre</label><input id="invNombre"></div>
      <div><label>Cuenta</label><select id="invOrg"><option value="">—</option>${orgs.map((o) => `<option value="${o.id}">${C.esc(o.name)}</option>`).join('')}</select></div>
      <div><label>Empresa</label><select id="invEmp"><option value="">—</option>${empresas.map((c) => `<option value="${c.id}">${C.esc(c.legal_name)}</option>`).join('')}</select></div>
      <div><label>Rol</label><select id="invRol">
        <option value="consulta">Consulta</option><option value="auxiliar">Auxiliar contable</option>
        <option value="contador" selected>Contador</option><option value="revisor">Revisor</option><option value="admin">Administrador</option>
      </select></div>
      <div class="full"><label><input type="checkbox" id="invSuper" style="width:auto"> Superadministrador de plataforma</label></div>
    </div>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="invCrear">Generar invitación</button>',
  });
  document.getElementById('invCrear').addEventListener('click', async () => {
    try {
      const r = await C.api('/admin/invitations', {
        method: 'POST',
        body: {
          email: document.getElementById('invEmail').value,
          name: document.getElementById('invNombre').value,
          orgId: Number(document.getElementById('invOrg').value) || null,
          companyId: Number(document.getElementById('invEmp').value) || null,
          role: document.getElementById('invRol').value,
          isSuperadmin: document.getElementById('invSuper').checked,
        },
      });
      bg.remove();
      C.modal({
        title: 'Invitación creada',
        body: `<p class="muted">Vence en 7 días. Comparta el enlace por un canal seguro.</p>
               <pre class="xml" style="white-space:pre-wrap">${C.esc(r.enlace)}</pre>`,
        footer: '<button class="btn" data-close>Cerrar</button>',
      });
      renderPanel();
    } catch (e) {
      C.toast(e.message, 'err');
    }
  });
}

function modalCuenta() {
  const bg = C.modal({
    title: 'Nueva cuenta',
    body: `<div class="form-grid">
      <div class="full"><label>Nombre de la cuenta</label><input id="orgNombre" placeholder="DESPACHO CONTABLE"></div>
      <div class="full"><label>Tipo</label><select id="orgTipo"><option value="despacho">Despacho contable</option><option value="cliente">Cliente directo</option></select></div>
    </div>`,
    footer: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="orgCrear">Crear</button>',
  });
  document.getElementById('orgCrear').addEventListener('click', async () => {
    try {
      await C.api('/admin/orgs', { method: 'POST', body: { name: document.getElementById('orgNombre').value, kind: document.getElementById('orgTipo').value } });
      bg.remove();
      C.toast('Cuenta creada', 'ok');
      renderPanel();
    } catch (e) {
      C.toast(e.message, 'err');
    }
  });
}
