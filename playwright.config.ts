// End-to-end tests (Tooling and release tab, Tests). They run against the built kitchen-sink under
// wrangler dev, so /admin works under the exact _headers policy (Build tab, the admin CSP).
import { defineConfig, devices } from '@playwright/test';

const PORT = 8790;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: 0,
  reporter: process.env.CI === undefined ? 'list' : [['list'], ['github']],
  use: {
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The editor preview in Safari's engine, where it once failed alone (Tooling and release tab,
    // CMS preview). CI's webkit job sets E2E_WEBKIT on the public repository.
    ...(process.env.E2E_WEBKIT === undefined
      ? []
      : [
          {
            name: 'webkit',
            use: { ...devices['Desktop Safari'] },
            testMatch: /[\\/]preview\.spec\.ts$/,
          },
        ]),
  ],
  webServer: {
    command: `pnpm --filter kitchen-sink exec wrangler dev --port ${String(PORT)} --ip 127.0.0.1`,
    url: `http://127.0.0.1:${String(PORT)}/_shell/build.json`,
    reuseExistingServer: process.env.CI === undefined,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
});
