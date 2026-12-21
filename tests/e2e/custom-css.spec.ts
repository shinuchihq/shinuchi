// Settings → Custom CSS (M2.6; Writer and CMS tab, Settings): Sveltia's raw format must keep
// custom.css byte for byte. Sveltia's test backend keeps its files in the browser's origin private
// file system (OPFS) and saves through the same formatter as GitHub, so the test puts a file there,
// opens the screen, makes a kept edit, saves, and reads the bytes back. The nightly and release
// layer (tcms-nightly.yml) repeats it against a GitHub test repository.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  hasGitHubTest,
  readGitHub,
  readOpfs,
  signInToGitHubTest,
  useTestRepo,
  writeGitHub,
  writeOpfs,
} from './admin.js';

/**
 * The template's own custom.css, then the kinds of text a writer's CSS holds: a tab, a rule with no
 * final semicolon, Unicode, a CSS escape, and a line ending in two spaces (the empty `${''}` stops
 * an editor from trimming them).
 */
const SEED = `${readFileSync(new URL('../../template/src/styles/custom.css', import.meta.url), 'utf8')}
:root {
\t--brand: oklch(62% 0.17 255);
}

a:hover { color: var(--brand) }
.note::before { content: "→ ✓ ‘quoted’ \\201C"; }  ${''}
@media (max-width: 600px) {
  .wide { max-width: none !important; }
}
`;

/** The repository path of custom.css in the generated configuration, prefix included. */
async function customCssPath(page: Page): Promise<string> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const path = /^\s*file:\s*(\S*src\/styles\/custom\.css)\s*$/m.exec(config)?.[1];
  if (path === undefined) throw new Error('config.yml has no custom.css file');
  return path;
}

/** Opens the screen, adds a comment at the end, and saves. */
async function editAndSave(page: Page): Promise<void> {
  await page.goto('/admin/#/collections/settings/entries/custom-css');
  const editor = page.getByRole('textbox', { name: 'CSS' });
  await expect(editor).toContainText('--brand: oklch(62% 0.17 255);');
  await editor.click();
  // The end of the document: Cmd+Down on macOS, Ctrl+End elsewhere.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.type('\n/* kept */');
  await page.getByRole('button', { name: 'Save' }).click();
}

const EXPECTED = `${SEED.slice(0, -1)}\n/* kept */\n`;

test('Custom CSS saves exactly what the writer typed (M2.6)', async ({ page }) => {
  expect(SEED).toMatch(/[^\n]\n$/); // the canonical form: one final newline
  await useTestRepo(page);
  const path = await customCssPath(page);
  await page.goto('/admin/');
  await writeOpfs(page, path, SEED);
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await editAndSave(page);
  await expect
    .poll(() => readOpfs(page, path).catch(() => undefined), { timeout: 15_000 })
    .toBe(EXPECTED);
});

test(
  'Custom CSS saved to GitHub is exactly what the writer typed (M2.6)',
  { tag: '@github' },
  async ({ page }) => {
    test.skip(!hasGitHubTest, 'needs TCMS_TOKEN and TCMS_REPO (tcms-nightly.yml)');
    test.setTimeout(120_000);
    const path = await customCssPath(page);
    await writeGitHub(path, SEED);
    await signInToGitHubTest(page);
    await editAndSave(page);
    await expect
      .poll(async () => (await readGitHub(path))?.text, { timeout: 30_000, intervals: [2_000] })
      .toBe(EXPECTED);
    await writeGitHub(path, SEED);
  },
);
