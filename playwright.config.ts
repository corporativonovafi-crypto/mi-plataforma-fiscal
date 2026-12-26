import { defineConfig, devices } from '@playwright/test';

/**
 * Configuración de extremo a extremo.
 *
 * Levanta la aplicación con una base PostgreSQL (o SQLite si no hay
 * DATABASE_URL) sembrada con la empresa FICTICIA, y guarda capturas de cada
 * vista en test-results/capturas/.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:3100',
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /sesion\.setup\.ts/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'node scripts/e2e-server.js',
        url: 'http://127.0.0.1:3100/healthz',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: { PORT: '3100', SEED_DEMO: '1', E2E_SUPER_PASS: 'Super.Ficticio.2026' },
      },
});
