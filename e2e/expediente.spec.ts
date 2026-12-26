import { test, expect } from '@playwright/test';

/** Bloque 3: expediente mensual (CSF y opiniones), enlaces SAT y Fonacot. */

const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };

test('expediente: CSF del mes, alertas, enlace editable y crédito Fonacot', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const head = page.locator('#nav .nav-group:has(button[data-view="expediente"]) .nav-group-head').first();
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="expediente"]');
  await expect(page.locator('#content')).toContainText('Expediente de');

  // Registrar la CSF del mes en curso (incompleto: faltan las tres opiniones).
  await page.fill('#xdFecha + input.date-mx', '08/01/2026');
  await page.fill('#xdRegimen', '601 · General de Ley Personas Morales');
  await page.fill('#xdDom', 'Calle Ficticia 1, Centro');
  await page.click('#xdOk');
  await expect(page.locator('#content')).toContainText('601 · General de Ley Personas Morales');
  await expect(page.locator('#content')).toContainText('Faltan:');

  // Guardar la opinión SAT negativa: dispara la alerta.
  await page.selectOption('#xdTipo', 'opinion_sat');
  await page.selectOption('#xdRes', 'negativa');
  await page.click('#xdOk');
  await expect(page.locator('#content')).toContainText('Opinión negativa en: opinion_sat');

  // Editar un enlace del SAT.
  await page.locator('[data-ed="buzon"]').click();
  await page.fill('#enU', 'https://www.sat.gob.mx/buzon-e2e');
  await page.click('#enOk');
  await expect(page.locator('#content')).toContainText('buzon-e2e');

  // Crédito Fonacot con descuento mayor al saldo → aviso.
  await page.fill('#foTrab', 'TRABAJADOR E2E FICTICIO');
  await page.fill('#foNum', 'FON-E2E');
  await page.fill('#foDesc', '1500');
  await page.fill('#foSaldo', '900');
  await page.click('#foOk');
  await expect(page.locator('#content')).toContainText('TRABAJADOR E2E FICTICIO');
  await expect(page.locator('#content')).toContainText('supera el saldo');
  await page.screenshot({ path: 'test-results/capturas/expediente.png', fullPage: true });
});
