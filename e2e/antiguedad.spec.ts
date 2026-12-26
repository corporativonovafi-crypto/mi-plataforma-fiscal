import { test, expect } from '@playwright/test';

/**
 * Punto 7 · pantalla de antigüedad de saldos. Los CFDI los siembra
 * scripts/e2e-server.js: cliente por 1,160.00 y proveedor por 580.00, ambos de
 * hoy, así que los dos caen en el tramo 0-30 días.
 */

test.use({ storageState: 'test-results/.auth-demo.json' });

test('antigüedad de saldos: el reporte abre y muestra los tramos con sus importes', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const names = await page.locator('#companySel option').allTextContents();
  const i = names.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });
  await page.click('.nav-group-head:has-text("Reportes")');
  await page.click('#nav button[data-view="antiguedad"]');
  await expect(page.locator('#viewHead')).toContainText('Antigüedad de saldos');
  const tabla = page.locator('#antBody table');
  await expect(tabla).toBeVisible();
  await expect(tabla).toContainText('CLIENTE FICTICIO SA DE CV');
  await expect(tabla).toContainText('1,160.00');
  await expect(tabla).toContainText('PROVEEDOR FICTICIO SA DE CV');
  await expect(tabla).toContainText('580.00');
  await expect(tabla).toContainText('116.00');
  await expect(tabla.locator('tfoot')).toContainText('1,856.00');
  await page.screenshot({ path: 'test-results/capturas/antiguedad.png', fullPage: true });
});
