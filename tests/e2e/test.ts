// The tests' own `test`. In Chromium it is Playwright's. In WebKit, Safari's engine, the page opens in
// a window with a profile (Tooling and release tab, Workflows): WebKit has no private storage (OPFS)
// in a private window, which Playwright's own are, and Sveltia's test backend keeps its files there.
import { test as base, webkit, type BrowserContext } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export * from '@playwright/test';

export const test = base.extend({
  context: async ({ context, browserName }, use) => {
    if (browserName !== 'webkit') {
      await use(context);
      return;
    }
    const profile = await mkdtemp(join(tmpdir(), 'shell-webkit-'));
    const own = await webkit.launchPersistentContext(profile);
    try {
      await emptyStorage(own);
      await use(own);
    } finally {
      await own.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
});

/** On macOS every WebKit profile shares one store, so each test empties what the last one left. */
async function emptyStorage(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await page.goto('/_shell/build.json');
  await page.evaluate(`(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  })()`);
  await page.close();
}
