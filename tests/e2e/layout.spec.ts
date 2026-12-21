// Settings → Layout (CP-0009; Writer and CMS tab, Settings → Layout). A site starts with no
// layout.json, so the first save creates it; Start from a preset shows in the preview at once, fills
// the sections through the editor's save hook and is never saved itself; and a typed section added by
// hand saves its form.
import { expect, test, type Page } from '@playwright/test';
import { readOpfs, useTestRepo, writeOpfs } from './admin.js';

/** The repository path of layout.json in the generated configuration, prefix included. */
async function layoutPath(page: Page): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const path = /^\s*file:\s*(\S*src\/settings\/layout\.json)\s*$/m.exec(config)?.[1];
  if (path === undefined) throw new Error('config.yml has no layout.json file');
  return path;
}

const saved = (page: Page, path: string) => async () => {
  const text = await readOpfs(page, path).catch(() => undefined);
  return text === undefined ? undefined : (JSON.parse(text) as unknown);
};

test('a preset shows at once, fills the sections of a new layout.json on Save, and isn’t saved', async ({
  page,
}) => {
  await useTestRepo(page);
  const path = await layoutPath(page);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/layout');
  await page.getByRole('combobox', { name: 'Start from a preset' }).click();
  await page.getByRole('option', { name: /^Magazine/ }).click();
  // Sveltia can't change the sections when the choice changes, so the preview draws the preset.
  const frame = page.locator('iframe').first().contentFrame();
  await expect(frame.locator('.shell-preview-notes')).toContainText(
    'Previewing the Magazine preset. Save to use it; it replaces the sections below',
  );
  await expect(frame.locator('.shell-section-featured')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(saved(page, path), { timeout: 15_000 }).toEqual({
    home: [
      { type: 'featured' },
      { type: 'posts', style: 'cards', count: 9 },
      { type: 'subscribe' },
    ],
  });
});

test('a section added by hand saves its own form', async ({ page }) => {
  await useTestRepo(page);
  const path = await layoutPath(page);
  await page.goto('/admin/');
  await writeOpfs(page, path, '{\n  "home": [\n    {\n      "type": "intro"\n    }\n  ]\n}\n');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/layout');
  await page.getByRole('button', { name: /^Add .?Section.?$/ }).click();
  await page.getByRole('menuitem', { name: /^Text/ }).click();
  await page.getByRole('textbox', { name: 'Note' }).last().fill('New here? Start with GL00.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(saved(page, path), { timeout: 15_000 }).toEqual({
    home: [{ type: 'intro' }, { type: 'text', note: 'New here? Start with GL00.' }],
  });
});

test('the preview beside Settings → Layout draws the home page as the sections change', async ({
  page,
}) => {
  await useTestRepo(page);
  const path = await layoutPath(page);
  await page.goto('/admin/');
  await writeOpfs(
    page,
    path,
    '{\n  "home": [\n    {\n      "type": "featured",\n      "post": "tag:examples"\n    }\n  ]\n}\n',
  );
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/layout');
  const frame = page.locator('iframe').first().contentFrame();
  await expect(frame.locator('.shell-header')).toBeVisible();
  await expect(frame.locator('.shell-featured-title')).toHaveText('Field notes');
  await expect(frame.locator('.shell-featured-label')).toHaveText('Latest in Examples [EX]');
  await expect(frame.locator('h1.sr-only')).toHaveText('Kitchen sink');
  await expect(frame.locator('.shell-preview-notes')).toContainText(
    'The posts shown are the ones published at the last rebuild',
  );
  // Adding a section redraws it.
  await page.getByRole('button', { name: /^Add .?Section.?$/ }).click();
  await page.getByRole('menuitem', { name: /^Text/ }).click();
  await page.getByRole('textbox', { name: 'Note' }).last().fill('New here? Start with the guide.');
  await expect(frame.locator('.shell-section-text')).toHaveText('New here? Start with the guide.');
});
