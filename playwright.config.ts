// End-to-end tests (Tooling and release tab, Tests). They run against the built kitchen-sink under
// wrangler dev, so /admin works under the exact _headers policy (Build tab, the admin CSP).
import { defineConfig, devices } from '@playwright/test';

const PORT = 8790;
/** The same pages for WebKit (tests/e2e/over-http.mjs). */
const WEBKIT_PORT = 8791;
const WEBKIT = process.env.E2E_WEBKIT !== undefined;
const at = (port: number) => `http://127.0.0.1:${String(port)}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: 0,
  reporter: process.env.CI === undefined ? 'list' : [['list'], ['github']],
  use: {
    baseURL: at(PORT),
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The same tests in Safari's engine, on the public repository, where CI's webkit job sets
    // E2E_WEBKIT (Tooling and release tab, Workflows). One at a time: its tests share one storage.
    ...(WEBKIT
      ? [
          {
            name: 'webkit',
            use: { ...devices['Desktop Safari'], baseURL: at(WEBKIT_PORT) },
            workers: 1,
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: `pnpm --filter kitchen-sink exec wrangler dev --port ${String(PORT)} --ip 127.0.0.1`,
      url: `${at(PORT)}/_shell/build.json`,
      reuseExistingServer: process.env.CI === undefined,
      timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
    ...(WEBKIT
      ? [
          {
            command: `node tests/e2e/over-http.mjs ${String(WEBKIT_PORT)} ${String(PORT)}`,
            url: `${at(WEBKIT_PORT)}/_shell/build.json`,
            reuseExistingServer: process.env.CI === undefined,
          },
        ]
      : []),
  ],
});
