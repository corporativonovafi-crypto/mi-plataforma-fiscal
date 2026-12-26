import { test, expect } from '@playwright/test';

/** IA contable por instrucciones: consentimiento, propuesta en borrador y pregunta. */

const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };

test('IA por instrucciones: acepta consentimiento, propone póliza y pregunta si falta el importe', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });

  const head = page.locator('#nav .nav-group:has(button[data-view="iacontable"]) .nav-group-head').first();
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="iacontable"]');
  await expect(page.locator('#viewHead')).toContainText('Contabilizar por instrucciones');

  // Sin consentimiento no deja proponer.
  await page.fill('#iaTexto', 'pagamos renta por 25,000.00');
  await page.click('#iaOk');
  await expect(page.locator('#content')).toContainText('consentimiento');

  await page.click('#iaCons');
  await expect(page.locator('#content')).toContainText('aceptado');

  // Propuesta: queda en borrador.
  await page.fill('#iaTexto', 'pagué comisiones bancarias por 450.00');
  await page.click('#iaOk');
  await expect(page.locator('#content')).toContainText('pagué comisiones bancarias');
  await expect(page.locator('#content')).toContainText('propuesta');

  // Sin importe: pregunta en lugar de inventar.
  await page.fill('#iaTexto', 'pagamos la renta de este mes');
  await page.click('#iaOk');
  await expect(page.locator('#content')).toContainText('pregunta');

  await page.screenshot({ path: 'test-results/capturas/ia_instrucciones.png', fullPage: true });
});
