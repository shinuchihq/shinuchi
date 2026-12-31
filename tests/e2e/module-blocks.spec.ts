// CP-0008, slice 5: blocks from a module of the site, on the built example under the real _headers.
// Each is drawn by the module's own component, two on one page keep to themselves, its script loads
// only where one is used, and readers without scripts still get the answer.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const SCRIPT = '/_shell/blocks/almanac/bed.js';

test('two beds on a page work apart, from the keyboard', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  await page.goto('/garden/');
  const thyme = page.locator('.almanac-bed').filter({ hasText: 'Thyme' });
  const box = page.locator('.almanac-bed').filter({ hasText: 'Box' });
  await expect(thyme.locator('output')).toHaveText('25 plants, 20 cm apart');
  await expect(box.locator('output')).toHaveText('7 plants, 40 cm apart');
  const slider = thyme.getByRole('slider', { name: 'Spacing, in cm' });
  await expect(slider).toBeEnabled();
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(thyme.locator('output')).toHaveText('16 plants, 21 cm apart');
  await expect(box.locator('output')).toHaveText('7 plants, 40 cm apart');
  expect(problems).toEqual([]);
  const { violations } = await new AxeBuilder({ page }).include('.almanac-bed').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('the script loads only where a bed is, and the page reads without it', async ({
  browser,
  page,
}) => {
  const scripts: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname);
  });
  for (const path of ['/', '/archive/', '/reference-post/', '/about/']) await page.goto(path);
  expect(scripts).not.toContain(SCRIPT);
  // References come from the same module, and need none.
  await page.goto('/field-notes/');
  await expect(page.locator('.almanac-references li')).toHaveText([
    'A field guide to hedges',
    'The planting year, by A. Gardener',
  ]);
  expect(scripts).not.toContain(SCRIPT);
  await page.goto('/scheduled-check/');
  expect(scripts).toContain(SCRIPT);

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto(page.url());
  await expect(plain.locator('.almanac-bed output')).toHaveText('16 plants, 30 cm apart');
  await expect(plain.getByRole('slider', { name: 'Spacing, in cm' })).toBeDisabled();
  await context.close();
});

test('the feed has the email version, and nothing private is served', async ({ request }) => {
  const feed = await (await request.get('/feed.xml')).text();
  expect(feed).toContain('16 plants fit a bed of 240 by 60 cm, 30 cm apart.');
  expect(feed).not.toContain('almanac-bed');
  for (const path of ['/_shell/_private/blocks/0/', '/_shell/_private/blocks.json'])
    expect((await request.get(path)).status()).toBe(404);
});
