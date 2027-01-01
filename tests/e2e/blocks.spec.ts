import { readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { CHART, EXPLORER } from '../fixtures/dialect.js';
import { bodyRaw, bodyRich, bodyToggle, openNewPost, useTestRepo } from './admin.js';

test('a chart opens in a dialog and appears in the page preview', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  const toggle = await bodyToggle(page);
  await toggle.click();
  await bodyRaw(page).fill(CHART + '\n\nEnd');
  await toggle.click();
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-chart');
  await expect(preview.locator('svg')).toBeVisible();
  await bodyRich(page).getByText('Visits rose.', { exact: false }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog');
  const axis = dialog.getByRole('textbox', { name: 'Horizontal axis' });
  await expect(axis).toHaveValue('Day');
  await axis.fill('Weekday');
  await dialog.getByRole('button', { name: 'Update' }).click();
  await expect(preview.locator('svg')).toContainText('Weekday');
  await bodyRich(page).getByText('End', { exact: true }).click();
  await (await bodyToggle(page)).click();
  await expect(bodyRaw(page)).toHaveValue(CHART.replace('x: Day', 'x: Weekday') + '\n\nEnd');
});

test('only the live post gets a still and its chart works without scripts', async ({ browser }) => {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  try {
    await page.goto('/field-notes/');
    await expect(page.locator('.shell-block-chart svg')).toBeVisible();
    await page.getByText('View data').press('Enter');
    await expect(page.getByRole('cell', { name: 'Tue' })).toBeVisible();
    const rss = await (await page.request.get('/feed.xml')).text();
    const images = readdirSync('examples/kitchen-sink/dist/_astro/charts');
    expect(images).toHaveLength(1);
    expect(rss).toContain('/_astro/charts/' + String(images[0]));
    expect(rss).not.toContain('Draft marker');
    await expect(page.locator('script:not([type="application/ld+json"])')).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test('Insert accepts two columns pasted from a spreadsheet', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  await bodyToggle(page);
  await bodyRich(page).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByText('Chart', { exact: true }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog');
  for (const [name, value] of Object.entries({
    'Horizontal axis': 'Month',
    'Vertical axis': 'Readers',
    Data: 'May\t10\nJune\t20',
    Description: 'Readers doubled.',
  })) {
    await dialog.getByRole('textbox', { name }).fill(value, { timeout: 5000 });
  }
  await dialog.getByRole('button', { name: 'Insert' }).click({ timeout: 5000 });
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-chart');
  await expect(preview.locator('svg')).toContainText('June');
  await expect(preview.locator('figcaption')).toHaveText('Readers doubled.');
});

test('explorer loads on sight only and responds to the keyboard', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'script') scripts.push(new URL(req.url()).pathname);
  });
  await page.goto('/field-notes/');
  expect(scripts).toEqual([]);
  await page.setViewportSize({ width: 640, height: 100 });
  await page.goto('/colophon/');
  const block = page.locator('shell-explorer');
  await expect(block).toHaveCount(1);
  expect(scripts).toEqual(['/_shell/blocks/start.js']);
  await expect(block.locator('output')).toHaveText('6');
  await block.scrollIntoViewIfNeeded();
  const input = block.getByRole('slider', { name: /Number/ });
  await expect(input).toBeEnabled();
  await input.press('ArrowRight');
  await expect(block.locator('output')).toHaveText('7');
  expect(scripts).toHaveLength(2);
  expect(scripts[1]).toMatch(/^\/_shell\/blocks\//);
});

test('an explorer can be edited and tried in the live preview', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  const toggle = await bodyToggle(page);
  await toggle.click();
  await bodyRaw(page).fill(EXPLORER + '\n\nEnd');
  await toggle.click();
  const preview = page.locator('iframe').first().contentFrame().locator('shell-explorer');
  await expect(preview.locator('output')).toHaveText('6');
  await preview.getByRole('slider').press('ArrowRight');
  await expect(preview.locator('output')).toHaveText('7');
  await bodyRich(page).getByText('Double a number.', { exact: false }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Formulas', { exact: true }).scrollIntoViewIfNeeded();
  const formula = dialog.getByRole('textbox', { name: 'Formula', exact: true });
  await expect(formula).toHaveValue('n * 2');
  await formula.fill('n * 3');
  await dialog.getByRole('button', { name: 'Update' }).click();
  await expect(preview.locator('output')).toHaveText('9');
  await bodyRich(page).getByText('End', { exact: true }).click();
  await (await bodyToggle(page)).click();
  await expect(bodyRaw(page)).toHaveValue(EXPLORER.replace('n * 2', 'n * 3') + '\n\nEnd');
});

test('plots and maps redraw independently in the preview', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  const toggle = await bodyToggle(page);
  await toggle.click();
  const plot = EXPLORER.replace('mode: values', 'mode: plot').replace('n * 2', 'n * x');
  const map = EXPLORER.replace('mode: values', 'mode: map').replace('n * 2', 'n * x + y');
  await bodyRaw(page).fill(plot + '\n\n' + map + '\n\nEnd');
  await toggle.click();
  const blocks = page.locator('iframe').first().contentFrame().locator('shell-explorer');
  await expect(blocks).toHaveCount(2);
  for (const block of await blocks.all()) {
    const path = block.locator('path[data-curve]').first();
    const before = await path.getAttribute('d');
    expect(before).toBeTruthy();
    await block.getByRole('slider').press('ArrowRight');
    await expect(path).not.toHaveAttribute('d', before ?? '');
  }
});

test('a reader without scripts can see the value and formula on a narrow screen', async ({
  browser,
}) => {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 640 },
  });
  try {
    await page.goto('/colophon/');
    const block = page.locator('shell-explorer');
    await expect(block.locator('output')).toHaveText('6');
    await expect(block.getByRole('math', { name: 'n * 2' })).toHaveText(/n\s*×\s*2/);
    await expect(block.getByRole('slider')).toBeDisabled();
    expect(
      await block.evaluate(
        (el: { scrollWidth: number; clientWidth: number }) => el.scrollWidth <= el.clientWidth,
      ),
    ).toBe(true);
  } finally {
    await page.close();
  }
});
