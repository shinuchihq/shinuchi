// CP-0028: the Changes page in a real browser under the admin's own policy, against an in-memory
// GitHub (tests/fixtures/github.ts) that keeps both branches. What main holds afterwards is checked.
import AxeBuilder from '@axe-core/playwright';
import { FakeGitHub } from '../fixtures/github.js';
import { useTestRepo } from './admin.js';
import { expect, test, type Page } from './test.js';

const post = (title: string, front = '') =>
  `---\nid: ${title.toLowerCase().replace(/\W/g, '')}\ntitle: ${title}\ndate: 2026-01-01\n${front}---\nWords.\n`;
const BOAT = 'src/content/posts/boat/index.md';
const NORTH = 'src/content/posts/north/index.md';
const SALE = 'src/content/posts/sale/index.md';
const DESIGN = 'src/settings/design.json';
const LIVE: Record<string, string> = {
  [BOAT]: post('Folding a boat'),
  'src/content/posts/boat/fold.webp': 'picture one',
  [SALE]: post('Spring sale'),
  'src/content/authors/me.json': '{"name":"Me"}',
  [DESIGN]: '{}',
  'package.json': '{}',
};
/** Saved since, oldest first. */
const SAVES: [string, string | null][] = [
  ['src/content/posts/knots/index.md', post('Notes on knots', 'draft: true\n')],
  [SALE, null],
  [DESIGN, '{"scale":"large"}'],
  [NORTH, post('Boats of the north', 'authors: [ada]\n')],
  ['src/content/authors/ada.json', '{"name":"Ada"}'],
  ['src/content/posts/boat/fold.webp', 'picture two'],
  [BOAT, post('Folding a paper boat')],
  [BOAT, post('Folding a paper boat', 'subtitle: In nine steps\n')],
];

async function world(
  page: Page,
  { saves = SAVES, waits = true, signedIn = true, address = '/admin/changes/' } = {},
): Promise<FakeGitHub> {
  const github = new FakeGitHub(LIVE, { repo: 'o/boats', branch: 'main', token: 'a-token' });
  github.publish();
  const start = Date.now() - saves.length * 3_600_000;
  saves.forEach(([path, text], n) => {
    github.now = new Date(start + n * 3_600_000);
    github.write(path, text);
  });
  github.now = new Date();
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
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': '*',
          'access-control-allow-headers': '*, authorization',
        },
      });
  });
  await page.route('**/_shell/build.json', (route) =>
    route.fulfill({
      json: {
        builtAt: new Date(start - 3_600_000).toISOString(),
        commit: github.live?.oid.slice(0, 12),
        branch: 'live',
      },
    }),
  );
  await page.route('**/admin/changes/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /<main id="changes"[^>]*>/,
      `<main id="changes" data-repo="o/boats" data-branch="main" data-live="live" data-folder=""${waits ? ' data-waits' : ''}>`,
    );
    await route.fulfill({ response, body });
  });
  if (signedIn)
    await page.addInitScript(
      `localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'a-token', login: 'ada' }))`,
    );
  await page.goto(address);
  return github;
}

const list = (page: Page) => page.getByRole('list', { name: 'Saved changes' });
const ask = (page: Page) => page.getByRole('dialog');
const status = (page: Page) => page.locator('#status');

test('lists each thing once, newest first, with drafts apart', async ({ page }) => {
  await world(page);
  await expect(list(page).getByRole('listitem')).toHaveText([
    /^Folding a paper boatPost, changed 1 hour agoUndo$/,
    /^AdaNew author, saved 4 hours agoDelete$/,
    /^Boats of the northNew post, saved 5 hours agoDelete$/,
    /^DesignChanged 6 hours agoUndo$/,
    /^Spring salePost, deleted 7 hours agoUndo$/,
  ]);
  await expect(page.getByRole('region', { name: 'Drafts' }).getByRole('listitem')).toHaveText([
    /^Notes on knotsNew draft, saved 8 hours agoDelete$/,
  ]);
  await expect(page.getByRole('link', { name: 'Folding a paper boat' })).toHaveAttribute(
    'href',
    '/admin/#/collections/posts/entries/boat/index',
  );
  await expect(page.getByText('Spring sale')).not.toHaveRole('link');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  expect(
    await page.evaluate(
      'document.documentElement.scrollWidth <= document.documentElement.clientWidth',
    ),
  ).toBe(true);
});

test('undoes a post with its picture, asks first, and puts it back', async ({ page }) => {
  const github = await world(page);
  const before = new Map(github.head.files);
  const saves = github.commits.length;
  await page.getByRole('button', { name: 'Undo: Folding a paper boat' }).click();
  await expect(ask(page).getByRole('heading')).toHaveText(
    'Undo your changes to “Folding a paper boat”?',
  );
  // Enter keeps the changes, so a second press in haste loses nothing.
  await expect(ask(page).getByRole('button', { name: 'Keep my changes' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ask(page)).toBeHidden();
  expect(github.commits).toHaveLength(saves);

  await page.getByRole('button', { name: 'Undo: Folding a paper boat' }).click();
  await ask(page).getByRole('button', { name: 'Undo' }).click();
  await expect(status(page)).toHaveText('Undone. “Folding a paper boat” is as it is on your site.');
  await expect(status(page)).toBeFocused();
  expect(github.head.message).toBe(
    '[skip ci] Undo the unpublished changes to “Folding a paper boat”',
  );
  expect(github.head.files.get(BOAT)).toBe(LIVE[BOAT]);
  expect(github.head.files.get('src/content/posts/boat/fold.webp')).toBe('picture one');
  expect(github.head.files.get(NORTH)).toBe(before.get(NORTH));
  await expect(list(page).getByRole('listitem')).toHaveCount(4);

  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(status(page)).toHaveText('Put back, as you had saved it.');
  expect([...github.head.files].sort()).toEqual([...before].sort());
  await expect(list(page).getByRole('listitem')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Put it back' })).toBeHidden();
});

test('brings a deleted post back without asking, and takes an author’s post along', async ({
  page,
}) => {
  const github = await world(page);
  await page.getByRole('button', { name: 'Undo: Spring sale' }).click();
  await expect(status(page)).toHaveText('Undone. “Spring sale” is back.');
  expect(github.head.files.get(SALE)).toBe(LIVE[SALE]);

  await page.getByRole('button', { name: 'Delete: Ada' }).click();
  await expect(ask(page)).toContainText(
    '“Boats of the north” is by this author, and your site can’t be published without one.',
  );
  await ask(page).getByRole('button', { name: 'Undo both' }).click();
  await expect(status(page)).toHaveText(
    'Undone: “Ada” and “Boats of the north”. Your site hasn’t changed.',
  );
  expect(github.head.files.has(NORTH)).toBe(false);
  expect(github.head.files.has('src/content/authors/ada.json')).toBe(false);
  // Each undo of this visit can be put back, the last one first.
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(status(page)).toHaveText('Put back, as you had saved them.');
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect.poll(() => github.head.files.has(SALE)).toBe(false);
});

test('undoes everything at once, and leaves the drafts', async ({ page }) => {
  const github = await world(page);
  await page.getByRole('button', { name: 'Undo all 5 changes' }).click();
  await expect(ask(page).getByRole('paragraph')).toHaveText([
    'Everything goes back to how it is on your site now.',
    'This deletes 1 new author, “Ada”; 1 new post, “Boats of the north”.',
    'Your draft stays as it is.',
  ]);
  await ask(page).getByRole('button', { name: 'Undo all' }).click();
  await expect(status(page)).toContainText('Undone: ');
  const knots = 'src/content/posts/knots/index.md';
  expect(Object.fromEntries(github.head.files)).toEqual({
    ...LIVE,
    [knots]: post('Notes on knots', 'draft: true\n'),
  });
  await expect(list(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete: Notes on knots' })).toBeVisible();
});

test('undoes nothing when something was saved meanwhile, and shows the list afresh', async ({
  page,
}) => {
  const github = await world(page);
  await page.getByRole('button', { name: 'Undo: Design' }).click();
  github.write(DESIGN, '{"scale":"small"}');
  await ask(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Something else was saved just now, so nothing was undone. Look at the list again.',
  );
  expect(github.head.files.get(DESIGN)).toBe('{"scale":"small"}');
  await page.getByRole('button', { name: 'Undo: Design' }).click();
  await ask(page).getByRole('button', { name: 'Undo' }).click();
  await expect(status(page)).toContainText('Undone.');
  // Saved again elsewhere, so putting the undo back would lose that.
  github.write(DESIGN, '{"scale":"medium"}');
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(page.getByRole('alert')).toContainText('so nothing was put back');
  expect(github.head.files.get(DESIGN)).toBe('{"scale":"medium"}');
});

test('puts an undo back after an unrelated save', async ({ page }) => {
  const github = await world(page);
  await page.getByRole('button', { name: 'Undo: Design' }).click();
  await ask(page).getByRole('button', { name: 'Undo' }).click();
  await expect(status(page)).toContainText('Undone.');
  github.write('src/content/pages/about.md', post('About'));
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(status(page)).toHaveText('Put back, as you had saved it.');
  await expect(page.getByRole('alert')).toBeHidden();
  expect(github.head.files.get(DESIGN)).toBe('{"scale":"large"}');
  expect(github.head.files.has('src/content/pages/about.md')).toBe(true);
});

test('shows an update from GitHub without a button, and says when nothing waits', async ({
  page,
}) => {
  const github = await world(page, { saves: [['package.json', '{"updated":true}']] });
  await expect(list(page).getByRole('listitem')).toHaveText([
    /^Files changed on GitHubpackage\.json\. This is an update/,
  ]);
  await expect(list(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Undo all/ })).toBeHidden();
  github.publish();
  await page.reload();
  await expect(status(page)).toHaveText('Everything you’ve saved is on your site.');
});

test('says why it has no list', async ({ page }) => {
  await world(page, { signedIn: false });
  await expect(status(page)).toHaveText('Sign in to the editor to see your changes.');
  await page.unroute('**/admin/changes/');
  const github = await world(page, { waits: false });
  await expect(status(page)).toContainText('goes live by itself');
  expect(github.asked).toEqual([]);
});

test('in the editor, the line leads here, and leaving after an undo loads the editor again', async ({
  page,
}) => {
  await useTestRepo(page);
  await page.route('**/admin/shell-admin.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/"repo":(null|"[^"]*")/, '"repo":"o/boats"')
      .replace(/"branch":(null|"[^"]*")/, '"branch":"main"')
      .replace(/"live":"[^"]*","folder":"[^"]*"/, '"live":"live","folder":""')
      .replace(/"publishChanges":\w+/, '"publishChanges":true')
      // The build leaves the page out of the menu where saves don't wait, as on this branch.
      .replace(
        "  CMS.registerCustomPage({ id: 'design'",
        "  CMS.registerCustomPage({ id: 'changes', label: 'Changes', icon: 'undo', url: '/admin/changes/' });\n  CMS.registerCustomPage({ id: 'design'",
      );
    await route.fulfill({ response, body });
  });
  // Sveltia's test backend writes its own sign-in, without a token, each time the editor loads.
  const signIn = () =>
    page.evaluate(
      `localStorage.setItem('sveltia-cms.user', JSON.stringify({ ...JSON.parse(localStorage.getItem('sveltia-cms.user') ?? '{}'), token: 'a-token', login: 'ada' }))`,
    );
  const github = await world(page, { address: '/admin/', signedIn: false });
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.getByRole('button', { name: 'New Post' }).waitFor();
  await signIn();
  await page.reload();
  const line = page.locator('#shell-status');
  // Two saves of the boat are one change, and the draft counts too.
  await expect(line).toContainText('6 saved changes not published yet');
  await page.getByRole('button', { name: 'New Post' }).waitFor();
  await signIn();
  await line.getByRole('link', { name: 'See or undo them' }).click();
  const frame = page.frameLocator('iframe[title="Changes"]');
  await frame.getByRole('button', { name: 'Undo: Design' }).click();
  await frame.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(frame.locator('#status')).toContainText('Undone.');
  expect(github.head.files.get(DESIGN)).toBe('{}');
  await expect(line).toContainText('5 saved changes not published yet', { timeout: 15_000 });
  const loaded = page.waitForEvent('load');
  await page.evaluate(`location.hash = '#/collections/posts'`);
  await loaded;
});
