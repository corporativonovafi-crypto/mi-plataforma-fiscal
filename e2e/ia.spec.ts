import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

/**
 * D — Pantallas de IA: carga de leyes del superadministrador y asesoría fiscal
 * con citas. Datos FICTICIOS. El superadministrador lo crea
 * scripts/e2e-server.js y sólo existe en las pruebas.
 */

const CAPTURAS = 'test-results/capturas';
const SUPER = { email: 'super@ficticio.mx', password: 'Super.Ficticio.2026' };

const FRAGMENTO = [
  'Artículo 1o.- Están obligados al pago del impuesto establecido en esta Ley, las personas físicas y las morales que realicen los actos o actividades siguientes: enajenen bienes, presten servicios independientes, otorguen el uso o goce temporal de bienes e importen bienes o servicios.',
  'Artículo 1o.-A.- Las personas morales que presten servicios independientes a residentes en el extranjero estarán obligadas al pago del impuesto en los términos del artículo 5o. de esta Ley.',
  'Artículo 1o.-B.- Cuando se pague efectivamente el impuesto que corresponda a la importación de bienes tangibles, se considerará que el impuesto fue efectivamente cobrado en el momento en que se realice el pago, en los términos del artículo 18-J de esta Ley.',
  'Transitorios',
  'Artículo Primero. Esta Ley entrará en vigor el 1 de enero de 1980.',
].join('\n');

async function captura(page: Page, nombre: string) {
  fs.mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
}

/**
 * La plataforma sustituye input[type=date] por un campo visible con máscara
 * DD/MM/AAAA; el input original queda oculto y guarda el valor ISO.
 */
async function fecha(page: Page, id: string, valorDDMMAAAA: string) {
  await page.fill(`#${id} + input.date-mx`, valorDDMMAAAA);
}

async function ir(page: Page, id: string) {
  const head = page.locator(`#nav .nav-group:has(button[data-view="${id}"]) .nav-group-head`);
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await page.click(`#nav button[data-view="${id}"]`);
}

test.beforeEach(async ({ page }) => {
  await page.context().clearCookies();
  await page.goto('/');
  await page.fill('#email', SUPER.email);
  await page.fill('#password', SUPER.password);
  await page.click('button[type=submit]');
  await expect(page.locator('.shell')).toBeVisible({ timeout: 20_000 });
});

test('D: el superadministrador carga una ley y la ve listada con su fecha', async ({ page }) => {
  await ir(page, 'leyes');
  await expect(page.locator('#viewHead')).toContainText('Leyes fiscales');

  await page.fill('#leyClave', 'LIVA');
  await page.fill('#leyFuente', 'Cámara de Diputados');
  await fecha(page, 'leyPublicado', '01/01/2024');
  await page.fill('#leyTexto', FRAGMENTO);
  await page.click('#leySubir');

  await expect(page.locator('#leyEstado')).toContainText('LIVA', { timeout: 20_000 });
  await expect(page.locator('#content table.tbl tbody tr', { hasText: 'LIVA' })).toContainText('2024-01-01');
  await expect(page.locator('#content table.tbl tbody tr', { hasText: 'LIVA' })).toContainText('4');
  await captura(page, 'd-leyes-cargadas');
});

test('D: la asesoría fiscal responde con fundamento citado y aviso', async ({ page }) => {
  // La ley se carga por la pantalla para no depender del orden de las pruebas.
  await ir(page, 'leyes');
  await page.fill('#leyClave', 'LIVA');
  await fecha(page, 'leyPublicado', '01/01/2024');
  await page.fill('#leyTexto', FRAGMENTO);
  await page.click('#leySubir');
  await expect(page.locator('#leyEstado')).toContainText('LIVA', { timeout: 20_000 });

  await ir(page, 'ia');
  await page.click('#iaModeFiscal');
  await page.fill('#fiscalInput', '¿Cuándo se considera efectivamente cobrado el IVA en la importación?');
  await page.click('#fiscalSend');

  const respuesta = page.locator('#fiscalLog');
  await expect(respuesta).toContainText('Fundamento:', { timeout: 20_000 });
  await expect(respuesta).toContainText('LIVA-1O-B');
  await expect(respuesta).toContainText('Publicación');
  // El aviso obligatorio va en cada respuesta.
  await expect(respuesta).toContainText('Orientación generada por IA');
  await captura(page, 'd-asesoria-fiscal');
});

test('D: sin fundamento cargado la pantalla muestra que no lo tiene', async ({ page }) => {
  await ir(page, 'ia');
  await page.click('#iaModeFiscal');
  await page.fill('#fiscalInput', '¿Cuánto se paga por el impuesto a los videojuegos en Marte?');
  await page.click('#fiscalSend');
  await expect(page.locator('#fiscalLog')).toContainText('fundamento', { timeout: 20_000 });
});
