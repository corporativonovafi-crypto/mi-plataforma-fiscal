import { test, expect } from '@playwright/test';

/**
 * Cierre del ejercicio desde la pantalla: vista previa, aviso de papel de
 * trabajo y cierre real. La prueba REABRE al final para no dejar los trece
 * periodos bloqueados a las pruebas que corren después en la misma base.
 */
test.use({ storageState: 'test-results/.auth-demo.json' });

test('cierre del ejercicio: vista previa y aviso de papel de trabajo', async ({ page }) => {
  page.on('dialog', (d) => d.accept('2026'));
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  const names = await page.locator('#companySel option').allTextContents();
  const i = names.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });

  // Otras pruebas de la corrida dejan pólizas en borrador dentro de 2026 y la
  // validación del cierre las reporta (con razón). Se contabilizan con la API
  // de la propia aplicación antes de abrir el asistente.
  const cerrados = await page.evaluate(async () => {
    const sesion = await (await fetch('/api/me')).json();
    const csrf = sesion.data.csrf;
    const empresa = sesion.data.companies.find((c) => /DEMO/i.test(c.legal_name || ''));
    const cab = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf };
    const lista = await (await fetch(`/api/c/${empresa.id}/polizas?status=borrador&from=2026-01-01&to=2026-12-31&limit=200`)).json();
    let n = 0;
    for (const p of lista.data.rows || []) {
      const r = await fetch(`/api/c/${empresa.id}/polizas/${p.id}/status`, { method: 'POST', headers: cab, body: JSON.stringify({ status: 'contabilizada' }) });
      if (r.ok) n += 1;
    }
    return n;
  });
  expect(cerrados).toBeGreaterThanOrEqual(0);

  const head = page.locator('#nav .nav-group:has(button[data-view="empresas"]) .nav-group-head');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="empresas"]');
  await page.click('#btnCierre');

  await expect(page.locator('.badge.warn').first()).toContainText('Papel de trabajo');
  await expect(page.getByText('Vista previa de la póliza de cierre')).toBeVisible();
  await page.screenshot({ path: 'test-results/capturas/cierre-ejercicio.png' });

  // Cierra de verdad (el modal confirma antes de escribir).
  await page.click('#btnCerrarEj');
  await page.click('#okHtml');
  await expect(page.locator('.modal-bg')).toHaveCount(0, { timeout: 20_000 });

  // Y se reabre: el estado de la base debe quedar como estaba.
  await page.click('#btnCierre');
  await page.fill('#motivoRea', 'Prueba de extremo a extremo: se reabre para no bloquear');
  await page.click('#btnReabrir');
  await expect(page.locator('.modal-bg')).toHaveCount(0, { timeout: 20_000 });

  await page.click('#btnRefresh');
  const fila = page.locator('tr', { hasText: 'Diciembre 2026' }).first();
  await expect(fila).toContainText('abierto', { timeout: 10_000 });
});
