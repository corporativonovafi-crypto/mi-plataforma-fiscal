import { test, expect } from '@playwright/test';

/** Bloque 3: bóveda de accesos (guardar y ver con reautenticación) y lista 69-B. */

const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };

test('cumplimiento: guardar un acceso, verlo con contraseña y cruzar la lista 69-B', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('#nav .nav-group:has(button[data-view="cumplimiento"]) .nav-group-head');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="cumplimiento"]');
  await expect(page.locator('#content')).toContainText('Bóveda de accesos');

  // E1-a: subir el .cer ficticio y ver su semáforo.
  await page.setInputFiles('#sCer', 'test/fixtures/ficticio.cer');
  await page.click('#sSubir');
  await expect(page.locator('#content')).toContainText('DEMO010101AB1');
  await expect(page.locator('#content')).toContainText('1A058F68C5A560D29');

  // E1-d: registrar una notificación del buzón (plazo en días hábiles).
  await page.fill('#zf + input.date-mx', '02/03/2026');
  await page.fill('#za', 'SAT');
  await page.fill('#zt', 'Requerimiento');
  await page.fill('#zp', '5');
  await page.click('#zOk');
  await expect(page.locator('#content')).toContainText('Requerimiento');

  // Guardar un acceso ficticio.
  await page.click('#bvNuevo');
  await expect(page.locator('.modal')).toContainText('Nuevo acceso');
  await page.fill('#bvTitle', 'IDSE E2E');
  await page.fill('#bvUser', 'usuario.ficticio');
  await page.fill('#bvPass', 'Clave.E2E.Ficticia');
  await page.click('#bvOk');
  await expect(page.locator('#content')).toContainText('IDSE E2E');

  // Ver: pide la contraseña del usuario y la muestra.
  page.once('dialog', (d) => d.accept(SUPER.password));
  await page.click('[data-ver]');
  await expect(page.locator('#bvSecreto')).toContainText('Clave.E2E.Ficticia');

  // Cargar lista 69-B (el superadministrador ve el formulario).
  await page.fill('#efTexto', 'RFC,Nombre,Situación\nPROV010101AA1,PROVEEDOR FICTICIO SA DE CV,Definitivo');
  await page.fill('#efFecha + input.date-mx', '01/02/2026');
  await page.click('#efCargar');
  await expect(page.locator('#content')).toContainText('1 RFC en lista');

  // Atender la notificación del buzón con nota y acuse.
  await page.locator('[data-atender]').first().click();
  await page.fill('#atNota', 'Se contestó el requerimiento');
  await page.fill('#atAcuse', 'ACUSE-E2E-1');
  await page.click('#atOk');
  await expect(page.locator('#content')).toContainText('atendida');

  // Día inhábil y revocación de accesos (solo superadministrador).
  await page.fill('#diFecha', '2026-03-05');
  await page.fill('#diDesc', 'Día ficticio no laborable');
  await page.click('#diOk');
  await expect(page.locator('#content')).toContainText('Día ficticio no laborable');
  await expect(page.locator('#content')).toContainText('Revocar accesos de un usuario');
  await page.screenshot({ path: 'test-results/capturas/cumplimiento.png', fullPage: true });
});
