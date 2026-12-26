import { test, expect } from '@playwright/test';

/** Cartera: asistente «Agregar RFC», selector rápido, archivar y eliminar. */

const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };
// RFC ficticio distinto en cada corrida: la base E2E puede conservar la anterior.
const RFC = `FICT010101${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

test('cartera: agregar RFC con el asistente, cambiar de RFC y archivar/reactivar', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });

  const head = page.locator('#nav .nav-group:has(button[data-view="clientes"]) .nav-group-head').first();
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="clientes"]');
  await expect(page.locator('#content')).toContainText('DEMO010101AB1');

  // Asistente: datos → catálogo → ejercicio.
  await page.click('#cliNuevo');
  // Se llena desde el PDF ficticio de la Constancia y luego se corrige el RFC a uno nuevo.
  await page.setInputFiles('#wzCsf', 'test/fixtures/csf-ficticia.pdf');
  await expect(page.locator('#wzRfc')).toHaveValue('DEMO010101AB1');
  await expect(page.locator('#wzNombre')).toHaveValue('EMPRESA DEMO FICTICIA SA DE CV');
  await expect(page.locator('#wzRegimen')).toHaveValue('601');
  await expect(page.locator('#wzCp')).toHaveValue('06000');
  await page.fill('#wzRfc', RFC);
  await page.fill('#wzNombre', 'CLIENTE PRUEBA FICTICIA, S.A. DE C.V.');
  await page.selectOption('#wzRegimen', '601');
  await page.fill('#wzCp', '06000');
  await page.click('#wzSig');
  await page.selectOption('#wzCat', 'base');
  await page.click('#wzSig2');
  await page.click('#wzCrear');
  await expect(page.locator('#wzBody')).toContainText('RFC creado');
  await page.click('#wzFin');
  await expect(page.locator('#content')).toContainText(RFC);
  await expect(page.locator('#content')).toContainText('CLIENTE PRUEBA FICTICIA');

  // Cambio rápido de RFC con el buscador del encabezado.
  await page.fill('#companySearch', 'FICT');
  const valor = await page.locator('#companySel option', { hasText: RFC }).first().getAttribute('value');
  await page.selectOption('#companySel', valor);
  await expect(page.locator('#rfcTag')).toHaveText(RFC);

  // Sigue en la cartera, ahora del RFC nuevo: se archiva y se reactiva.
  await expect(page.locator('#viewHead')).toContainText('Mis clientes');
  const fila = page.locator('#content tr', { hasText: RFC });
  await fila.locator('[data-archivar]').click();
  await expect(page.locator('#content')).not.toContainText(RFC);
  await page.selectOption('#cliArchivados', '1');
  await page.locator('#content tr', { hasText: RFC }).locator('[data-reactivar]').click();
  await page.selectOption('#cliArchivados', '0');
  await expect(page.locator('#content tr', { hasText: RFC })).toBeVisible();
  await page.screenshot({ path: 'test-results/capturas/clientes.png', fullPage: true });
});

test('cartera: eliminar definitivamente pide el RFC, respalda y se puede cancelar', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('#nav .nav-group:has(button[data-view="clientes"]) .nav-group-head').first();
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="clientes"]');
  const fila = page.locator('#content tr', { hasText: RFC });
  await fila.locator('[data-eliminar]').click();
  // Con el RFC mal escrito no avanza.
  await page.fill('#elRfc', 'NO');
  await page.click('#elOk');
  await expect(page.locator('.modal')).toBeVisible();
  await page.fill('#elRfc', RFC);
  await page.click('#elOk');
  // El RFC sale de la lista activa y aparece con «Incluir» archivados.
  await page.selectOption('#cliArchivados', '1');
  await expect(page.locator('#content')).toContainText('eliminación');
  // Se cancela dentro de los 30 días.
  await page.locator('#content tr', { hasText: RFC }).locator('[data-cancelar]').click();
  await page.selectOption('#cliArchivados', '0');
  await expect(page.locator('#content tr', { hasText: RFC })).toBeVisible();
});
