import { test, expect } from '@playwright/test';

/**
 * «+ Subcuenta» sobre una subcuenta real del Anexo 24 (102-01 Bancos nacionales):
 * prellena código, naturaleza y agrupador del padre, y crea 102-01-0001.
 */

test.use({ storageState: 'test-results/.auth-demo.json' });

async function irCatalogo(page) {
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  // El selector muestra «RFC · razón social»: se elige por el texto del RFC.
  const valor = await page.locator('#companySel option', { hasText: 'DESPACHO SAT FICTICIO' }).first().getAttribute('value');
  await page.selectOption('#companySel', valor);
  const head = page.locator('#nav .nav-group:has(button[data-view="catalogo"]) .nav-group-head');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="catalogo"]');
  await expect(page.locator('#viewHead h2')).toContainText('Catálogo');
}

test('«+ Subcuenta» crea 102-01-0001 con el agrupador del padre', async ({ page }) => {
  await irCatalogo(page);
  // Con el filtro de uso encendido no hay cuentas con movimientos: se apaga.
  const chk = page.locator('#chkUso');
  if (await chk.isChecked()) await chk.uncheck();
  await expect(page.locator('#accTable')).toBeVisible();

  const fila = page.locator('#accTable tbody tr', { hasText: '10201' }).first();
  await expect(fila).toBeVisible();
  await fila.locator('button[data-sub]').click();

  await expect(page.locator('#aCode')).toHaveValue('102010001');
  await expect(page.locator('#aSat')).toHaveValue('102.01');
  await expect(page.locator('#aNature')).toHaveValue('D');
  await page.fill('#aName', 'BBVA 1234');
  await page.click('#aSave');

  await expect(page.locator('#accTable')).toContainText('BBVA 1234', { timeout: 15_000 });
  await expect(page.locator('#accTable')).toContainText('102010001');
  await page.screenshot({ path: 'test-results/capturas/subcuenta-102010001.png', fullPage: false });
});
