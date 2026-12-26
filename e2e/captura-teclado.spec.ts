import { test, expect } from '@playwright/test';
import fs from 'node:fs';

/**
 * Captura de una póliza completa SOLO con teclado.
 * No se ha ejecutado en el entorno de desarrollo (sin navegador); corre en CI.
 */


/** Selecciona la empresa demo: el servidor E2E crea una segunda empresa. */
async function empresaDemo(page) {
  const nombres = await page.locator('#companySel option').allTextContents();
  const i = nombres.findIndex((t) => /DEMO/i.test(t));
  if (i >= 0) await page.selectOption('#companySel', { index: i });
}

test.use({ storageState: 'test-results/.auth-demo.json' });

const CAPTURAS = 'test-results/capturas';


/** Abre la sección del menú y entra en la vista. */
async function ir(page, id: string) {
  const head = page.locator(`#nav .nav-group:has(button[data-view="${id}"]) .nav-group-head`);
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click(`#nav button[data-view="${id}"]`);
}

async function entrar(page) {
  // Sesión guardada por e2e/sesion.setup.ts (un solo login por corrida).
  await page.goto('/');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
  await empresaDemo(page);
}

test('póliza de diario capturada con Tab, Enter, F2 y Ctrl+S', async ({ page }) => {
  await entrar(page);
  await ir(page, 'captura');
  await expect(page.locator('#capTabla')).toBeVisible();

  // Concepto desde el teclado.
  await page.click('#capConcepto');
  await page.keyboard.type('POLIZA FICTICIA CAPTURADA CON TECLADO');
  await page.keyboard.press('Enter'); // salta a la primera cuenta

  // Fila 1: cuenta por F2 y navegación con flechas.
  await page.keyboard.press('F2');
  await expect(page.locator('#capBuscar')).toBeFocused(); // el modal enfoca con retardo
  await page.keyboard.type('BANCO'); // única coincidencia: 1101 BANCOS NACIONALES
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1000.00'); // cargo
  await page.keyboard.press('Enter'); // abono
  await page.keyboard.press('Enter'); // referencia
  await page.keyboard.press('Enter'); // concepto
  await page.keyboard.press('Enter'); // última columna → nueva partida

  // Fila 2: cuenta escrita directamente (coincidencia exacta).
  await page.keyboard.type('4101');
  await page.keyboard.press('Enter'); // resuelve y pasa a cargo
  await page.keyboard.press('Enter'); // cargo vacío
  await page.keyboard.type('1000.00');
  await page.keyboard.press('Enter'); // referencia
  await page.keyboard.press('Enter'); // concepto

  // Totales visibles y cuadrados.
  await expect(page.locator('#totCargos')).toHaveText('1,000.00');
  await expect(page.locator('#totAbonos')).toHaveText('1,000.00');
  await expect(page.locator('#totDif')).toHaveText('0.00');
  await expect(page.locator('#capEstado')).toContainText('Póliza cuadrada');

  fs.mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: `${CAPTURAS}/captura-teclado.png`, fullPage: true });

  await expect(page.locator('#capGuardar')).toBeEnabled();
  await page.keyboard.press('Control+s');
  await expect(page.locator('#viewHead h2')).toContainText('Pólizas');
});

test('no permite guardar descuadrada', async ({ page }) => {
  await entrar(page);
  await ir(page, 'captura');
  await page.click('#capConcepto');
  await page.keyboard.type('POLIZA DESCUADRADA');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1101');
  await page.keyboard.press('Enter');
  await page.keyboard.type('500.00'); // cargo
  await page.keyboard.press('Enter'); // abono
  await page.keyboard.press('Enter'); // referencia
  await page.keyboard.press('Enter'); // concepto
  await page.keyboard.press('Enter'); // nueva partida
  await page.keyboard.type('4101');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('400.00');

  await expect(page.locator('#totDif')).toHaveText('100.00');
  await expect(page.locator('#capGuardar')).toBeDisabled();
  await page.keyboard.press('Control+s');
  await expect(page.locator('#capTabla')).toBeVisible(); // sigue en la captura
});

test('póliza de orden sólo acepta cuentas de orden', async ({ page }) => {
  await entrar(page);
  await ir(page, 'captura');
  await page.selectOption('#capTipo', 'O');
  await page.click('#capConcepto');
  await page.keyboard.type('ORDEN FICTICIA');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1101');
  await page.keyboard.press('Enter');
  await page.keyboard.type('100.00');
  await expect(page.locator('#capEstado')).toContainText('no es de orden');
  await expect(page.locator('#capGuardar')).toBeDisabled();
});
