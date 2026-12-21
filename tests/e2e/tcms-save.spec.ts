// T-CMS-1, the saved file (§17.2; Tooling and release tab, Tests): open the dialect fixture as a
// post, make a kept edit, save, and read the whole saved file back, front matter included. Every
// run saves to Sveltia's test backend, which formats files as the GitHub backend does. The nightly
// and release layer (tcms-nightly.yml) saves to a dedicated GitHub repository instead.
import { expect, test, type Page } from '@playwright/test';
import { DIALECT_POST } from '../fixtures/dialect.js';
import {
  bodyRich,
  hasGitHubTest,
  readGitHub,
  readOpfs,
  scrollTo,
  signInToGitHubTest,
  useTestRepo,
  writeGitHub,
  writeOpfs,
} from './admin.js';

const SLUG = 'tcms-fixture';
const SENTINEL = 'End';

/**
 * The fixture post in the form Sveltia writes, its fields' defaults included, so a save changes
 * only what the writer typed.
 */
const FIXTURE = `---
id: tcmsfixture000000000000001
title: The dialect fixture
date: 2026-11-23T09:00:00Z
draft: true
visibility: public
email:
  send: true
  test: false
---

${DIALECT_POST}

${SENTINEL}
`;
const EXPECTED = FIXTURE.replace(/End\n$/, 'Endx\n');

/** The fixture's repository path: the posts folder in the generated configuration. */
async function fixturePath(page: Page): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const folder = /- name: posts\n(?: {4}.*\n)*? {4}folder: (\S+)/.exec(config)?.[1];
  if (folder === undefined) throw new Error('config.yml has no posts folder');
  return `${folder}/${SLUG}/index.md`;
}

/** Opens the fixture, types one character after the closing sentinel, and saves. */
async function editAndSave(page: Page): Promise<void> {
  await page.goto('/admin/#/collections/posts');
  await page.getByText('The dialect fixture').first().click();
  await scrollTo(page, 'body');
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-prose');
  await expect(preview.getByText(SENTINEL, { exact: true })).toBeVisible({ timeout: 15_000 });
  await bodyRich(page).locator(':scope > :last-child').click();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await expect(preview.getByText(`${SENTINEL}x`, { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Save' }).click();
}

test('T-CMS-1: a saved post keeps the whole file, front matter included', async ({ page }) => {
  await useTestRepo(page);
  const path = await fixturePath(page);
  await page.goto('/admin/');
  await writeOpfs(page, path, FIXTURE);
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await editAndSave(page);
  await expect
    .poll(() => readOpfs(page, path).catch(() => undefined), { timeout: 15_000 })
    .toBe(EXPECTED);
});

test(
  'T-CMS-1: a post saved to GitHub keeps the whole file',
  { tag: '@github' },
  async ({ page }) => {
    test.skip(!hasGitHubTest, 'needs TCMS_TOKEN and TCMS_REPO (tcms-nightly.yml)');
    test.setTimeout(120_000);
    const path = await fixturePath(page);
    // Reset first, so a run that stopped half-way can't fail the next one.
    await writeGitHub(path, FIXTURE);
    await signInToGitHubTest(page);
    await editAndSave(page);
    await expect
      .poll(async () => (await readGitHub(path))?.text, { timeout: 30_000, intervals: [2_000] })
      .toBe(EXPECTED);
    await writeGitHub(path, FIXTURE);
  },
);
