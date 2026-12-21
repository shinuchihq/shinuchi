// The Tags collection (CP-0009; Writer and CMS tab, Tags). A new tag's file is named after the tag
// as posts write it, typed in the Slug panel, and holds only the fields.
import { expect, test, type Page } from '@playwright/test';
import { readOpfs, useTestRepo } from './admin.js';

async function tagsFolder(page: Page): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const folder = /^\s*folder:\s*(\S*src\/content\/tags)\s*$/m.exec(config)?.[1];
  if (folder === undefined) throw new Error('config.yml has no tags collection');
  return folder;
}

test('a new tag is saved under the tag its posts use', async ({ page }) => {
  await useTestRepo(page);
  const folder = await tagsFolder(page);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/tags/new');
  // A title that doesn't spell the tag, so the typed name must win.
  await page.getByRole('textbox', { name: 'Title' }).fill('Machine learning');
  await page.getByRole('radio', { name: 'Oldest first, for a series read in order' }).check();
  await page.getByRole('radio', { name: 'Slug' }).click();
  await page.getByRole('button', { name: 'Edit Slug' }).click();
  await page.getByRole('textbox', { name: 'Slug' }).fill('ml');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect
    .poll(
      async () => {
        const text = await readOpfs(page, `${folder}/ml.json`).catch(() => undefined);
        return text === undefined ? undefined : (JSON.parse(text) as unknown);
      },
      { timeout: 15_000 },
    )
    .toEqual({ title: 'Machine learning', order: 'oldest' });
});
