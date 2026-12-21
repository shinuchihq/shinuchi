// Post folders from titles (§9.2; Writer and CMS tab, slug options): clean_accents turns "Café déjà
// vu" into cafe-deja-vu inside the bundled CMS, under the admin policy, with no request leaving the
// site. Sveltia 0.262 stopped bundling the library behind clean_accents into its CDN build; the npm
// build, which core bundles, must still carry it.
import { expect, test } from '@playwright/test';
import {
  bodyRaw,
  bodyToggle,
  listOpfs,
  openNewPost,
  showPostSettings,
  useTestRepo,
} from './admin.js';

test('an accented title gives a plain folder name, with no outside request', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol.startsWith('http'))
      outside.push(request.url());
  });
  await useTestRepo(page);
  await openNewPost(page);
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Café déjà vu');
  await showPostSettings(page);
  await page.getByRole('button', { name: 'Now' }).first().click();
  await (await bodyToggle(page)).click();
  await bodyRaw(page).fill('Body text.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).not.toHaveURL(/\/new$/);

  const config = await (await page.request.get('/admin/config.yml')).text();
  const posts = /^\s*folder:\s*(\S*src\/content\/posts)\s*$/m.exec(config)?.[1] ?? '';
  expect(await listOpfs(page, posts)).toContain('cafe-deja-vu');
  expect(outside).toEqual([]);
});
