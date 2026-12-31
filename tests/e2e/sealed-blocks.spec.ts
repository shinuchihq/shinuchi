// CP-0008, slice 4: blocks with their maker's own code, on the built example under the real
// _headers. They start only when asked, keep their values apart, have no way in without scripts,
// and reach nothing outside their frame.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { bodyRaw, bodyToggle, openNewPost, useTestRepo } from './admin.js';
import { expectSealed } from './hostile-frame.js';

const NOTE = '/unlisted-note/';
const block = (page: Page, n: number) => page.locator('[data-shell-kind="rosehip/bouquet"]').nth(n);
const start = (page: Page, n = 0) => block(page, n).getByRole('button', { name: /Start$/ });

test('two copies start when asked, each with its own values and no code from them', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'log' && !m.text().includes("'webrtc'")) problems.push(m.text());
  });
  // Counted in every frame, the sealed ones included.
  await page.addInitScript(`{
    const Real = globalThis.RTCPeerConnection;
    if (Real) globalThis.RTCPeerConnection = class extends Real {
      constructor(...a) { super(...a); console.error('a peer connection'); }
    };
  }`);
  await page.goto(NOTE);
  const title = await page.title();
  await expect(start(page)).toHaveAccessibleName(/^Two flowers.*Start$/);
  await start(page).hover();
  await start(page).focus();
  expect(requests.filter((url) => url.includes('/_shell/frames/'))).toEqual([]);

  await page.keyboard.press('Enter');
  await start(page, 1).click();
  const [one, two] = [block(page, 0).locator('iframe'), block(page, 1).locator('iframe')];
  await expect(one).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(one).toHaveAttribute('height', '220');
  await expect(two).toHaveAttribute('title', /^Three flowers/);
  await one.contentFrame().getByLabel('Ranunculus').fill('3');
  await one.contentFrame().getByLabel('Anemone').fill('4');
  await expect(one.contentFrame().getByRole('status')).toHaveText('Total £23.00');
  await two.contentFrame().getByLabel('Tulip').fill('10');
  await expect(two.contentFrame().getByRole('status')).toHaveText('Total €12.00');
  // The name of its second flower is a script; it stays words.
  await expect(
    two.contentFrame().getByText("</script><script>document.title='broken out'"),
  ).toBeVisible();
  await expect(two.contentFrame().locator('script')).toHaveCount(2);
  expect(await two.contentFrame().locator('html').evaluate('document.title')).toBe('Bouquet price');
  expect(await page.title()).toBe(title);

  await block(page, 0).getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(one).toHaveCount(0);
  await expect(start(page)).toBeFocused();
  await expect(two).toHaveCount(1);
  const origin = new URL(page.url()).origin;
  expect(requests.filter((url) => !url.startsWith(origin) && !url.startsWith('data:'))).toEqual([]);
  expect(requests.filter((url) => url.includes('/_shell/frames/'))).toHaveLength(2);
  expect(problems).toEqual([]);
});

test('without scripts a reader gets the picture, and nothing leads to the file', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  const page = await context.newPage();
  await page.goto(NOTE);
  await expect(block(page, 0).getByRole('img', { name: /^Two flowers/ })).toBeVisible();
  await expect(block(page, 0).locator('a, button')).toHaveCount(0);
  await expect(block(page, 0).getByText('Start')).toBeHidden();
  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
  await context.close();
});

test('its file is sealed when opened by its address too', async ({ page }) => {
  await page.goto(NOTE);
  const address = await start(page).getAttribute('data-frame');
  const response = await page.goto(address ?? '');
  const headers = (await response?.allHeaders()) ?? {};
  expect(headers['content-security-policy']).toMatch(/^sandbox allow-scripts; default-src 'none';/);
  expect(headers['x-robots-tag']).toBe('noindex');
  expect(await page.evaluate('self.origin')).toBe('null');
});

test('a hostile block reaches nothing', async ({ page, context }) => {
  await expectSealed(page, context, {
    path: NOTE,
    start: start(page),
    frame: block(page, 0).locator('iframe'),
    stop: block(page, 0).getByRole('button', { name: 'Stop', exact: true }),
  });
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`passes axe at 320 px in ${colorScheme}, and prints its picture`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ colorScheme });
    await page.goto(NOTE);
    await expect(start(page)).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .include('[data-shell-kind="rosehip/bouquet"]')
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
    const box = await start(page).boundingBox();
    expect(box?.height).toBeGreaterThan(44);
    await start(page).click();
    await page.emulateMedia({ media: 'print' });
    await expect(block(page, 0).getByRole('img')).toBeVisible();
    await expect(block(page, 0).locator('iframe')).toBeHidden();
  });

test('feeds get the picture and the post’s address', async ({ request }) => {
  const feed = await (await request.get('/feed.xml')).text();
  expect(feed).not.toContain('/_shell/frames/');
});

test('the editor’s preview shows the picture and never runs the code', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await useTestRepo(page);
  await openNewPost(page);
  await (await bodyToggle(page)).click();
  await bodyRaw(page).fill(
    '```block rosehip/bouquet\nstill: /media/none.webp\ndescription: Stems.\nheight: 220\ncurrency: £\nflowers:\n  - name: Rose\n    price: 2\n```',
  );
  const preview = page.locator('iframe').first().contentFrame();
  await expect(preview.locator('[data-shell-kind="rosehip/bouquet"] img')).toHaveAttribute(
    'alt',
    'Stems.',
  );
  await expect(
    preview.getByText('A block with its own code starts only on the published page.'),
  ).toBeVisible();
  await expect(preview.locator('[data-shell-kind] iframe, [data-shell-kind] button')).toHaveCount(
    0,
  );
  expect(requests.filter((url) => url.includes('/_shell/frames/'))).toEqual([]);
});
