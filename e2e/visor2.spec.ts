import { test, expect } from '@playwright/test';

/** Bloque 2 · visor de CFDI: selector de columnas guardado y Excel completo. */

test.use({ storageState: 'test-results/.auth-demo.json' });

test('visor de CFDI: elegir columnas se recuerda y el Excel completo se descarga', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const names = await page.locator('#companySel option').allTextContents();
  const i = names.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });
  await page.click('.nav-group-head:has-text("Documentos")');
  await page.click('#nav button[data-view="cfdi"]');
  await expect(page.locator('#cfdiTable table')).toBeVisible();
  // Selector de columnas: quitar RFC y guardar.
  await page.click('#cfdiCols');
  await expect(page.locator('.modal')).toContainText('Columnas del visor');
  await page.uncheck('.col-chk[value="rfc"]');
  await page.click('#colOk');
  await expect(page.locator('#cfdiTable thead')).not.toContainText('RFC');
  // Al recargar la vista se conserva la preferencia.
  await page.reload();
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  if (i >= 0) await page.selectOption('#companySel', { index: i });
  await page.click('.nav-group-head:has-text("Documentos")');
  await page.click('#nav button[data-view="cfdi"]');
  await expect(page.locator('#cfdiTable table')).toBeVisible();
  await expect(page.locator('#cfdiTable thead')).not.toContainText('RFC');
  // Excel completo: se dispara la descarga.
  const [descarga] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.click('#cfdiXls'),
  ]);
  expect(descarga.suggestedFilename()).toBe('cfdi_completo.xlsx');
  await page.screenshot({ path: 'test-results/capturas/visor2.png', fullPage: true });
});
