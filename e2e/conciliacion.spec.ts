import { test, expect } from '@playwright/test';

/**
 * E2 · Conciliación bancaria: la pantalla propone y el contador ACEPTA.
 * El estado de cuenta lo siembra scripts/e2e-server.js con dos movimientos que
 * corresponden a los CFDI ficticios de la empresa demo.
 */

test.use({ storageState: 'test-results/.auth-demo.json' });

test('conciliación: la pantalla propone y aceptar amarra el movimiento con la factura', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });

  const names = await page.locator('#companySel option').allTextContents();
  const i = names.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });

  const head = page.locator('#nav .nav-group:has(button[data-view="bancos"]) .nav-group-head');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click('#nav button[data-view="bancos"]');

  await expect(page.locator('#btnConciliar')).toBeVisible();
  await page.click('#btnConciliar');

  // El modal muestra el aviso de papel de trabajo y las propuestas con su nivel.
  const modal = page.locator('.modal-bg').first();
  await expect(modal).toContainText('Papel de trabajo', { timeout: 20_000 });
  await expect(modal).toContainText(/1:1/);
  await expect(modal).toContainText(/alta|media/);
  await expect(modal).toContainText('E2E-EMITIDO-0001');

  await page.screenshot({ path: 'test-results/capturas/conciliacion-propuestas.png' });

  // Aceptar la propuesta del cobro (la primera con botón Aceptar).
  const aceptar = modal.locator('button:has-text("Aceptar")').first();
  await aceptar.click();

  // La pantalla se recalcula: el cobro ya no se propone (quedó asociado) y
  // sigue apareciendo el pago al proveedor.
  await expect(page.locator('.modal-bg').first()).toContainText('E2E-RECIBIDO-0001', { timeout: 20_000 });
  await expect(page.locator('.modal-bg').first()).not.toContainText('E2E-EMITIDO-0001');

  // Y quedó confirmado de verdad: el movimiento ya no está pendiente.
  const sesion = await page.evaluate(async () => {
    const me = await (await fetch('/api/me')).json();
    const empresa = me.data.companies.find((c) => /DEMO/i.test(c.legal_name || ''));
    const r = await fetch(`/api/c/${empresa.id}/transactions?limit=100`);
    const j = await r.json();
    return (j.data.rows || []).filter((t) => t.statement_id && t.matched_amount > 0).length;
  });
  expect(sesion).toBeGreaterThanOrEqual(1);
});
