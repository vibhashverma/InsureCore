import { defineConfig } from '@playwright/test';

// E2E runs against a RUNNING stack (see docs/deployment/local-setup-windows.md). It is not mocked.
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: process.env.E2E_BASE_URL ? 20_000 : 5_000 }, // remote targets add network latency
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['json', { outputFile: '../../evidence/assessment-01-frontend/e2e-results.json' }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3100', trace: 'retain-on-failure', viewport: { width: 1366, height: 800 } },
});
