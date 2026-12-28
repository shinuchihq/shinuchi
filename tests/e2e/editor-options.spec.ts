// Sync Scrolling starts off (Writer and CMS tab, Admin page): before the editor starts, the admin
// script keeps syncScrolling: false where Sveltia keeps its editor options, unless a choice is there.
// The scripts run in the page as text, since the tools' TypeScript config has no DOM library.
import { expect, test, type Page } from '@playwright/test';
import { useTestRepo } from './admin.js';

// Sveltia names its database after the backend's repository, which the build takes from wherever it
// runs (build-info.ts), so read it from the built configuration.
let DB = '';

test.beforeAll(async ({ request }) => {
  const config = await (await request.get('/admin/config.yml')).text();
  const repo = /^backend:\n(?: {2}.*\n)*? {2}repo: (\S+)$/m.exec(config)?.[1];
  if (repo === undefined) throw new Error('The built config.yml names no backend repository.');
  DB = JSON.stringify(`github:${repo}`);
});

const entryView = (page: Page): Promise<unknown> =>
  page.evaluate(`new Promise((resolve) => {
    const open = indexedDB.open(${DB});
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('ui-settings')) { db.close(); return resolve(null); }
      const get = db.transaction('ui-settings').objectStore('ui-settings').get('entry-view');
      get.onsuccess = () => { db.close(); resolve(get.result ?? null); };
    };
  })`);

/** A database as an editor used before left it: at `version`, with `store` and maybe a choice. */
const seed = (page: Page, version: number, store: string, choice?: object): Promise<unknown> =>
  page.evaluate(`new Promise((resolve) => {
    const open = indexedDB.open(${DB}, ${String(version)});
    open.onupgradeneeded = () => open.result.createObjectStore(${JSON.stringify(store)});
    open.onsuccess = () => {
      const choice = ${JSON.stringify(choice ?? null)};
      if (choice === null) { open.result.close(); return resolve(null); }
      const tx = open.result.transaction(${JSON.stringify(store)}, 'readwrite');
      tx.objectStore(${JSON.stringify(store)}).put(choice, 'entry-view');
      tx.oncomplete = () => { open.result.close(); resolve(null); };
    };
  })`);

test.beforeEach(async ({ page }) => {
  await useTestRepo(page);
});

test('a new editor starts with Sync Scrolling off', async ({ page }) => {
  await page.goto('/admin/');
  await expect.poll(() => entryView(page)).toEqual({ syncScrolling: false });
});

test('a choice the writer made is kept', async ({ page }) => {
  const choice = { syncScrolling: true, showPreview: true };
  await page.goto('/admin/setup/');
  await seed(page, 1, 'ui-settings', choice);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).waitFor();
  expect(await entryView(page)).toEqual(choice);
});

test('an editor used before gets the store beside its others', async ({ page }) => {
  await page.goto('/admin/setup/');
  await seed(page, 3, 'file-cache');
  await page.goto('/admin/');
  await expect.poll(() => entryView(page)).toEqual({ syncScrolling: false });
});

test('another tab holding the database open never delays the sign-in', async ({
  page,
  context,
}) => {
  const choice = { syncScrolling: true };
  await page.goto('/admin/setup/');
  await seed(page, 3, 'file-cache');
  // A tab that ignores the upgrade, unlike Sveltia's own.
  const other = await context.newPage();
  await other.goto('/admin/setup/');
  await other.evaluate(`new Promise((resolve) => {
    const open = indexedDB.open(${DB});
    open.onsuccess = () => { globalThis.held = open.result; resolve(null); };
  })`);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).waitFor({ timeout: 10_000 });
  // Let go: the late request adds the store and writes nothing, so a choice made since stands.
  await other.evaluate('globalThis.held.close()');
  await expect
    .poll(() =>
      page.evaluate(`new Promise((resolve) => {
        const open = indexedDB.open(${DB});
        open.onsuccess = () => { resolve(open.result.version); open.result.close(); };
      })`),
    )
    .toBe(4);
  expect(await entryView(page)).toBeNull();
  await seed(page, 4, 'ui-settings', choice);
  await page.reload();
  await page.getByRole('button', { name: /Test Repository/ }).waitFor();
  expect(await entryView(page)).toEqual(choice);
});
