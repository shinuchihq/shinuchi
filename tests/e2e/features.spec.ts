// The settings with a switch in a group of their own, in the real editor (CP-0007; Writer and CMS tab,
// Settings): each is one switch, with no "Add" tick of Sveltia's before it, and a file without the
// setting still saves.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readOpfs, useTestRepo, writeOpfs } from './admin.js';

async function settingsPath(page: Page, name: string): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const path = new RegExp(`^\\s*file:\\s*(\\S*src/settings/${name}\\.json)\\s*$`, 'm').exec(
    config,
  )?.[1];
  if (path === undefined) throw new Error(`config.yml has no ${name}.json file`);
  return path;
}

test('Post blocks is one switch, and a file that never had it still saves', async ({ page }) => {
  await useTestRepo(page);
  const path = await settingsPath(page, 'features');
  const saved = async () =>
    JSON.parse(await readOpfs(page, path)) as { math?: boolean; blocks?: { enabled?: boolean } };
  await page.goto('/admin/');
  await writeOpfs(page, path, '{\n  "math": true\n}\n');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/features');

  const blocks = page.locator('[data-key-path="blocks"]');
  const on = page.locator('[data-key-path="blocks.enabled"]').getByRole('switch');
  await expect(on).toHaveAttribute('aria-checked', 'false');
  // Sveltia puts invisible direction marks around the names it fills in.
  await expect(blocks.getByRole('checkbox', { name: /^Add \P{L}?Post blocks/u })).toHaveCount(0);
  await expect(blocks.getByRole('button', { name: /^Add \P{L}?Place\P{L}?$/u })).toBeVisible();

  // Another setting alone: Post blocks stays off, and its absence stops nothing.
  await page.locator('[data-key-path="math"]').getByRole('switch').click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await saved()).math).toBe(false);
  expect((await saved()).blocks?.enabled ?? false).toBe(false);

  await page.goto('/admin/#/collections/settings');
  await page.goto('/admin/#/collections/settings/entries/features');
  await on.click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await saved()).blocks?.enabled).toBe(true);
});

/** Sveltia draws a form's fields as they scroll into view. */
async function scrollTo(page: Page, field: Locator): Promise<void> {
  await page.locator('[data-key-path="enabled"]').waitFor();
  await page.mouse.move(300, 500);
  for (let i = 0; i < 40 && !(await field.isVisible()); i++) await page.mouse.wheel(0, 400);
  await expect(field).toBeVisible();
}

test('the welcome email is one switch, and a file that never had it still saves', async ({
  page,
}) => {
  await useTestRepo(page);
  const path = await settingsPath(page, 'newsletter');
  const saved = async () =>
    JSON.parse(await readOpfs(page, path)) as {
      fromName?: string;
      welcome?: { enabled?: boolean; subject?: string };
    };
  await page.goto('/admin/');
  await writeOpfs(page, path, '{\n  "fromName": "Ada"\n}\n');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/newsletter');

  const on = page.locator('[data-key-path="welcome.enabled"]').getByRole('switch');
  await page.locator('[data-key-path="fromName"] input').fill('Grace');
  await scrollTo(page, on);
  await expect(on).toHaveAttribute('aria-checked', 'false');
  await expect(
    page.locator('[data-key-path="welcome"]').getByRole('checkbox', { name: /^Add / }),
  ).toHaveCount(0);

  // Another setting alone: no welcome email, and its absence stops nothing.
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await saved()).fromName).toBe('Grace');
  expect((await saved()).welcome?.enabled ?? false).toBe(false);

  await page.goto('/admin/#/collections/settings');
  await page.goto('/admin/#/collections/settings/entries/newsletter');
  await scrollTo(page, on);
  await on.click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await saved()).welcome?.enabled).toBe(true);
  // An empty subject is left out, so the build fills in its own (settings/schemas.ts).
  expect((await saved()).welcome).not.toHaveProperty('subject');
});
