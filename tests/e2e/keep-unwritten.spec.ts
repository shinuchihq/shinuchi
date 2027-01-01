// A post file without a draft or email.send line, edited in the editor (§9.5; interfaces.md: the
// editor pre-fills email.send on new posts only). Sveltia fills each field's default into an existing
// post that lacks it, which would save the post as a draft and as an email; the editor reads the
// file on GitHub before saving and keeps what the build made of it. GitHub here is a stand-in that
// answers with the same file the test backend holds.
import { openingField, translationField } from '../../packages/core/dist/cms/config.js';
import { readOpfs, scrollTo, useTestRepo, writeOpfs } from './admin.js';
import { expect, test, type Page } from './test.js';

const SLUG = 'unwritten-fixture';
const HAND_WRITTEN = `---
id: unwrittenfixture00000001
title: Written by hand
date: 2026-11-23T09:00:00Z
---

Body.
`;

async function postPath(page: Page): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const folder = /- name: posts\n(?: {4}.*\n)*? {4}folder: (\S+)/.exec(config)?.[1];
  if (folder === undefined) throw new Error('config.yml has no posts folder');
  return `${folder}/${SLUG}/index.md`;
}

interface Editing {
  /** GitHub's status, or 200. */
  answer?: () => number;
  change?: (config: string) => string;
  /** Fields the form must be showing before the save. */
  shown?: readonly string[];
}

/** Opens a post with this file and edits its title, unsaved. */
async function editTitle(
  page: Page,
  file: string,
  { answer = () => 200, change, shown = [] }: Editing = {},
): Promise<string> {
  await useTestRepo(page, change);
  const path = await postPath(page);
  await page.route('https://api.github.com/repos/**', (route) =>
    route.request().url().includes(`/contents/${path}`)
      ? route.fulfill(answer() === 200 ? { body: file } : { status: answer() })
      : route.fulfill({ status: 404 }),
  );
  await page.goto('/admin/');
  await writeOpfs(page, path, file);
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/posts');
  await page.getByText('Written by hand').first().click();
  const title = page.locator('[data-key-path="title"] input').first();
  await title.fill('Written by hand, edited');
  for (const field of shown) await scrollTo(page, field);
  // The test backend signs in without a token; the check asks GitHub with the writer's. Set it once
  // the post is open, so the sign-in can't write over it.
  await page.evaluate(`(() => {
    const user = JSON.parse(localStorage.getItem('sveltia-cms.user') ?? '{}');
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ ...user, token: 'fixture' }));
  })()`);
  return path;
}

async function saveTitleEdit(page: Page, file: string, editing?: Editing): Promise<string> {
  const path = await editTitle(page, file, editing);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect
    .poll(() => readOpfs(page, path).catch(() => ''), { timeout: 15_000 })
    .toContain('edited');
  return readOpfs(page, path);
}

test('an edited post without draft or email lines stays live and unsent', async ({ page }) => {
  const saved = await saveTitleEdit(page, HAND_WRITTEN);
  expect(saved).toMatch(/^draft: false$/m);
  expect(saved).toMatch(/^email:\n(?: {2}.*\n)*? {2}send: false$/m);
  await expect(page.locator('#shell-status')).toContainText('Send as email off');
});

test('an edited post keeps the lines its file has', async ({ page }) => {
  const file = HAND_WRITTEN.replace(
    'date: 2026-11-23T09:00:00Z\n',
    'date: 2026-11-23T09:00:00Z\ndraft: true\nemail:\n  send: true\n',
  );
  const saved = await saveTitleEdit(page, file);
  expect(saved).toMatch(/^draft: true$/m);
  expect(saved).toMatch(/^ {2}send: true$/m);
});

test('a post keeps its opening and translation while the site has no look (CP-0023)', async ({
  page,
}) => {
  // Sveltia writes keys it has no field for in alphabetical order.
  const lines = 'composition: split\ntranslation:\n  from: es\n  show: stacked\n';
  const saved = await saveTitleEdit(page, HAND_WRITTEN.replace('---\n\n', `${lines}---\n\n`));
  expect(saved).toContain(lines);
});

test('a look adds no opening or translation to a post that has none (CP-0023)', async ({
  page,
}) => {
  const fields = [openingField, translationField]
    .map((field) => `      - ${JSON.stringify(field)}\n`)
    .join('');
  const withLook = (body: string) =>
    body.replace(/( {2}- name: posts\n(?: {4}.*\n)*? {4}fields:\n)/, `$1${fields}`);
  const saved = await saveTitleEdit(page, HAND_WRITTEN, {
    change: withLook,
    shown: ['composition', 'translation'],
  });
  expect(saved).not.toContain('composition');
  expect(saved).not.toContain('translation');
});

for (const { name, file, saved } of [
  {
    name: 'neither line',
    file: HAND_WRITTEN,
    saved: [/^draft: false$/m, /^ {2}send: false$/m],
  },
  {
    name: 'only a Draft line',
    file: HAND_WRITTEN.replace('00Z\n---', '00Z\ndraft: false\n---'),
    saved: [/^draft: false$/m, /^ {2}send: false$/m],
  },
]) {
  test(`a post with ${name} isn’t saved until GitHub shows its file`, async ({ page }) => {
    let answer = 503;
    const path = await editTitle(page, file, { answer: () => answer });
    await page.getByRole('button', { name: 'Save' }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog).toContainText('We couldn’t check the saved Draft and email settings.');
    await dialog.getByRole('button', { name: 'OK' }).click();
    expect(await readOpfs(page, path)).toBe(file);
    await expect(page.locator('[data-key-path="title"] input').first()).toHaveValue(
      'Written by hand, edited',
    );

    answer = 200;
    await page.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => readOpfs(page, path).catch(() => ''), { timeout: 15_000 })
      .toContain('edited');
    const after = await readOpfs(page, path);
    for (const line of saved) expect(after).toMatch(line);
  });
}

test('a draft can be renamed, and renamed again', async ({ page }) => {
  const file = HAND_WRITTEN.replace('00Z\n---', '00Z\ndraft: true\nemail:\n  send: true\n---');
  const first = await editTitle(page, file);
  const paths = ['renamed-once', 'renamed-twice'].map((slug) => first.replace(SLUG, slug));
  // GitHub holds the post only where the last save put it.
  let onGitHub = first;
  await page.route('https://api.github.com/repos/**', (route) =>
    route.request().url().includes(`/contents/${onGitHub}`)
      ? route.fulfill({ body: file })
      : route.fulfill({ status: 404 }),
  );
  for (const path of paths) {
    const slug = path.split('/').at(-2) ?? '';
    await page.getByRole('button', { name: 'Show Editor Options' }).click();
    await page.getByRole('menuitem', { name: 'Edit Slug' }).click();
    await page.getByRole('button', { name: 'Edit Slug' }).click();
    await page.locator('input:focus').fill(slug);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => readOpfs(page, path).catch(() => ''), { timeout: 15_000 })
      .toMatch(/^draft: true$[\s\S]*^ {2}send: true$/m);
    onGitHub = path;
    if (path !== paths.at(-1)) {
      // The file lands just before the list has its new name; the line changes once the save is done.
      await expect(page.locator('#shell-status')).toContainText('Publishing…');
      await page.goto('/admin/#/collections/posts');
      await page.getByText('Written by hand, edited').first().click();
    }
  }
});
