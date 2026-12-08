import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests.
 *
 * By default they run against the UI in mock mode (MSW in the browser, no backend):
 *   npm run e2e
 * Point them at a running stack (frontend + Django + Redis) to also run the
 * two-browser real-time test, which needs a shared server:
 *   E2E_BASE_URL=http://localhost:5173 npm run e2e
 */
const external = process.env.E2E_BASE_URL;
const PORT = 5174;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec/ },
  ],
  webServer: external
    ? undefined
    : {
        command: `npx vite --mode mock --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
