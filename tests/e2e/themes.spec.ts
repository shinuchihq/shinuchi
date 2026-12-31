// Settings → Design → Theme (CP-0001): the installed themes in one list, and a save that leaves the
// theme's own look out of design.json, so the next theme brings its own.
import { expect, test, type Page } from '@playwright/test';
import { readOpfs, useTestRepo, writeOpfs } from './admin.js';

async function openDesign(page: Page, design: object): Promise<() => Promise<unknown>> {
  await useTestRepo(page);
  const config = await (await page.request.get('/admin/config.yml')).text();
  const path = /^\s*file:\s*(\S*src\/settings\/design\.json)\s*$/m.exec(config)?.[1];
  if (path === undefined) throw new Error('config.yml has no design.json file');
  await page.goto('/admin/');
  await writeOpfs(page, path, JSON.stringify(design));
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/settings/entries/design');
  return async () => JSON.parse(await readOpfs(page, path)) as unknown;
}

async function chooseInk(page: Page): Promise<void> {
  const themes = page.getByRole('radiogroup', { name: 'Theme', exact: true });
  await expect(themes).toHaveText(/^\s*Default\s*paper\s*ink\s*$/);
  await themes.getByRole('radio', { name: 'ink' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
}

test('a theme chosen on a site that changed nothing brings its whole look', async ({ page }) => {
  const saved = await openDesign(page, {});
  await chooseInk(page);
  await expect.poll(saved, { timeout: 15_000 }).toMatchObject({ theme: 'ink' });
  const file = JSON.stringify(await saved());
  expect(file).not.toContain('#');
  expect(file).not.toMatch(/"(scale|measure|radius|body|heading)"/);
});

test('a site saved before keeps its own choices, and lets go of the rest', async ({ page }) => {
  const light = {
    background: '#fbfaf7',
    text: '#1c1b19',
    muted: '#4f4b45',
    accent: '#7a1f5c',
    border: '#8a847b',
  };
  const saved = await openDesign(page, {
    colors: { light },
    fonts: { body: null, heading: null },
    measure: 60,
    radius: 4,
    handWritten: 'kept',
  });
  await chooseInk(page);
  await expect.poll(saved, { timeout: 15_000 }).toMatchObject({ theme: 'ink' });
  const file = (await saved()) as { colors: { light: object }; radius?: number };
  expect(file).toMatchObject({ measure: 60, handWritten: 'kept' });
  expect(file.colors.light).toEqual({ accent: '#7a1f5c' });
  expect(file).not.toHaveProperty('radius');

  // Opened again, the form fills in what the file leaves out.
  await page.goto('/admin/#/collections/settings');
  await page.goto('/admin/#/collections/settings/entries/design');
  await expect(
    page
      .getByRole('radiogroup', { name: 'Theme', exact: true })
      .getByRole('radio', { name: 'ink' }),
  ).toBeChecked();
  await expect(page.locator('[data-key-path="colors.light.background"] input').last()).toHaveValue(
    '#fbfaf7',
  );
});
