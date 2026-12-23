import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Tests dans un vrai navigateur, sur la version de production (`npm run build` d'abord).
// En local : le Chrome déjà installé (PW_CHANNEL=msedge pour Edge). En CI : le Chromium de Playwright.
const PORT = Number(process.env.E2E_PORT) || 4310;
const baseURL = `http://localhost:${PORT}`;
const isCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  timeout: isCi ? 150_000 : 60_000, // 3D calculée par le processeur en CI
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: isCi ? 2 : 4,
  retries: isCi ? 1 : 0,
  forbidOnly: isCi,
  reporter: isCi ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'fr-FR',
    viewport: { width: 1440, height: 900 },
    channel: isCi ? undefined : process.env.PW_CHANNEL || 'chrome',
    // En CI, WebGL logiciel : ces machines n'ont pas de carte graphique. En local, celle du poste (bien plus rapide).
    launchOptions: { args: isCi ? ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] : [] },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node server.ts',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      NODE_ENV: 'production',
      // Stockage de test, jamais la base du projet, même si un fichier .env est présent.
      UPSTASH_REDIS_REST_URL: '',
      UPSTASH_REDIS_REST_TOKEN: '',
      DATABASE_URL: '',
      DATA_FILE: path.resolve('test-results', 'e2e-kv.json'),
      DATA_FILE_DURABLE: '1', // active la synchronisation des projets, comme en production
    },
  },
});
