// Browser tests for the simulator (docs/sim) and the maintenance editor (docs/editor).
// Local: cd tests && npm ci && npx playwright install chromium && npm test
// Against the live site: BASE_URL=https://hwang9170.github.io/radr-sim/ npm test -- sim.spec.js
import { defineConfig } from '@playwright/test';

const live = !!process.env.BASE_URL;
const base = process.env.BASE_URL || 'http://localhost:4173/';
// software WebGL in CI is slow: run the simulator in its low-quality mode (same setting as the in-app 화질 button)
const lowQuality = { cookies: [], origins: [{ origin: new URL(base).origin, localStorage: [{ name: 'radr.q', value: '"low"' }] }] };
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.js/,
  timeout: 180_000,
  workers: process.env.CI ? 1 : 2,
  fullyParallel: true, // tests are independent; lets CI split the suite evenly (--shard)
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: base,
    storageState: lowQuality,
    viewport: { width: 1440, height: 880 },
    launchOptions: { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: live ? undefined : { command: 'node server.mjs 4173', url: 'http://localhost:4173/sim/', reuseExistingServer: true }
});
