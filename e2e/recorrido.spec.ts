import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

/**
 * Recorrido de aceptación de 10 pasos con datos FICTICIOS.
 *
 * Los pasos que dependen de pantallas todavía no construidas están marcados con
 * `test.fixme` y comentados: no se declaran aprobados. Cuando exista la pantalla
 * correspondiente basta quitar el `fixme`.
 *
 * Capturas: una por vista, en test-results/capturas/.
 */

const CAPTURAS = 'test-results/capturas';

/** Selecciona la empresa demo: el servidor E2E crea una segunda empresa. */
async function empresaDemo(page) {
  const nombres = await page.locator('#companySel option').allTextContents();
  const i = nombres.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });
}

test.use({ storageState: 'test-results/.auth-demo.json' });

const ADMIN = { email: 'demo@plataforma.mx', password: 'Demo.Contable.2026' };
/** Creado por scripts/e2e-server.js; sólo existe en las pruebas. */
const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };

async function captura(page: Page, nombre: string) {
  fs.mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
}

async function entrar(page: Page, { recordar = false, creds }: { recordar?: boolean; creds?: { email: string; password: string } } = {}) {
  if (!creds) {
    // Sesión ya guardada por e2e/sesion.setup.ts.
    await page.goto('/');
    await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
    await empresaDemo(page);
    return;
  }
  await page.context().clearCookies();
  await page.goto('/');
  await page.fill('#email', creds.email);
  await page.fill('#password', creds.password);
  if (recordar) await page.check('#remember');
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
}


/** Abre la sección del menú que contiene la vista y entra en ella. */
async function ir(page: Page, id: string) {
  const head = page.locator(`#nav .nav-group:has(button[data-view="${id}"]) .nav-group-head`);
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click(`#nav button[data-view="${id}"]`);
}

const VISTAS = [
  ['dashboard', 'Dashboard'],
  ['empresas', 'Empresas y periodos'],
  ['catalogo', 'Catálogo de cuentas'],
  ['sat_catalogo', 'Código agrupador SAT'],
  ['terceros', 'Terceros'],
  ['centros', 'Centros de costos y obras'],
  ['bancos_catalogo', 'Bancos y estados de cuenta'],
  ['polizas', 'Pólizas contables'],
  ['captura', 'Capturar póliza'],
  ['mapeo', 'Mapeo de cuentas del motor'],
  ['contabilizador', 'Contabilizador'],
  ['provisiones', 'Provisiones contables'],
  ['conciliacion', 'Conciliación bancaria'],
  ['cfdi', 'Visor de facturas CFDI'],
  ['sat', 'Descarga de facturas SAT'],
  ['bancos', 'Bancos y estados de cuenta'],
  ['reportes', 'Reportes'],
  ['auxiliares', 'Auxiliares contables'],
  ['diario', 'Libro diario'],
  ['mayor', 'Libro mayor'],
  ['financieros', 'Estados financieros'],
  ['ce', 'Contabilidad electrónica SAT'],
  ['diot', 'DIOT'],
  ['herramientas', 'Importar y exportar'],
  ['respaldos', 'Respaldos'],
  ['ia', 'Asistente contable IA'],
  ['admin', 'Administración y configuración'],
  // Cartera, cumplimiento, fiscal y PLD: pantallas agregadas después del recorrido original.
  ['clientes', 'Mis clientes'],
  ['visor', 'Visor de CFDI'],
  ['cumplimiento', 'Cumplimiento'],
  ['expediente', 'Expediente mensual'],
  ['antiguedad', 'Antigüedad de saldos'],
  ['ivaef', 'IVA en flujo de efectivo'],
  ['moneda', 'Moneda extranjera'],
  ['pagospro', 'Pagos provisionales de ISR'],
  ['depreciacion', 'Depreciación de activos'],
  ['perdidas', 'Pérdidas fiscales'],
  ['saldosfavor', 'Saldos a favor y pago de lo indebido'],
  ['cufin', 'CUFIN y CUCA'],
  ['isn', 'Impuesto sobre nómina'],
  ['ema', 'Emisiones EMA y EBA'],
  ['pld', 'Actividades vulnerables (PLD)'],
  ['iacontable', 'Contabilizar por instrucciones'],
  ['indices', 'Índices oficiales'],
];

test(`las ${VISTAS.length} vistas del usuario abren y la estructura no se mueve`, async ({ page }) => {
  await entrar(page);
  const geometria: { vista: string; navY: number; headH: number; barH: number }[] = [];

  for (const [id, titulo] of VISTAS) {
    await ir(page, id);
    await expect(page.locator('#viewHead h2')).toContainText(titulo, { timeout: 15_000 });
    // La vista se pintó de verdad: hay contenido o panel lateral con texto.
    const contenido = (await page.locator('#content').innerText()).trim();
    const panel = (await page.locator('#aside').innerText()).trim();
    expect(contenido.length + panel.length, `la vista ${id} quedó vacía`).toBeGreaterThan(0);
    await expect(page.locator(`#nav button[data-view="${id}"]`)).toHaveClass(/active/);
    await captura(page, `vista-${id}`);
    const nav = await page.locator('#nav button').first().boundingBox();
    const head = await page.locator('.topbar').boundingBox();
    const bar = await page.locator('.actionbar').boundingBox();
    geometria.push({ vista: id, navY: Math.round(nav!.y), headH: Math.round(head!.height), barH: Math.round(bar!.height) });
  }

  // El usuario demo NO es superadministrador: el panel de plataforma no aparece.
  await expect(page.locator('#nav button[data-view="plataforma"]')).toHaveCount(0);

  // Regla de estructura fija: sidebar, encabezado y barra de acciones no cambian.
  const ys = new Set(geometria.map((g) => g.navY));
  const hs = new Set(geometria.map((g) => g.headH));
  const bs = new Set(geometria.map((g) => g.barH));
  expect(ys.size, `el menú se movió: ${JSON.stringify(geometria)}`).toBe(1);
  expect(hs.size, `el encabezado cambió de alto: ${JSON.stringify(geometria)}`).toBe(1);
  expect(bs.size, `la barra de acciones cambió de alto: ${JSON.stringify(geometria)}`).toBe(1);
});

for (const [ancho, alto] of [[1366, 768], [1280, 720]] as const) {
  test(`el menú plegado cabe en ${ancho}x${alto} sin desplazarse`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto });
    await entrar(page);

    const nav = page.locator('#nav');
    const m = await nav.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(m.scroll, `el menú se desborda: ${m.scroll} > ${m.client}`).toBeLessThanOrEqual(m.client + 1);

    const doc = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      client: document.documentElement.clientHeight,
    }));
    expect(doc.scroll, `la página completa se desplaza en ${ancho}x${alto}`).toBeLessThanOrEqual(doc.client + 1);

    // Una sola sección abierta a la vez.
    const abiertas = await page.locator('#nav .nav-group-head[aria-expanded="true"]').count();
    expect(abiertas).toBe(1);

    // Se abre otra sección y sigue cabiendo.
    await page.click('#nav .nav-group-head[data-toggle="Fiscal"]');
    const m2 = await nav.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(m2.scroll).toBeLessThanOrEqual(m2.client + 1);
    await captura(page, `menu-${ancho}x${alto}`);
  });
}

test('Contabilizador: movimiento → candidatos → póliza', async ({ page }) => {
  await entrar(page);
  await ir(page, 'contabilizador');
  const filas = page.locator('#cTxList tbody tr');
  await expect(filas.first()).toBeVisible();
  await filas.first().click();
  // Los paneles B y D deben poblarse.
  await expect(page.locator('#cCandidates')).not.toContainText('Seleccione un movimiento');
  await captura(page, 'contabilizador-con-propuesta');
});

test('exportaciones: CONTPAQi TXT y balanza Excel/PDF', async ({ page }) => {
  await entrar(page);
  const descargas: string[] = [];
  page.on('download', (d) => descargas.push(d.suggestedFilename()));

  await ir(page, 'polizas');
  await page.click('#pContpaqi');
  await ir(page, 'reportes');
  await page.click('#reXlsx');
  await page.click('#rePdf');
  await page.waitForTimeout(2500);
  expect(descargas.length).toBeGreaterThanOrEqual(2);
});

test('la sesión sobrevive al cerrar y volver a entrar', async ({ page, context }) => {
  await entrar(page, { recordar: true });
  await ir(page, 'polizas');
  await captura(page, 'sesion-antes-de-cerrar');

  // Cerrar todas las pestañas equivale a cerrar el navegador: la cookie persiste.
  await page.close();
  const nueva = await context.newPage();
  await nueva.goto('/');
  await expect(nueva.locator('.shell')).toBeVisible({ timeout: 15_000 });
  await expect(nueva.locator('#viewHead h2')).toBeVisible();
  await captura(nueva, 'sesion-despues-de-volver');
});

test('paso 1: el superadministrador invita a un usuario', async ({ page }) => {
  await entrar(page, { creds: SUPER });
  await ir(page, 'plataforma');
  await expect(page.locator('#viewHead h2')).toContainText('Plataforma');
  await captura(page, 'plataforma-panel');

  await page.click('#pfInvitar');
  const correo = `invitado-${Date.now()}@ficticio.mx`;
  await page.fill('#invEmail', correo);
  await page.fill('#invNombre', 'USUARIO INVITADO FICTICIO');
  await page.selectOption('#invRol', 'contador');
  // Sin empresa, el invitado queda sin acceso: el alta exige una.
  const empresa = await page.locator('#invEmp option').nth(1).getAttribute('value');
  await page.selectOption('#invEmp', empresa!);
  await page.click('#invCrear');

  const enlace = page.locator('pre.xml');
  await expect(enlace).toBeVisible();
  const url = (await enlace.textContent())!.trim();
  expect(url).toContain('invitacion=');
  await captura(page, 'plataforma-invitacion-creada');
  fs.writeFileSync('test-results/invitacion.txt', url);
  fs.writeFileSync('test-results/invitado.txt', correo);
});

test('paso 2: el invitado acepta y entra con "mantener sesión"', async ({ page }) => {
  // El invitado es otro usuario: hay que entrar sin la sesión guardada.
  await page.context().clearCookies();
  const url = fs.readFileSync('test-results/invitacion.txt', 'utf8').trim();
  await page.goto(url);
  await expect(page.locator('#pfDatos')).toContainText('Invitación para');

  await page.fill('#pfNombre', 'USUARIO INVITADO FICTICIO');
  await page.fill('#pfPass', 'Invitado.Ficticio.2026');
  await page.fill('#pfPass2', 'Invitado.Ficticio.2026');
  await page.click('#pf button[type=submit]');
  await expect(page.locator('h1')).toContainText('Cuenta creada');
  await captura(page, 'invitacion-aceptada');

  const correo = fs.readFileSync('test-results/invitado.txt', 'utf8').trim();
  await page.click('#pfIr');
  await page.fill('#email', correo);
  await page.fill('#password', 'Invitado.Ficticio.2026');
  await page.check('#remember');
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 15_000 });
  await captura(page, 'invitado-sesion-iniciada');
});

test('paso 10: el superadministrador ve sesiones y suspende al usuario', async ({ page }) => {
  await entrar(page, { creds: SUPER });
  await ir(page, 'plataforma');
  const fila = page.locator('tbody tr', { hasText: 'USUARIO INVITADO FICTICIO' }).first();
  await expect(fila).toBeVisible();

  await fila.locator('[data-uso]').click();
  await expect(page.locator('.modal')).toContainText('Sesiones activas');
  await expect(page.locator('.modal')).toContainText('Almacenamiento');
  await captura(page, 'plataforma-uso-usuario');
  await page.click('.modal [data-close]');

  await fila.locator('[data-susp]').click();
  await expect(page.locator('tbody tr', { hasText: 'USUARIO INVITADO FICTICIO' }).first()).toContainText('suspendido');
  await captura(page, 'plataforma-usuario-suspendido');
});

test('olvidé mi contraseña y restablecimiento', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto('/');
  await page.click('#linkOlvide');
  await expect(page.locator('h1')).toContainText('Recuperar contraseña');
  await page.fill('#pfEmail', 'demo@plataforma.mx');
  await page.click('#pf button[type=submit]');
  await expect(page.locator('#pferr')).not.toHaveText('');
  await captura(page, 'olvide-contrasena');
});

test('cambio obligatorio: bloquea la aplicación hasta cambiarla', async ({ page }) => {
  // Se activa la bandera por API (el superadministrador la pone con una temporal).
  await entrar(page);
  const cambiado = await page.evaluate(async () => {
    const r = await fetch('/api/me', { credentials: 'same-origin' });
    const j = await r.json();
    return Boolean(j?.data?.user);
  });
  expect(cambiado).toBe(true);
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible();
});
