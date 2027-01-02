// CP-0023, step 8: the Design screen in a real browser under the admin's own policy, against an
// in-memory GitHub (tests/fixtures/github.ts). No token, no network, and any request the fake doesn't
// know fails the test.
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { FakeGitHub } from '../fixtures/github.js';
import { ink } from '../fixtures/themes/index.js';
import { useTestRepo } from './admin.js';
import { expect, test, type Page } from './test.js';

const DESIGN = 'src/settings/design.json';
const START = '{\n  "scale": "large",\n  "radius": 4,\n  "mine": "kept"\n}\n';

async function world(
  page: Page,
  {
    files = {},
    signedIn = true,
    waits = true,
    themed = false,
  }: {
    files?: Record<string, string>;
    signedIn?: boolean;
    waits?: boolean;
    /** The site as if its code installed a theme: the example has none. */
    themed?: boolean;
  } = {},
): Promise<{ github: FakeGitHub; outside: string[] }> {
  const github = new FakeGitHub(
    { [DESIGN]: START, 'src/styles/custom.css': '/* Your CSS */\n', ...files },
    { repo: 'thebrights/site', branch: 'main', token: 'a-token' },
  );
  const outside: string[] = [];
  page.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url());
    if (
      protocol.startsWith('http') &&
      !['localhost', '127.0.0.1', 'api.github.com'].includes(hostname)
    )
      outside.push(request.url());
  });
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const answer = github.answer({
      method: request.method(),
      url: request.url(),
      authorization: await request.headerValue('authorization'),
      body: request.postData(),
    });
    if (answer === null) await route.abort();
    else
      await route.fulfill({
        status: answer.status,
        body: answer.body,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
      });
  });
  await page.route('**/admin/design/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /<main id="design"[^>]*>/,
      `<main id="design" data-repo="thebrights/site" data-branch="main" data-folder=""${waits ? ' data-waits' : ''}>`,
    );
    await route.fulfill({ response, body });
  });
  // The live site was built from the same design as the repository starts with.
  await page.route('**/admin/design/data.json', async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { themes: Record<string, object>; file: string };
    data.file = files[DESIGN] ?? START;
    if (themed) data.themes[ink.name] = { ...data.themes.default, ...ink.tokens };
    await route.fulfill({ response, json: data });
  });
  if (signedIn)
    await page.addInitScript(
      `localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'a-token' }))`,
    );
  await page.goto('/admin/design/');
  await expect(page.getByRole('radio', { name: /^Original/ })).toBeVisible();
  return { github, outside };
}

const site = (page: Page) => page.frameLocator('#frame');
const look = (page: Page, name: string) =>
  page.getByRole('radio', { name: new RegExp(`^${name}`) });
const open = (page: Page, group: string) =>
  page.locator('#groups summary', { hasText: group }).click();
const saved = (github: FakeGitHub) =>
  JSON.parse(github.head.files.get(DESIGN) ?? 'null') as Record<string, unknown>;

test('a look is tried on the writer’s own pages, then saved as one commit', async ({ page }) => {
  const { github, outside } = await world(page);
  await expect(look(page, 'Original')).toBeChecked();
  await expect(page.locator('#look-list input').last()).toHaveValue('default');
  await expect(page.getByLabel('Theme', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect(site(page).locator('.shell-header')).toBeVisible();
  await expect(site(page).locator('.shell-lead')).toHaveCount(0);

  await look(page, 'Editorial').check();
  await expect(site(page).locator('.shell-lead, .shell-card-look').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Post', exact: true }).check();
  await expect(site(page).locator('.shell-opener')).toBeVisible();
  await page.getByRole('radio', { name: 'Archive', exact: true }).check();
  await expect(site(page).locator('.shell-archive')).toBeVisible();
  expect(github.commits).toHaveLength(1);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#status')).toContainText('press Publish Changes');
  expect(github.commits).toHaveLength(2);
  expect(github.head.message).toBe('[skip ci] Use the look “Editorial”');
  expect(saved(github)).toEqual({
    scale: 'large',
    radius: 4,
    mine: 'kept',
    edition: { look: 'Editorial' },
  });
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  // Back to the original design, and the file is the one it was, byte for byte.
  await look(page, 'Original').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => github.head.files.get(DESIGN)).toBe(START);
  expect(outside).toEqual([]);
});

test('a changed look asks for a name, and is the writer’s own from then on', async ({ page }) => {
  const { github } = await world(page, { waits: false });
  await look(page, 'Literary').check();
  await open(page, 'Home');
  await page.getByLabel('Arrangement of posts').selectOption('cards');
  await open(page, 'Colours');
  await page.getByLabel('Links and buttons, light: code').fill('#1d4ed8');
  const save = page.getByRole('button', { name: 'Save as my look' });
  await save.click();
  await expect(page.getByRole('alert')).toHaveText('Give the look a name.');
  await page.getByLabel('Name of your look').fill('Editorial');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('comes with Shinuchi');
  await page.getByLabel('Name of your look').fill('Blue notes');
  await save.click();
  await expect(page.locator('#status')).toContainText('about 2 minutes');
  expect(github.head.message).toBe('Use the look “Blue notes”');
  expect(saved(github)).toMatchObject({
    edition: {
      look: 'Blue notes',
      looks: { 'Blue notes': { posts: 'cards', colors: { light: { accent: '#1d4ed8' } } } },
    },
  });
  await expect(look(page, 'Blue notes')).toBeChecked();

  // It can go once the site uses another.
  await expect(page.getByRole('button', { name: 'Delete this look' })).toBeHidden();
  await look(page, 'Fieldbook').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => (saved(github).edition as { look: string }).look).toBe('Fieldbook');
  await look(page, 'Blue notes').check();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete this look' }).click();
  await expect.poll(() => saved(github).edition).toEqual({ look: 'Fieldbook' });
});

test('a colour nobody can read is named, with the nearest one that works', async ({ page }) => {
  await world(page);
  await look(page, 'Literary').check();
  await expect(page.getByText('Some colours are hard to read')).toBeHidden();
  await open(page, 'Colours');
  await page.getByLabel('Quiet text, light: code').fill('#dddddd');
  await expect(page.getByText('Some colours are hard to read')).toBeVisible();
  await page.getByRole('button', { name: /^Use #/ }).click();
  await expect(page.getByText('Some colours are hard to read')).toBeHidden();
  await expect(page.getByLabel('Quiet text, light: code')).not.toHaveValue('#dddddd');
});

test('the original design changes here too, writing only what the writer changed', async ({
  page,
}) => {
  const { github } = await world(page);
  await open(page, 'Fonts and sizes');
  await page.getByLabel('Text size').selectOption('small');
  await open(page, 'Layout');
  await page.getByLabel('Post width').selectOption('wide');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => saved(github))
    .toEqual({ scale: 'small', radius: 4, mine: 'kept', postWidth: 'wide' });
});

for (const [screen, width, height] of [
  ['laptop', 1280, 800],
  ['low window', 1280, 500],
  ['phone', 390, 700],
] as const)
  test(`typing a name for a look leaves the page where it is, on a ${screen}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await world(page);
    await page.getByRole('button', { name: 'Mix a new look' }).click();
    const name = page.getByLabel('Name of your look');
    await expect(name).toBeInViewport();
    await page.evaluate('scrollTo(0, 40)');
    // By its place on the screen: Playwright's own click scrolls to the field first.
    const box = await name.boundingBox();
    await page.mouse.click((box?.x ?? 0) + 20, (box?.y ?? 0) + 10);
    await page.keyboard.type('Evening tide');
    await expect(name).toHaveValue('Evening tide');
    expect(await page.evaluate('scrollY')).toBe(40);

    // Back with the keyboard, the last setting still stops above the save buttons.
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#groups summary').last()).toBeFocused();
    const room = `document.getElementById('saving').getBoundingClientRect().top - document.activeElement.getBoundingClientRect().bottom`;
    expect(await page.evaluate(room)).toBeGreaterThanOrEqual(0);
  });

test('a saved look is on the site only once the site is built with it', async ({ page }) => {
  await world(page);
  const tags = page.locator('#look-list .tag:not(:empty)');
  await expect(tags).toHaveText(['On your site']);
  await look(page, 'Editorial').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#status')).toContainText('It isn’t on your site yet');
  await expect(tags).toHaveText(['Saved, not on your site yet']);
  // Back to the design the site has: nothing waits.
  await look(page, 'Original').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tags).toHaveText(['On your site']);
});

test('another save in between is kept, and another design is never written over', async ({
  page,
}) => {
  const { github } = await world(page);
  await look(page, 'Photographic').check();
  github.write('src/content/pages/about.md', 'New words\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saved(github).edition).toEqual({ look: 'Photographic' });
  expect(github.head.files.get('src/content/pages/about.md')).toBe('New words\n');

  await look(page, 'Literary').check();
  github.write(DESIGN, '{}\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('changed somewhere else');
  expect(github.head.files.get(DESIGN)).toBe('{}\n');
});

test('a mix is only a try until it has a name', async ({ page }) => {
  const { github } = await world(page);
  await page.getByRole('button', { name: 'Mix a new look' }).click();
  await expect(page.getByRole('button', { name: 'Mix again' })).toBeVisible();
  await expect(look(page, 'A new mix')).toBeChecked();
  await expect(page.getByLabel('Name of your look')).toBeVisible();
  await page.getByRole('button', { name: 'Undo changes' }).click();
  await expect(look(page, 'Original')).toBeChecked();
  expect(github.commits).toHaveLength(1);
});

test('the arrow keys go from look to look, and Mix stays under the pointer', async ({ page }) => {
  await world(page);
  await look(page, 'Literary').check();
  // In Safari a click chooses a radio button without giving it the keyboard.
  await look(page, 'Literary').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(look(page, 'Photographic')).toBeChecked();
  await expect(look(page, 'Photographic')).toBeFocused();

  const mix = page.locator('#mix');
  const before = await mix.boundingBox();
  await mix.click();
  await expect(look(page, 'A new mix')).toBeChecked();
  expect(await mix.boundingBox()).toMatchObject({ x: before?.x, y: before?.y });
});

test('the preview goes nowhere, and custom CSS is mentioned', async ({ page }) => {
  await world(page, { files: { 'src/styles/custom.css': 'a { color: red }\n' } });
  await look(page, 'Literary').check();
  await expect(page.getByText('Your site has custom CSS.')).toBeVisible();
  await site(page).locator('a.shell-site-title').click();
  await expect(site(page).locator('a.shell-site-title')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/admin/design/');
});

test('without signing in, every look can be tried and none saved', async ({ page }) => {
  const { github } = await world(page, { signedIn: false });
  await expect(page.locator('#status')).toContainText('Sign in to the editor');
  await look(page, 'Fieldbook').check();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(github.asked).toEqual([]);
});

test('a sign-in that has ended is renewed once, and the design is still saved', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('sveltia-cms.user') === null)
      localStorage.setItem(
        'sveltia-cms.user',
        JSON.stringify({ token: 'ended', refreshToken: 'ghr_1' }),
      );
  });
  const renewals: unknown[] = [];
  await page.route('**/oauth/access_token', (route) => {
    renewals.push(route.request().postDataJSON());
    return route.fulfill({ json: { access_token: 'a-token', refresh_token: 'ghr_2' } });
  });
  const { github } = await world(page, { signedIn: false });
  await look(page, 'Editorial').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#status')).toContainText('press Publish Changes');
  expect(saved(github).edition).toEqual({ look: 'Editorial' });
  expect(github.commits).toHaveLength(2);
  expect(renewals).toEqual([{ grant_type: 'refresh_token', refresh_token: 'ghr_1' }]);
  // The page's first two requests go together, so both may carry the ended one; no other does.
  expect(github.refused).toBeLessThanOrEqual(2);
});

test('the name field stays while a slider passes its old value', async ({ page }) => {
  await world(page);
  await look(page, 'Photographic').check();
  const tags = page.locator('#look-list .tag:not(:empty)');
  await expect(tags).toHaveText(['On your site']);
  await open(page, 'Covers');
  const gap = page.getByLabel('Space between picture and title');
  const name = page.getByLabel('Name of your look');
  for (const value of ['2', '1.3', '1.2']) {
    await gap.fill(value);
    await expect(name).toBeVisible();
  }
  await expect(tags).toHaveText(['Your version, not saved', 'On your site']);
  // Back where it was, it is the look that came with Shinuchi, and needs no name.
  await gap.fill('1.3');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Undo changes' }).click();
  await expect(name).toBeHidden();
  await expect(tags).toHaveText(['On your site']);
});

test('a setting turns the preview to where it shows, and the page is never loaded again', async ({
  page,
}) => {
  await world(page);
  await look(page, 'Editorial').check();
  await expect(site(page).locator('.shell-lead, .shell-card-look').first()).toBeVisible();
  let loads = 0;
  page.on('framenavigated', () => loads++);
  const on = (name: string) => page.getByRole('radio', { name, exact: true });

  await open(page, 'Covers');
  await expect(on('Post')).toBeChecked();
  await page.getByLabel('Tallest it can be on a phone').fill('30');
  await expect(on('Phone')).toBeChecked();
  await expect(site(page).locator('.shell-opener-tall')).toBeVisible();
  await page.getByLabel('A square cover').selectOption('split');
  await expect(on('Laptop')).toBeChecked();
  await expect(site(page).locator('.shell-opener-split')).toBeVisible();
  await open(page, 'Posts');
  await page.getByLabel('Pictures side by side').selectOption('rows');
  await expect(site(page).locator('.shell-strip').first()).toBeInViewport();
  await open(page, 'Layout');
  await page.getByLabel('Widest page').fill('100');
  await expect(on('Large screen')).toBeChecked();
  await page.getByLabel('Rounded corners').fill('12');
  await expect(site(page).locator('.shell-post-cover img')).toHaveCSS('border-radius', '12px');

  await on('Archive').check();
  await expect(page.getByLabel('Arrangement of the archive')).toBeVisible();
  await expect(page.getByLabel('Pictures side by side')).toBeHidden();
  expect(loads).toBe(0);
});

test('the first post stays beside its list, and never covers the posts below', async ({ page }) => {
  await world(page);
  await look(page, 'Fieldbook').check();
  await open(page, 'Home');
  await page.getByLabel('Posts beside the first').fill('1');
  await expect(site(page).locator('.shell-beside > .shell-continued')).toBeVisible();
  // A string, because the tests have no DOM types.
  const covered: unknown = await site(page).locator('body').evaluate(`(() => {
    const box = (part) => document.querySelector(part).getBoundingClientRect();
    // As long as on a site with many posts.
    document.querySelector('.shell-continued').style.minHeight = '3000px';
    let most = -Infinity;
    for (let y = 0; y < document.documentElement.scrollHeight; y += 50) {
      scrollTo({ top: y, behavior: 'instant' });
      most = Math.max(most, box('.shell-lead').bottom - box('.shell-continued').top);
    }
    return most;
  })()`);
  expect(covered).toBeLessThanOrEqual(0);
});

test('a colour shows in the light or dark it is for', async ({ page }) => {
  await world(page);
  await look(page, 'Fieldbook').check();
  await open(page, 'Colours');
  const dark = page.getByRole('radio', { name: 'Dark', exact: true });
  await page.getByLabel('Background, dark: code').fill('#101010');
  await expect(dark).toBeChecked();
  await expect(site(page).locator('body')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
  await page.getByLabel('Background, light: code').fill('#fafafa');
  await expect(dark).not.toBeChecked();
  await expect(site(page).locator('body')).toHaveCSS('background-color', 'rgb(250, 250, 250)');
});

test('the next setting shows, even while the last is still being drawn', async ({ page }) => {
  await world(page);
  await look(page, 'Fieldbook').check();
  await page.getByRole('radio', { name: 'Post', exact: true }).check();
  await expect(site(page).locator('.shell-opener')).toBeVisible();
  // One right after the other's drawing starts. A string, because the tests have no DOM types.
  await page.evaluate(`(async () => {
    const use = (label, value, event) => {
      const { control } = [...document.querySelectorAll('#groups label')].find(
        (l) => l.textContent === label,
      );
      control.value = value;
      control.dispatchEvent(new Event(event));
    };
    use('Line length', '90', 'input');
    await new Promise((done) => requestAnimationFrame(done));
    use('Pictures side by side', 'rows', 'change');
  })()`);
  await expect(site(page).locator('.shell-plates').first()).toBeInViewport({ ratio: 0.3 });
});

test('how posts are arranged goes with the look it was chosen for', async ({ page }) => {
  await world(page);
  await look(page, 'Literary').check();
  await open(page, 'Covers');
  await page.getByLabel('Arrange each post by').selectOption('fixed');
  await look(page, 'Fieldbook').check();
  await expect(page.getByLabel('Arrange each post by')).toHaveValue('adaptive');
});

test('a font from the list shows at once, and one that isn’t there is named', async ({ page }) => {
  const file = readFileSync(
    createRequire(new URL('../../packages/core/package.json', import.meta.url)).resolve(
      'katex/dist/fonts/KaTeX_Main-Regular.woff2',
    ),
  );
  await page.route('https://cdn.jsdelivr.net/fontsource/**', (route) =>
    /\/(lora:vf|dm-serif-display)@latest\//.test(route.request().url())
      ? route.fulfill({
          body: file,
          contentType: 'font/woff2',
          headers: { 'access-control-allow-origin': '*' },
        })
      : route.fulfill({ status: 404 }),
  );
  const { outside } = await world(page);
  await look(page, 'Literary').check();
  await open(page, 'Fonts and sizes');
  expect(outside).toEqual([]); // nothing until a font is picked
  await page.getByLabel('Font for text').selectOption('Lora');
  await expect(site(page).locator('body')).toHaveCSS('font-family', /Lora/);
  const loaded = () =>
    page.evaluate(
      `[...document.querySelector('#frame').contentDocument.fonts].some((f) => /Lora/.test(f.family) && f.status === 'loaded')`,
    );
  await expect.poll(loaded).toBe(true);
  expect(outside.every((url) => url.startsWith('https://cdn.jsdelivr.net/fontsource/'))).toBe(true);

  // A headline font without a bold is shown as it is drawn, as the built site shows it.
  await page.getByLabel('Font for headlines').selectOption('DM Serif Display');
  const weights = () =>
    page.evaluate(
      `[...document.querySelector('#frame').contentDocument.fonts].filter((f) => /DM Serif/.test(f.family) && f.status === 'loaded').map((f) => f.weight)`,
    );
  await expect.poll(weights).toContain('400 900');

  await page.getByLabel('Font for headlines').selectOption('Another font…');
  await page.getByLabel('Name of the headline font').fill('No Such Font');
  await page.getByLabel('Name of the headline font').press('Tab');
  await expect(page.getByText('No Such Font didn’t load')).toBeVisible();
});

test('on a phone the design stays in view above the settings, at a size that can be read', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await world(page);
  const stage = page.locator('#stage');
  await expect(page.locator('#views input[value="phone"]')).toBeChecked();
  await expect(stage).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Mix a new look' })).toBeInViewport({ ratio: 1 });

  await look(page, 'Fieldbook').check();
  await open(page, 'Covers');
  await page.getByLabel('Tallest it can be on a phone').scrollIntoViewIfNeeded();
  await page.getByLabel('Tallest it can be on a phone').fill('30');
  await expect(stage).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel('Tallest it can be on a phone')).toBeInViewport({ ratio: 1 });
  await expect(site(page).locator('.shell-opener img')).toBeInViewport();
  // The strip ends where the phone's screen does.
  const [inside, drawn] = await page.evaluate<[number, number]>(
    `[document.getElementById('stage').scrollHeight, document.getElementById('frame').getBoundingClientRect().height]`,
  );
  expect(Math.abs(inside - drawn)).toBeLessThanOrEqual(1);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the screen is accessible in ${scheme}, with every group open`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await world(page);
    await look(page, 'Fieldbook').check();
    for (const summary of await page.locator('#groups summary').all()) await summary.click();
    const { violations } = await new AxeBuilder({ page }).exclude('#frame').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
    await page.setViewportSize({ width: 320, height: 700 });
    const wider = () => page.evaluate('document.documentElement.scrollWidth - innerWidth');
    expect(await wider()).toBeLessThanOrEqual(0);
  });
}

// CP-0001: the installed themes in one list, and a save that leaves out what only repeats a theme, so
// the next one brings its own look.
test('a theme brings its look, and the writer’s own choices stay', async ({ page }) => {
  const { github } = await world(page, {
    themed: true,
    files: {
      [DESIGN]: JSON.stringify({
        colors: { light: { background: '#fbfaf7', accent: '#7a1f5c' } },
        fonts: { body: null, heading: null },
        measure: 60,
        radius: 4,
        mine: 'kept',
      }),
    },
  });
  const themes = page.getByLabel('Theme', { exact: true });
  await expect(themes.locator('option')).toHaveText(['Default', 'ink']);
  await themes.selectOption('ink');
  await open(page, 'Colours');
  await expect(page.getByLabel('Background, light: code')).toHaveValue('#ffffff');
  await expect(page.getByLabel('Links and buttons, light: code')).toHaveValue('#7a1f5c');
  await expect(site(page).locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => saved(github))
    .toEqual({ theme: 'ink', colors: { light: { accent: '#7a1f5c' } }, measure: 60, mine: 'kept' });
});

test('a theme that is gone is named, with a way back', async ({ page }) => {
  const { github } = await world(page, { files: { [DESIGN]: '{ "theme": "gone" }' } });
  const themes = page.getByLabel('Theme', { exact: true });
  await expect(themes).toHaveValue('gone');
  await themes.selectOption('default');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saved(github)).toEqual({});
});

test('the editor opens the screen beside the posts', async ({ page }) => {
  await useTestRepo(page);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page
    .getByRole('radio', { name: 'Design' })
    .or(page.getByRole('link', { name: 'Design' }))
    .first()
    .click();
  await expect(
    page
      .locator('iframe')
      .first()
      .contentFrame()
      .getByRole('radio', { name: /^Literary/ }),
  ).toBeVisible();
});
