import { test as setup, expect } from '@playwright/test';

/**
 * Inicia sesión una sola vez y guarda las cookies. Sin esto, cada prueba hace
 * su propio login y el límite de intentos (8 por minuto) bloquea la corrida.
 */
setup('sesión de demostración', async ({ page }) => {
  await page.goto('/');
  await page.fill('#email', 'demo@plataforma.mx');
  await page.fill('#password', 'Demo.Contable.2026');
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  await page.context().storageState({ path: 'test-results/.auth-demo.json' });
});
