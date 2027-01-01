// CP-0008, slice 3: the Blocks page in a real browser under the admin's own policy, against an
// in-memory GitHub (tests/fixtures/github.ts). No token, no network, and any request the fake
// doesn't know fails the test.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { FakeGitHub } from '../fixtures/github.js';
import { useTestRepo, writeOpfs } from './admin.js';
import { expect, test, type Page, type Route } from './test.js';

const example = (path: string) =>
  readFileSync(new URL(`../../examples/kitchen-sink/${path}`, import.meta.url), 'utf8');
const SEASON = example('src/blocks/rosehip/in-season.block.html');
const QUIZ = example('src/blocks/rosehip/quiz.block.html');
const BOUQUET = example('src/blocks/rosehip/bouquet.block.html');
const TOUR = `---
format: shell-block
version: 1
name: thebrights/tour
title: Tour dates
description: Where the band plays next.
author: The Brights
license: CC0-1.0
tier: template
fields:
  - name: dates
    label: Dates
    widget: list
    fields:
      - { name: town, label: Town, widget: string }
      - { name: hall, label: Hall, widget: string, required: false }
example:
  dates:
    - { town: Leeds, hall: Brudenell }
---
<ul class="dates">{{#dates}}<li><strong>{{town}}</strong> {{hall}}</li>{{/dates}}</ul>
<style>.dates { list-style: none }</style>
`;
const TOUR_PATH = 'src/blocks/thebrights/tour.block.html';
const sum = (text: string) => createHash('sha256').update(text).digest('hex');

const tour = (hall = '') =>
  `\n\`\`\`block thebrights/tour\ndates:\n  - town: Leeds\n${hall}\`\`\`\n`;
const post = (title: string, extra: string, body: string) =>
  `---\ntitle: ${title}\ndate: 2026-01-01\n${extra}---\nWords.\n${body}`;
const FILES: Record<string, string> = {
  'src/blocks/rosehip/in-season.block.html': SEASON,
  'src/blocks/rosehip/quiz.block.html': QUIZ,
  'src/content/posts/spring/index.md': post('Spring tour', '', `${tour()}\n${tour()}`),
  'src/content/posts/news/index.md': post('News', '', '\n```block menu\nsections: []\n```\n'),
  'src/content/posts/secret/index.md': post('Secret gig', 'visibility: unlisted\n', tour()),
  'src/content/posts/plan/index.md': post('Next year', 'draft: true\n', tour()),
  'src/content/posts/later/index.md': post('Later', '', tour()).replace('2026-01-01', '2099-01-01'),
  'src/content/pages/about.md': `---\ntitle: About us\n---\n${tour()}`,
};

interface World {
  github: FakeGitHub;
  outside: string[];
  /** Holds every answer for a path until it is let go. */
  hold: (pattern: RegExp) => () => void;
}

async function world(
  page: Page,
  { files = FILES, waits = true, signedIn = true } = {},
): Promise<World> {
  const github = new FakeGitHub(files, {
    repo: 'thebrights/site',
    branch: 'main',
    token: 'a-token',
  });
  const outside: string[] = [];
  const held: { pattern: RegExp; free: Promise<void> }[] = [];
  page.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url());
    if (
      protocol.startsWith('http') &&
      !['localhost', '127.0.0.1', 'api.github.com'].includes(hostname)
    )
      outside.push(request.url());
  });
  await page.route('https://api.github.com/**', async (route: Route) => {
    const request = route.request();
    const answer = github.answer({
      method: request.method(),
      url: request.url(),
      authorization: await request.headerValue('authorization'),
      body: request.postData(),
    });
    await held.find((h) => h.pattern.test(request.url()))?.free;
    if (answer === null) await route.abort();
    else
      await route.fulfill({
        status: answer.status,
        body: answer.body,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
      });
  });
  await page.route('**/admin/blocks/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /<main id="blocks"[^>]*>/,
      `<main id="blocks" data-repo="thebrights/site" data-branch="main" data-folder=""${waits ? ' data-waits' : ''}>`,
    );
    await route.fulfill({ response, body });
  });
  if (signedIn)
    await page.addInitScript(
      `localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'a-token' }))`,
    );
  return {
    github,
    outside,
    hold: (pattern) => {
      let let_go: () => void = () => undefined;
      held.push({ pattern, free: new Promise((resolve) => (let_go = resolve)) });
      return () => {
        held.length = 0;
        let_go();
      };
    },
  };
}

const dialog = (page: Page) => page.getByRole('dialog');
const card = (page: Page, title: string) =>
  page
    .getByRole('region', { name: 'Your blocks' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
async function upload(page: Page, text: string): Promise<void> {
  await page.getByLabel('Block file').setInputFiles({
    name: 'tour.block.html',
    mimeType: 'text/html',
    buffer: Buffer.from(text),
  });
}
const ready = (page: Page) =>
  expect(page.getByRole('heading', { name: 'Add a block' })).toBeVisible();
async function open(page: Page): Promise<void> {
  await page.goto('/admin/blocks/');
  await ready(page);
}
/** The next build: the live site now has these blocks. */
async function publish(page: Page, sources: string[]): Promise<void> {
  const { readBlockSource } = await import('../../packages/core/dist/markdown/block-draw.js');
  const kinds = sources.map((source) => {
    const read = readBlockSource(source);
    if (!read.ok) throw new Error('bad block');
    return read.block.info;
  });
  await page.unroute('**/admin/preview/data.json');
  await page.route('**/admin/preview/data.json', async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { blocks: { kinds: unknown; hashes: unknown } };
    data.blocks.kinds = kinds;
    data.blocks.hashes = Object.fromEntries(kinds.map((k, i) => [k.name, sum(sources[i] ?? '')]));
    await route.fulfill({ response, json: data });
  });
}

test('a writer adds a block, sees it go live, updates it and removes it', async ({ page }) => {
  const { github, outside } = await world(page);
  await open(page);
  // Posts used it before it was here, or after it was removed.
  await expect(page.getByRole('heading', { name: 'Missing blocks' })).toBeVisible();
  await expect(card(page, 'One-question quiz')).toContainText('On your site.');

  await upload(page, TOUR);
  await expect(dialog(page)).toContainText('Where the band plays next.');
  await expect(dialog(page)).toContainText(TOUR_PATH);
  await expect(dialog(page)).toContainText('CC0-1.0');
  await expect(dialog(page)).toContainText('Dates: a list of Town and Hall');
  const drawn = page.frameLocator('iframe[title="Tour dates: example"]');
  await expect(drawn.getByText('Leeds')).toBeVisible();
  await expect(drawn.locator('.dates, [class*=dates]').first()).toHaveCSS(
    'list-style-type',
    'none',
  );
  await page.getByRole('button', { name: 'Add this block' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#status')).toContainText('Tour dates is saved.');
  await expect(page.locator('#status')).toContainText('Press Publish Changes');
  await expect(page.locator('#status')).toBeFocused();
  expect(github.head.files.get(TOUR_PATH)).toBe(TOUR);
  expect(github.head.message).toBe('[skip ci] Add block “thebrights/tour”');
  await expect(card(page, 'Tour dates')).toContainText('not on your site yet');
  await expect(page.getByRole('heading', { name: 'Missing blocks' })).toBeHidden();

  // Every use, with what isn't public marked, and only here.
  await card(page, 'Tour dates').getByText('Used in 5 posts and pages').click();
  await expect(card(page, 'Tour dates').getByRole('listitem')).toHaveText([
    'About us',
    'Later (scheduled)',
    'Next year (draft)',
    'Secret gig (unlisted)',
    'Spring tour, 2 times',
  ]);
  await expect(card(page, 'Tour dates').getByRole('link', { name: 'Secret gig' })).toHaveAttribute(
    'href',
    '/admin/#/collections/posts/entries/secret/index',
  );

  await publish(page, [SEASON, QUIZ, TOUR]);
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(card(page, 'Tour dates')).toContainText('On your site.');

  // A version that would break posts can't be saved.
  const needsHall = TOUR.replace(
    'label: Hall, widget: string, required: false',
    'label: Hall, widget: string',
  );
  await upload(page, needsHall);
  await expect(dialog(page)).toContainText('doesn’t fit posts you have');
  await expect(dialog(page)).toContainText('Next year (draft), block 1: Dates 1 → Hall is missing');
  await expect(page.getByRole('button', { name: 'Update this block' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  expect(github.commits).toHaveLength(2);

  // One that fits can.
  const better = TOUR.replace('Tour dates', 'On tour');
  await upload(page, better);
  await page.getByRole('button', { name: 'Update this block' }).click();
  await expect(card(page, 'On tour')).toContainText('New version saved, not on your site yet.');
  expect(github.head.files.get(TOUR_PATH)).toBe(better);

  await card(page, 'On tour').getByRole('button', { name: 'Remove: On tour' }).click();
  await expect(dialog(page).getByRole('listitem')).toHaveCount(5);
  await expect(dialog(page)).toContainText('show as a plain list');
  await page.getByRole('button', { name: 'Remove this block' }).click();
  await expect(page.locator('#status')).toContainText('On tour is removed.');
  expect(github.head.files.has(TOUR_PATH)).toBe(false);
  expect(github.head.files.size).toBe(Object.keys(FILES).length);
  await expect(card(page, 'Tour dates')).toContainText('Removed. It stays on your site until');

  // And back again.
  await page.getByText('Paste a block instead').click();
  await page.getByLabel('The whole text of the file').fill(TOUR);
  await page.getByRole('button', { name: 'Check this block' }).click();
  await page.getByRole('button', { name: 'Add this block' }).click();
  await expect(card(page, 'Tour dates')).toContainText('On your site.');
  expect(outside).toEqual([]);
});

test('a link to a post or page opens it in the editor', async ({ page, context }) => {
  await world(page, { files: { ...FILES, [TOUR_PATH]: TOUR } });
  await open(page);
  await card(page, 'Tour dates').getByText('Used in 5 posts and pages').click();
  const links = await Promise.all(
    ['Secret gig', 'About us'].map(async (title) => ({
      title,
      href: await card(page, 'Tour dates').getByRole('link', { name: title }).getAttribute('href'),
    })),
  );
  const editor = await context.newPage();
  await useTestRepo(editor);
  const config = await (await editor.request.get('/admin/config.yml')).text();
  const folder = /folder: (\S*)src\/content\/posts/.exec(config)?.[1] ?? '';
  await editor.goto('/admin/');
  for (const path of ['src/content/posts/secret/index.md', 'src/content/pages/about.md'])
    await writeOpfs(editor, folder + path, FILES[path] ?? '');
  await editor.evaluate(`localStorage.removeItem('sveltia-cms.user')`);
  await editor.reload();
  await editor.getByRole('button', { name: /Test Repository/ }).click();
  await expect(editor.getByRole('radio', { name: 'Blocks' })).toBeVisible();
  for (const { title, href } of links) {
    await editor.goto(href ?? '');
    await expect(editor.locator('[data-key-path="title"] input').first()).toHaveValue(title);
  }
});

test('a block in many posts lists ten, with the rest behind a line', async ({ page }) => {
  const many = Object.fromEntries(
    Array.from({ length: 42 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return [`src/content/posts/gig-${n}/index.md`, post(`Gig ${n}`, '', tour())];
    }),
  );
  await world(page, { files: { [TOUR_PATH]: TOUR, ...many } });
  await open(page);
  const links = card(page, 'Tour dates').getByRole('link');
  await expect(links).toHaveCount(0);
  await card(page, 'Tour dates').getByText('Used in 42 posts and pages').click();
  await expect(links).toHaveCount(10);
  await card(page, 'Tour dates').getByText('32 more', { exact: true }).click();
  await expect(links).toHaveCount(42);
  await expect(links.last()).toHaveText('Gig 42');

  await card(page, 'Tour dates').getByRole('button', { name: 'Remove: Tour dates' }).click();
  await expect(dialog(page).getByRole('link')).toHaveCount(10);
  await expect(dialog(page).getByText('32 more', { exact: true })).toBeVisible();
});

test('the live site’s blocks and core’s own show before GitHub answers', async ({ page }) => {
  const { hold } = await world(page);
  const release = hold(/api\.github\.com/);
  await page.goto('/admin/blocks/');
  await expect(card(page, 'One-question quiz')).toContainText('On your site.');
  const included = page.getByRole('region', { name: 'Blocks that come with Shinuchi' });
  await expect(included.getByRole('heading', { level: 3 })).toHaveCount(13);
  // Each says what it is for.
  for (const text of await included.getByRole('listitem').locator('p').allTextContents())
    expect(text).not.toBe('');
  await expect(page.locator('#status')).toHaveText('Reading your blocks…');
  // A block chosen meanwhile waits for the check against every post.
  await upload(page, TOUR);
  await expect(dialog(page)).toBeHidden();
  release();
  await expect(dialog(page)).toContainText('Where the band plays next.');
  await expect(page.locator('#status')).toHaveText('');
});

test('without Publish Changes a save builds by itself', async ({ page }) => {
  const { github } = await world(page, { waits: false });
  await open(page);
  await upload(page, TOUR);
  await page.getByRole('button', { name: 'Add this block' }).click();
  await expect(page.locator('#status')).toContainText('Your site is updating.');
  expect(github.head.message).toBe('Add block “thebrights/tour”');
});

test('something saved meanwhile stops the save, and the block is checked again', async ({
  page,
}) => {
  const { github } = await world(page, { files: { ...FILES, [TOUR_PATH]: TOUR } });
  await open(page);
  const noHall = TOUR.replace(
    '      - { name: hall, label: Hall, widget: string, required: false }\n',
    '',
  )
    .replace(', hall: Brudenell', '')
    .replace(' {{hall}}', '');
  await upload(page, noHall);
  await expect(page.getByRole('button', { name: 'Update this block' })).toBeEnabled();
  // A post that uses the field the new version drops.
  github.write(
    'src/content/posts/new/index.md',
    post('Just written', '', tour('    hall: Fulford\n')),
  );
  const { head } = github;
  await page.getByRole('button', { name: 'Update this block' }).click();
  await expect(dialog(page)).toContainText('Something else was saved to your site just now');
  await expect(dialog(page)).toContainText(
    'Just written, block 1: Dates 1 → Hall would no longer show',
  );
  await expect(page.getByRole('button', { name: 'Update this block' })).toBeDisabled();
  expect(github.head).toBe(head);
});

test('a lost answer never saves twice, and a failure can be tried again', async ({ page }) => {
  const { github } = await world(page);
  await open(page);
  await upload(page, TOUR);
  const add = page.getByRole('button', { name: 'Add this block' });
  github.next = 'drop';
  await add.click();
  await expect(dialog(page).getByRole('alert')).toContainText("GitHub didn't answer");
  expect(github.commits).toHaveLength(1);
  github.next = 'lost';
  await add.click();
  await expect(page.locator('#status')).toContainText('Tour dates is saved.');
  expect(github.commits).toHaveLength(2);
});

test('while it saves, nothing can be pressed twice or closed', async ({ page }) => {
  const { github, hold } = await world(page);
  await open(page);
  await upload(page, TOUR);
  const add = page.locator('#dialog-go');
  await expect(add).toBeEnabled();
  const release = hold(/graphql/);
  await add.dblclick();
  await expect(add).toHaveText('Saving…');
  await expect(add).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeVisible();
  release();
  await expect(page.locator('#status')).toContainText('Tour dates is saved.');
  expect(github.commits).toHaveLength(2);
});

const CATALOGUE = [
  { source: TOUR, name: 'thebrights/tour', title: 'Tour dates', category: 'Music' },
  {
    source: QUIZ.replace('One-question quiz', 'Quiz, second edition'),
    name: 'rosehip/quiz',
    title: 'Quiz, second edition',
    category: 'Teaching',
  },
].map(({ source, ...rest }) => ({
  source,
  entry: {
    ...rest,
    description: `${rest.title}, for your posts.`,
    license: 'CC0-1.0',
    tier: 'template',
    file: `blocks/${rest.name}.block.html`,
    sha256: sum(source),
    updated: '2026-12-20',
    maintainers: ['newkeeper'],
    formerly: rest.category === 'Music' ? ['thebrights'] : [],
  },
}));
const galleryFiles = (advisories: object[] = []) =>
  new Map([
    ['catalogue.json', JSON.stringify({ version: 1, entries: CATALOGUE.map((c) => c.entry) })],
    ['advisories.json', JSON.stringify({ version: 1, advisories })],
    ...CATALOGUE.map((c) => [c.entry.file, c.source] as const),
  ]);

test('the gallery offers blocks, newer versions and warnings', async ({ page }) => {
  const { github } = await world(page);
  github.gallery = galleryFiles([
    {
      name: 'rosehip/quiz',
      sha256: [sum(QUIZ)],
      date: '2026-12-21',
      message: 'Its answers are wrong.',
    },
  ]);
  await open(page);
  const gallery = page.getByRole('list', { name: 'From the gallery' });
  await expect(gallery.getByRole('heading')).toHaveText(['Quiz, second edition', 'Tour dates']);
  await expect(gallery).toContainText('Now kept by newkeeper, before by thebrights');
  await expect(card(page, 'One-question quiz')).toContainText('Its answers are wrong.');
  await page.getByLabel('Category').selectOption('Music');
  await expect(gallery.getByRole('heading')).toHaveText(['Tour dates']);
  await gallery.getByRole('button', { name: 'Look at it: Tour dates' }).click();
  await page.getByRole('button', { name: 'Add this block' }).click();
  await expect(gallery).toContainText('You have this block.');
  expect(github.head.files.get(TOUR_PATH)).toBe(TOUR);
  await card(page, 'One-question quiz')
    .getByRole('button', { name: /See the gallery/ })
    .click();
  await expect(page.getByRole('button', { name: 'Update this block' })).toBeEnabled();
});

test('a gallery that is closed, down or tampered with leaves the site’s blocks alone', async ({
  page,
}) => {
  const { github } = await world(page);
  await open(page);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#blocks')).not.toContainText(/the gallery/i, { useInnerText: true });
  github.gallery = new Map([
    ['catalogue.json', '<html>'],
    ['advisories.json', ''],
  ]);
  await page.reload();
  await ready(page);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#blocks')).not.toContainText(/the gallery/i, { useInnerText: true });
  await expect(card(page, 'One-question quiz')).toContainText('On your site.');
  github.gallery = galleryFiles().set(
    'blocks/thebrights/tour.block.html',
    TOUR.replace('Leeds', 'York'),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Look at it: Tour dates' }).click();
  await expect(page.locator('#problems')).toContainText('The gallery changed');
  await expect(dialog(page)).toBeHidden();
});

test('a late answer never replaces a newer choice', async ({ page }) => {
  const { github, hold } = await world(page);
  github.gallery = galleryFiles();
  await open(page);
  const look = page.getByRole('button', { name: 'Look at it: Tour dates' });
  await expect(look).toBeVisible();
  const release = hold(/tour\.block\.html/);
  await look.click();
  await upload(page, SEASON.replace('In season this week', 'In season'));
  await expect(dialog(page).getByRole('heading', { name: 'In season', exact: true })).toBeVisible();
  const answered = page.waitForResponse(/tour\.block\.html/);
  release();
  await answered;
  await page.evaluate('new Promise((done) => setTimeout(done, 300))');
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('In season');
  await page.getByRole('button', { name: 'Update this block' }).click();
  await expect(page.locator('#status')).toContainText('In season is saved.');
  expect(github.head.files.has(TOUR_PATH)).toBe(false);
});

test('a hostile file is refused or shown harmlessly', async ({ page }) => {
  const { github, outside } = await world(page);
  const messages: string[] = [];
  page.on('dialog', (d) => {
    messages.push(d.message());
    void d.dismiss();
  });
  await open(page);
  await upload(page, '<script>alert(1)</script>');
  await expect(page.locator('#problems')).toContainText('This block can’t be added');
  await expect(page.locator('#problems')).toBeFocused();
  const nasty = TOUR.replace('title: Tour dates', 'title: "<img src=x onerror=alert(2)>"')
    .replace('Where the band plays next.', '</p><script>alert(3)</script>')
    .replace('town: Leeds', 'town: "<img src=x onerror=alert(4)>"')
    .replace(
      '<ul class="dates">',
      '<img src="https://thief.example/a.png" alt="" onerror="alert(5)"><a href="javascript:alert(6)">x</a><script>alert(7)</script><iframe src="https://thief.example"></iframe><ul class="dates">',
    )
    .replace(
      '<style>',
      '<style>@import "https://thief.example/a.css"; body { background: url(https://thief.example/b) }',
    );
  await upload(page, nasty);
  await expect(dialog(page)).toContainText('aren’t allowed, so your site leaves them out');
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(
    '<img src=x onerror=alert(2)>',
  );
  await expect(dialog(page).locator('script, img')).toHaveCount(0);
  const frame = page.locator('dialog iframe');
  await expect(frame).toHaveAttribute('sandbox', '');
  await expect(page.frameLocator('dialog iframe').locator('script, iframe')).toHaveCount(0);
  await page.evaluate('new Promise((done) => setTimeout(done, 300))');
  expect(messages).toEqual([]);
  expect(outside).toEqual([]);
  expect(github.commits).toHaveLength(1);
});

test('a block with its own code needs the writer’s word, and never runs here', async ({ page }) => {
  const { github, outside } = await world(page);
  const ran: string[] = [];
  page.on('dialog', (d) => {
    ran.push(d.message());
    void d.dismiss();
  });
  await open(page);
  const sealed = BOUQUET.replace('<script>', "<script>alert('ran');");
  await upload(page, sealed);
  const add = page.getByRole('button', { name: 'Add this block' });
  await expect(dialog(page)).toContainText('This block runs its maker’s code');
  await expect(dialog(page)).toContainText(
    'In some browsers it could still send out a reader’s IP address and anything they type',
  );
  await expect(dialog(page)).toContainText('keep their device busy');
  await expect(dialog(page).locator('iframe')).toHaveCount(0);
  await expect(add).toBeDisabled();
  // Refusing changes nothing.
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(github.commits).toHaveLength(1);
  await upload(page, sealed);
  const trust = page.getByRole('checkbox', { name: 'I trust whoever made this block' });
  await expect(trust).not.toBeChecked();
  await trust.check();
  await trust.uncheck();
  await expect(add).toBeDisabled();
  await trust.check();
  await add.click();
  await expect(page.locator('#status')).toContainText('Bouquet price is saved.');
  await expect(card(page, 'Bouquet price')).toContainText('Runs its own code, sealed off');
  expect(github.head.files.get('src/blocks/rosehip/bouquet.block.html')).toBe(sealed);
  // New code is a new decision, and it isn't live until its own file is.
  await upload(page, sealed.replace("alert('ran')", "alert('again')"));
  await expect(dialog(page)).toContainText('This version runs its maker’s code');
  await expect(page.getByRole('button', { name: 'Update this block' })).toBeDisabled();
  expect(ran).toEqual([]);
  expect(outside).toEqual([]);
});

test('a module’s blocks are listed, can’t be removed here, and keep their names', async ({
  page,
}) => {
  const { github } = await world(page);
  await open(page);
  const bed = card(page, 'Flower bed');
  await expect(bed).toContainText('almanac/bed · From a module your site’s developer added');
  await expect(bed).toContainText('Only your site’s developer can remove it.');
  await expect(bed.getByRole('button')).toHaveCount(0);
  await upload(page, TOUR.replace(/^name: .*$/m, 'name: almanac/bed'));
  await expect(page.locator('#problems')).toContainText(
    'a module of your site already has a block called almanac/bed',
  );
  expect(github.commits).toHaveLength(1);
});

test('signed out, or with GitHub down, the page changes nothing', async ({ page }) => {
  const { github } = await world(page, { signedIn: false });
  await page.goto('/admin/blocks/');
  await expect(page.locator('#status')).toContainText('Sign in to the editor');
  await expect(page.getByRole('heading', { name: 'One-question quiz' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add a block' })).toBeHidden();
  await expect(page.locator('body')).not.toContainText('Secret gig');
  expect(github.asked).toEqual([]);
  await page.evaluate(
    `localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'a-token' }))`,
  );
  github.truncateTree = true;
  await page.reload();
  await expect(page.locator('#message')).toContainText('only part of your repository');
  await expect(page.getByRole('heading', { name: 'Add a block' })).toBeHidden();
});

test('a sign-in that has ended is renewed once, and the block is still saved', async ({ page }) => {
  const { github } = await world(page, { signedIn: false });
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
  await open(page);
  await upload(page, TOUR);
  await page.getByRole('button', { name: 'Add this block' }).click();
  await expect(page.locator('#status')).toContainText('Press Publish Changes');
  expect(github.head.files.get(TOUR_PATH)).toBe(TOUR);
  expect(github.commits).toHaveLength(2);
  expect(renewals).toEqual([{ grant_type: 'refresh_token', refresh_token: 'ghr_1' }]);
  // The page's first two requests go together, so both may carry the ended one; no other does.
  expect(github.refused).toBeLessThanOrEqual(2);
});

test('the page works from the keyboard and gives focus back', async ({ page, browserName }) => {
  await world(page);
  await open(page);
  const remove = page.getByRole('button', { name: 'Remove: One-question quiz' });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(dialog(page)).toHaveAccessibleName('Remove One-question quiz?');
  // On a Mac, Safari's Tab stops only at fields, and Option with it at buttons too.
  const mac = browserName === 'webkit' && process.platform === 'darwin';
  await page.keyboard.press(mac ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(remove).toBeFocused();
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`the page passes axe at 320 px in ${colorScheme}`, async ({ page }) => {
    const { github } = await world(page);
    github.gallery = galleryFiles([
      { name: 'rosehip/quiz', sha256: [], date: '2026-12-21', message: 'Wrong.' },
    ]);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ colorScheme });
    await open(page);
    await expect(page.locator('#gallery-status')).toHaveText('2 blocks');
    const problems = async () =>
      (await new AxeBuilder({ page }).exclude('iframe').analyze()).violations.map(
        (v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`,
      );
    expect(await problems()).toEqual([]);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await upload(page, TOUR.replace('<ul class="dates">', '<h1>x</h1><ul class="dates">'));
    await expect(dialog(page)).toBeVisible();
    expect(await problems()).toEqual([]);
    expect(
      await page.evaluate(
        'document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth',
      ),
    ).toBe(true);
  });

test('the editor’s menu has the page, and nothing private is in the site’s files', async ({
  page,
}) => {
  await useTestRepo(page);
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.getByRole('radio', { name: 'Blocks' }).click();
  await expect(
    page
      .frameLocator('iframe[src*="/admin/blocks/"]')
      .getByRole('heading', { name: 'Your blocks' }),
  ).toBeVisible();
  const html = await (await page.request.get('/admin/blocks/')).text();
  expect(html).not.toMatch(/draft|unlisted|entries\//i);
});
