// A post file without a draft or email.send line, edited in the editor (§9.5; interfaces.md: the
// editor pre-fills email.send on new posts only). Sveltia fills each field's default into an existing
// post that lacks it, which would save the post as a draft and as an email; the editor reads the
// file on GitHub before saving and keeps what the build made of it. GitHub here is a stand-in that
// answers with the same file the test backend holds.
import { expect, test, type Page } from '@playwright/test';
import { readOpfs, useTestRepo, writeOpfs } from './admin.js';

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

async function saveTitleEdit(page: Page, file: string): Promise<string> {
  await useTestRepo(page);
  const path = await postPath(page);
  await page.route('https://api.github.com/repos/**', (route) =>
    route.request().url().includes(`/contents/${path}`)
      ? route.fulfill({ body: file })
      : route.fulfill({ status: 404 }),
  );
  await page.goto('/admin/');
  await writeOpfs(page, path, file);
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/posts');
  await page.getByText('Written by hand').first().click();
  const title = page.locator('[data-key-path="title"] input').first();
  await title.fill('Written by hand, edited');
  // The test backend signs in without a token; the check asks GitHub with the writer's. Set it once
  // the post is open, so the sign-in can't write over it.
  await page.evaluate(`(() => {
    const user = JSON.parse(localStorage.getItem('sveltia-cms.user') ?? '{}');
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ ...user, token: 'fixture' }));
  })()`);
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
