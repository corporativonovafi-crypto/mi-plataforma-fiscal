import { test, expect } from '@playwright/test';

/** Visor de CFDI: árbol, filtros de columna, vista guardada, edición en masa y exportación. */

test.use({ storageState: 'test-results/.auth-demo.json' });

test('visor: árbol, filtro por columna, vista guardada, referencia en 2 filas y exportar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const names = await page.locator('#companySel option').allTextContents();
  const i = names.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });
  await page.click('.nav-group-head:has-text("Documentos")');
  await page.click('#nav button[data-view="visor"]');
  await expect(page.locator('#vTree')).toContainText('XML Recibidos');
  await expect(page.locator('#vTree')).toContainText('XML Emitidos');
  await expect(page.locator('#vTree .tree-branch', { hasText: 'Facturas' }).first().locator('.badge')).toContainText('2');
  // Rama: recibidas → 2 facturas.
  await page.click('#vTree .tree-branch[data-lado="recibidos"][data-rama="facturas"]');
  await expect(page.locator('#vGrid tbody tr')).toHaveCount(2);
  // Filtro por renglón de encabezado (RFC emisor).
  await page.fill('#vGrid .vfilter[data-col="rfc_emisor"]', 'PROV020202BB2');
  await page.press('#vGrid .vfilter[data-col="rfc_emisor"]', 'Enter');
  await expect(page.locator('#vGrid tbody tr')).toHaveCount(1);
  await page.click('#vLimpiar');
  await expect(page.locator('#vGrid tbody tr')).toHaveCount(2);
  // Guardar vista con nombre.
  page.once('dialog', (d) => d.accept('Revisión mensual'));
  await page.click('#vGuardar');
  await expect(page.locator('#toasts')).toContainText('Vista guardada');
  // Selección múltiple y edición de Observaciones con clic derecho.
  const filas = page.locator('#vGrid tbody tr');
  await filas.nth(0).click();
  await filas.nth(1).click({ modifiers: ['Control'] });
  await filas.nth(1).click({ button: 'right' });
  await expect(page.locator('#vMenu')).toContainText('Observaciones');
  page.once('dialog', (d) => d.accept('OBS-E2E-VISOR'));
  await page.click('#vMenu .ctx-item:has-text("Observaciones")');
  await expect(page.locator('#vGrid')).toContainText('OBS-E2E-VISOR');
  // Vista preliminar del CFDI seleccionado (sin generar PDF).
  await page.click('#vPreliminar');
  await expect(page.locator('.modal')).toContainText('Vista preliminar del CFDI');
  await expect(page.locator('.modal')).toContainText('Total');
  await page.click('.modal [data-close]');
  // Exportar la vista actual.
  const [descarga] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.click('#vExportar')]);
  expect(descarga.suggestedFilename()).toBe('cfdi_completo.xlsx');
  await page.screenshot({ path: 'test-results/capturas/visor.png', fullPage: true });
});
