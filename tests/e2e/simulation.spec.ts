// CP-0007, phase 4: a simulation in its sealed frame, on the built example under the real _headers.
// It starts only when asked, works without scripts, and a hostile file served behind the same
// headers can't read the page, keep anything, or reach another server.
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { bodyRich, bodyToggle, openNewPost, useTestRepo } from './admin.js';
import { expectSealed } from './hostile-frame.js';

const NOTE = '/unlisted-note/';
/** A simulation, not a sealed block, whose picture isn't a link (sealed-blocks.spec.ts). */
const SIMULATION = '.shell-block-simulation:not([data-shell-kind])';
const start = (page: Page) => page.locator(`${SIMULATION} a.shell-simulation-start`);
const frames = (requests: string[]) => requests.filter((url) => url.includes('/_shell/frames/'));

function watch(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  return requests;
}

test('nothing is fetched until a reader starts it, then one frame opens and Stop closes it', async ({
  page,
}) => {
  const requests = watch(page);
  const problems: string[] = [];
  page.on('console', (m) => {
    // No engine knows the webrtc directive yet; the frame's policy keeps it for one that does.
    if (m.type() !== 'log' && !m.text().includes("'webrtc'")) problems.push(m.text());
  });
  await page.goto(NOTE);
  const link = start(page);
  await link.scrollIntoViewIfNeeded();
  await link.hover();
  await link.focus();
  await expect(link).toBeFocused();
  await expect(link).toHaveAccessibleName(/An empty bar.*Start the simulation/);
  expect(frames(requests)).toEqual([]);

  await page.keyboard.press('Enter');
  const frame = page.locator(`${SIMULATION} iframe`);
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame).toHaveAttribute('title', /An empty bar/);
  await expect(frame).toHaveAttribute('height', '260');
  await expect(link).toBeHidden();
  const inside = frame.contentFrame();
  await inside.getByRole('button', { name: 'Toss 10 coins' }).click();
  await expect(inside.getByRole('status')).toHaveText(/^10 tosses, \d+% heads$/);

  await page.getByRole('button', { name: 'Stop the simulation' }).click();
  await expect(frame).toHaveCount(0);
  await expect(link).toBeFocused();
  await link.dblclick();
  await expect(frame).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('coming back to the page shows the picture again', async ({ page }) => {
  await page.goto(NOTE);
  await start(page).click();
  await expect(page.locator(`${SIMULATION} iframe`)).toHaveCount(1);
  await page.goto('/');
  await page.goBack();
  await expect(start(page)).toBeVisible();
  await expect(page.locator(`${SIMULATION} iframe`)).toHaveCount(0);
});

test('a frame that does not load leaves a way back to the picture', async ({ page }) => {
  await page.route('**/_shell/frames/**', (route) => route.abort());
  await page.goto(NOTE);
  await start(page).click();
  await page.getByRole('button', { name: 'Stop the simulation' }).click();
  await expect(start(page)).toBeVisible();
});

test('without scripts the picture opens the sealed file itself, at 320 px', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  const page = await context.newPage();
  await page.goto(NOTE);
  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/_shell/frames/') && r.status() === 200),
    start(page).click(),
  ]);
  const headers = await response.allHeaders();
  expect(headers['content-security-policy']).toMatch(/^sandbox allow-scripts; default-src 'none';/);
  expect(headers['content-security-policy']).toContain("connect-src 'none'");
  expect(headers['x-dns-prefetch-control']).toBe('off');
  expect(headers['x-robots-tag']).toBe('noindex');
  expect(headers['x-content-type-options']).toBe('nosniff');
  await expect(page.getByText('0 tosses')).toBeVisible();
  await context.close();
});

test('prints the picture, started or not', async ({ page }) => {
  await page.goto(NOTE);
  await start(page).click();
  await expect(page.locator(`${SIMULATION} iframe`)).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(start(page).locator('img')).toBeVisible();
  await expect(start(page).getByText('Start the simulation')).toBeHidden();
  await expect(page.locator(`${SIMULATION} iframe`)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Stop the simulation' })).toBeHidden();
});

test('only a page with a simulation may hold a frame, and every other rule stays', async ({
  page,
  request,
}) => {
  const policy = async (path: string) =>
    /<meta http-equiv="content-security-policy" content="([^"]*)"/i.exec(
      await (await request.get(path)).text(),
    )?.[1] ?? '';
  expect(await policy(NOTE)).toContain("frame-src 'self';");
  for (const path of ['/', '/field-notes/', '/about/', '/reference-post/'])
    expect(await policy(path)).toContain("frame-src 'none';");
  for (const path of ['/', NOTE, '/feed.xml', '/_shell/manifest.json', '/_shell/blocks/copy.js']) {
    const headers = (await request.get(path)).headers();
    expect(headers['content-security-policy']).toBe("frame-ancestors 'none'");
  }
  expect((await request.get('/admin/')).headers()['content-security-policy']).toMatch(
    /^default-src 'self'; script-src 'self' 'wasm-unsafe-eval';/,
  );
  await page.goto(NOTE);
  const script = readFileSync('examples/kitchen-sink/dist/_shell/blocks/simulation.js');
  expect(gzipSync(script).byteLength).toBeLessThan(1024);
});

test('a hostile file behind the same headers reaches nothing', async ({ page, context }) => {
  await expectSealed(page, context, {
    path: NOTE,
    start: start(page),
    frame: page.locator(`${SIMULATION} iframe`),
    stop: page.getByRole('button', { name: 'Stop the simulation' }),
  });
});

test('is inserted from its form, and the preview shows its picture without running it', async ({
  page,
}) => {
  const requests = watch(page);
  await useTestRepo(page);
  await openNewPost(page);
  await bodyToggle(page);
  await bodyRich(page).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByText('Simulation', { exact: true }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog').first();
  await expect(dialog.getByRole('textbox', { name: 'Description' })).toBeVisible();
  await expect(dialog.getByText('HTML file', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('spinbutton')).toHaveValue('400');
  await page.keyboard.press('Escape');

  await (await bodyToggle(page)).click();
  await page
    .locator('[data-key-path="body"] textarea')
    .last()
    .fill(
      '```block simulation\nfile: ./missing.html\nstill: /media/none.webp\ndescription: A dial.\nheight: 300\n```',
    );
  const preview = page.locator('iframe').first().contentFrame();
  await expect(preview.locator('.shell-block-simulation img')).toHaveAttribute('alt', 'A dial.');
  await expect(preview.getByText('A simulation starts only on the published page.')).toBeVisible();
  await expect(preview.getByText(/simulation file .\/missing.html is missing/)).toBeVisible();
  await preview.getByText('Start the simulation').click();
  await expect(preview.locator('.shell-block-simulation iframe')).toHaveCount(0);
  expect(frames(requests)).toEqual([]);
});

test('the privacy page says that pages run scripts and that a frame could send data out', async ({
  page,
}) => {
  await page.goto('/privacy/');
  const main = page.getByRole('main');
  await expect(main).toContainText('Some use small scripts from this site');
  await expect(main).toContainText('Some posts have an interactive part that runs its own code');
  await expect(main).not.toContainText('run no scripts and load nothing');
});
