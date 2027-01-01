// Shared steps for the /admin tests: Sveltia with its in-browser test-repo backend in place of GitHub,
// and the generated configuration otherwise unchanged; or, for the nightly layer, a test repository
// on GitHub.
import { expect, type Page } from '@playwright/test';

/** `change` edits the configuration further, such as adding the fields a look brings. */
export async function useTestRepo(
  page: Page,
  change: (config: string) => string = (config) => config,
): Promise<void> {
  // The test backend needs no GitHub App, so the editor starts as if Connect GitHub were done.
  await page.route('**/oauth/setup/status', (route) =>
    route.fulfill({ json: { connected: true } }),
  );
  await page.route(/\/admin\/config\.yml/, async (route) => {
    const response = await route.fetch();
    const body = change(
      (await response.text()).replace(/^backend:\n(?: {2}.*\n)+/m, 'backend:\n  name: test-repo\n'),
    );
    await route.fulfill({ response, body });
  });
}

export async function openNewPost(page: Page): Promise<void> {
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/posts/new');
  await page.locator('[data-key-path="title"]').first().waitFor();
}

/** Opens the post's other fields, which start folded away behind Post settings (CP-0018 A4). */
export async function showPostSettings(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: /^Post settings/ });
  if ((await button.getAttribute('aria-expanded')) === 'false') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

/** Sveltia renders the edit pane's fields as they scroll into view; scroll until one exists. */
export async function scrollTo(page: Page, keyPath: string) {
  if (!['title', 'subtitle', 'body'].includes(keyPath)) await showPostSettings(page);
  const field = page.locator(`[data-key-path="${keyPath}"]`);
  await page.mouse.move(300, 500);
  for (let i = 0; i < 40 && !(await field.isVisible()); i++) await page.mouse.wheel(0, 400);
  await expect(field).toBeVisible();
  return field;
}

/**
 * The Body field's Markdown text box, in raw mode. Sveltia marks each field with data-key-path; a
 * formula box keeps a text box of its own inside Body, before the raw one.
 */
export const bodyRaw = (page: Page) => page.locator('[data-key-path="body"] textarea').last();

/** The Body field's rich-text editor. */
export const bodyRich = (page: Page) =>
  page.locator('[data-key-path="body"] [contenteditable="true"]').last();

/**
 * Types after the body's last paragraph, once the rich text holds it. Sveltia fills the rich text a
 * moment after a switch from Markdown, and a click before that is lost: typing then starts at the top.
 */
export async function typeAtEnd(page: Page, last: string, text: string): Promise<void> {
  const end = bodyRich(page).locator(':scope > :last-child');
  await expect(end).toHaveText(last, { timeout: 15_000 });
  await end.click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

/** The Body field's rich-text and Markdown switch. */
export async function bodyToggle(page: Page) {
  const body = await scrollTo(page, 'body');
  const toggle = page.getByRole('button', { name: 'Edit in Markdown' });
  await body.scrollIntoViewIfNeeded();
  for (let i = 0; i < 10 && !(await toggle.isVisible()); i++) await page.mouse.wheel(0, 400);
  await expect(toggle).toBeVisible();
  return toggle;
}

/** Sveltia's test backend keeps its files in the browser's origin private file system (OPFS). */
const TEST_ROOT = 'sveltia-cms-test';

/** The parts of the OPFS API the test uses; the tools' TypeScript config has no DOM library. */
interface Dir {
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<Dir>;
  getFileHandle(
    name: string,
    options?: { create: boolean },
  ): Promise<{
    createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }>;
    getFile(): Promise<{ text(): Promise<string> }>;
  }>;
}
interface WithOpfs {
  storage: { getDirectory(): Promise<Dir> };
}

export async function writeOpfs(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ root, path, text }) => {
      let dir = await (
        await (navigator as unknown as WithOpfs).storage.getDirectory()
      ).getDirectoryHandle(root, {
        create: true,
      });
      const parts = path.split('/');
      for (const part of parts.slice(0, -1))
        dir = await dir.getDirectoryHandle(part, { create: true });
      const writable = await (
        await dir.getFileHandle(parts.at(-1) ?? '', { create: true })
      ).createWritable();
      await writable.write(text);
      await writable.close();
    },
    { root: TEST_ROOT, path, text },
  );
}

export async function readOpfs(page: Page, path: string): Promise<string> {
  return page.evaluate(
    async ({ root, path }) => {
      let dir = await (
        await (navigator as unknown as WithOpfs).storage.getDirectory()
      ).getDirectoryHandle(root);
      const parts = path.split('/');
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      // While a save replaces the file, it can be missing or unreadable for a moment.
      for (let tries = 1; ; tries++) {
        try {
          return await (await (await dir.getFileHandle(parts.at(-1) ?? '')).getFile()).text();
        } catch (error) {
          const passing = ['NotFoundError', 'NotReadableError'].includes((error as Error).name);
          if (!passing || tries === 5) throw error;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
    },
    { root: TEST_ROOT, path },
  );
}

/** The names in a folder of the test backend's store. */
export async function listOpfs(page: Page, path: string): Promise<string[]> {
  return page.evaluate(
    async ({ root, path }) => {
      let dir = await (
        await (navigator as unknown as WithOpfs).storage.getDirectory()
      ).getDirectoryHandle(root);
      for (const part of path.split('/')) dir = await dir.getDirectoryHandle(part);
      const names: string[] = [];
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys())
        names.push(name);
      return names.sort();
    },
    { root: TEST_ROOT, path },
  );
}

/**
 * The nightly and release layer (tcms-nightly.yml): a dedicated GitHub repository, TCMS_REPO as
 * owner/name, and a fine-grained token for it, TCMS_TOKEN, with read and write access to its
 * contents. Tests that need it carry the @github tag and skip without both. They commit to one
 * branch, so they run one at a time: `playwright test --grep @github --workers 1`.
 */
export const GITHUB_TEST = {
  token: process.env.TCMS_TOKEN ?? '',
  repo: process.env.TCMS_REPO ?? '',
  branch: 'main',
};
export const hasGitHubTest = GITHUB_TEST.token !== '' && GITHUB_TEST.repo !== '';

function contents(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com/repos/${GITHUB_TEST.repo}/contents/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${GITHUB_TEST.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
}

/** A file on the test repository's branch, through GitHub's contents API, or undefined. */
export async function readGitHub(path: string): Promise<{ sha: string; text: string } | undefined> {
  const res = await contents(`${path}?ref=${GITHUB_TEST.branch}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`GitHub read ${path}: ${String(res.status)}`);
  const { sha, content } = (await res.json()) as { sha: string; content: string };
  const bytes = Uint8Array.from(atob(content.replace(/\n/g, '')), (c) => c.charCodeAt(0));
  return { sha, text: new TextDecoder().decode(bytes) };
}

/** Commits a file to the test repository's branch, creating or replacing it. */
export async function writeGitHub(path: string, text: string): Promise<void> {
  const current = await readGitHub(path);
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  const res = await contents(path, {
    method: 'PUT',
    body: JSON.stringify({
      message: `test: reset ${path.split('/').at(-1) ?? path} for T-CMS-1`,
      branch: GITHUB_TEST.branch,
      content: btoa(binary),
      ...(current === undefined ? {} : { sha: current.sha }),
    }),
  });
  if (!res.ok) throw new Error(`GitHub write ${path}: ${String(res.status)}`);
}

/** Sveltia's GitHub backend on the test repository, signed in with the token. */
export async function signInToGitHubTest(page: Page): Promise<void> {
  await page.route('**/oauth/setup/status', (route) =>
    route.fulfill({ json: { connected: true } }),
  );
  await page.route(/\/admin\/config\.yml/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/^ {2}repo: .*$/m, `  repo: ${GITHUB_TEST.repo}`)
      .replace(/^ {2}branch: .*$/m, `  branch: ${GITHUB_TEST.branch}`);
    await route.fulfill({ response, body });
  });
  // The editor's own requests to GitHub, such as the check before a save, go there too.
  await page.route('**/admin/shell-admin.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/^const SHELL = (.*);$/m, (_, json: string) => {
      const shell = JSON.parse(json) as Record<string, unknown>;
      const { repo, branch } = GITHUB_TEST;
      return `const SHELL = ${JSON.stringify({ ...shell, repo, branch })};`;
    });
    await route.fulfill({ response, body });
  });
  await page.goto('/admin/');
  await page.getByRole('button', { name: 'Sign In Using Access Token' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Sign In Using Access Token' });
  await dialog.getByRole('textbox', { name: 'Personal Access Token' }).fill(GITHUB_TEST.token);
  await dialog.getByRole('button', { name: 'Sign In', exact: true }).click();
}
