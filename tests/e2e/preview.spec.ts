// The CMS preview (Writer and CMS tab, Preview pane). First, the bundled preview draws the example's
// reference post and About page, under /admin's own policy, exactly as the build did: the same
// markup once image addresses (the editor's files against the build's variants) and the preview's
// own notes are set aside. Then the editor itself: the preview beside the form and behind Preview.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { bodyRaw, openNewPost, scrollTo, useTestRepo } from './admin.js';
import { expect, test, type Page } from './test.js';

// The repository root has no YAML parser of its own; core's is the one the build reads with.
const { parse } = createRequire(join(process.cwd(), 'packages/core/package.json'))('yaml') as {
  parse: (text: string) => unknown;
};

function source(path: string): Record<string, unknown> {
  const text = readFileSync(join(process.cwd(), 'examples/kitchen-sink/src/content', path), 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error(`${path} has no front matter`);
  return { ...(parse(match[1] ?? '') as Record<string, unknown>), body: match[2] ?? '' };
}

interface Drawn {
  article: string;
  notes: { level: string; message: string }[];
}

async function drawn(page: Page, kind: 'posts' | 'pages', fields: object, slug: string) {
  await page.goto('/admin/preview/data.json');
  return page.evaluate(
    async ({ kind, fields, slug }) => {
      const url = '/admin/preview/preview.js';
      const preview = (await import(url)) as {
        previewPage(
          kind: string,
          fields: object,
          slug: string,
          asset: (path: string) => string,
        ): Promise<{ output: Drawn }>;
      };
      return (await preview.previewPage(kind, fields, slug, (path) => `/editor-file/${path}`))
        .output;
    },
    { kind, fields, slug },
  );
}

async function built(page: Page, path: string): Promise<string> {
  const html = await (await page.request.get(path)).text();
  const article = /<article\b[\s\S]*<\/article>/.exec(html)?.[0];
  if (article === undefined) throw new Error(`${path} has no <article>`);
  return article;
}

/** Image addresses and sizes differ by design; whitespace between tags means nothing here. */
const comparable = (html: string) =>
  html
    .replace(/<p class="shell-preview-note">[\s\S]*?<\/p>/g, '')
    .replace(/<img\b[^>]*>/g, (tag) =>
      tag.replace(/\s(?:src|srcset|sizes|width|height)="[^"]*"/g, ''),
    )
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><')
    .trim();

test('draws the reference post exactly as the build did', async ({ page }) => {
  const preview = await drawn(
    page,
    'posts',
    source('posts/reference-post/index.md'),
    'reference-post',
  );
  expect(comparable(preview.article)).toBe(comparable(await built(page, '/reference-post/')));
  expect(preview.article).toContain('src="/editor-file/./lake.webp"');
  expect(preview.notes).toEqual([]);
});

test('draws a page exactly as the build did', async ({ page }) => {
  const preview = await drawn(page, 'pages', source('pages/about.md'), 'about');
  expect(comparable(preview.article)).toBe(comparable(await built(page, '/about/')));
});

test('hides a translation when only its setting changes, with the text the same', async ({
  page,
}) => {
  await page.goto('/admin/preview/data.json');
  const articles = await page.evaluate(async () => {
    const url = '/admin/preview/preview.js';
    const preview = (await import(url)) as {
      previewPage(
        kind: string,
        fields: object,
        slug: string,
        asset: () => undefined,
      ): Promise<{ output: Drawn }>;
    };
    const draw = async (show: string) => {
      const fields = {
        title: 'A poem',
        date: '2026-12-01T09:00:00Z',
        body: '> Caminante, no hay camino\n>\n> Walker, there is no road\n',
        translation: { from: 'es', show },
      };
      return (await preview.previewPage('posts', fields, 'a-poem', () => undefined)).output.article;
    };
    return [await draw('stacked'), await draw('hidden')];
  });
  expect(articles[0]).toContain('Walker, there is no road');
  expect(articles[1]).toContain('Caminante');
  expect(articles[1]).not.toContain('Walker, there is no road');
});

test('draws on the page itself when the worker cannot start', async ({ page }) => {
  await page.route('**/admin/preview/worker.js', (route) => route.fulfill({ status: 404 }));
  const preview = await drawn(page, 'pages', source('pages/about.md'), 'about');
  expect(comparable(preview.article)).toBe(comparable(await built(page, '/about/')));
  const where = await page.evaluate(async () => {
    const url = '/admin/preview/preview.js';
    return ((await import(url)) as { previewEngine(): Promise<string> }).previewEngine();
  });
  expect(where).toBe('page');
});

test.describe('in the editor', () => {
  test.beforeEach(async ({ page }) => {
    await useTestRepo(page);
  });

  async function writeBody(page: Page, markdown: string) {
    const body = page.locator('[data-key-path="body"]');
    await page.mouse.move(300, 500);
    for (let i = 0; i < 40 && !(await body.isVisible()); i++) await page.mouse.wheel(0, 400);
    const toggle = page.getByRole('button', { name: 'Edit in Markdown' });
    for (let i = 0; i < 10 && !(await toggle.isVisible()); i++) await page.mouse.wheel(0, 400);
    await toggle.click();
    await bodyRaw(page).fill(markdown);
  }

  test('shows the post as published beside the form, without the bookkeeping fields', async ({
    page,
  }) => {
    await openNewPost(page);
    await page.locator('[data-key-path="title"] input').fill('A walk in the hills');
    await writeBody(page, '## The ridge\n\nAt dusk.\n\n<script>alert(1)</script>');
    const frame = page.locator('iframe').first().contentFrame();
    await expect(frame.locator('.shell-post-title')).toHaveText('A walk in the hills');
    await expect(frame.locator('.shell-header')).toBeVisible();
    await expect(frame.locator('.shell-prose h2')).toHaveText('The ridge');
    await expect(frame.locator('.shell-byline')).toContainText('By Ada Writer');
    for (const label of ['ID', 'Draft', 'Visibility', 'Send as email']) {
      await expect(frame.getByText(label, { exact: true })).toHaveCount(0);
    }
    await expect(frame.locator('.shell-preview-notes')).toContainText(
      "A <script> in the HTML is removed, because published pages don't run or load it",
    );
    // Typing redraws it.
    await page.locator('[data-key-path="title"] input').fill('A walk at dawn');
    await expect(frame.locator('.shell-post-title')).toHaveText('A walk at dawn');
  });

  test('gets the preview ready while the editor starts, before a post is opened', async ({
    page,
  }) => {
    const worker = page.waitForEvent('worker', (w) => w.url().endsWith('/admin/preview/worker.js'));
    const data = page.waitForResponse('**/admin/preview/data.json');
    await page.goto('/admin/');
    await Promise.all([worker, data]);
    await expect(page.locator('iframe')).toHaveCount(0);
  });

  test('draws a post after its settings failed to load once', async ({ page }) => {
    let failed = 0;
    await page.route('**/admin/preview/data.json', async (route) => {
      if (failed++ === 0) await route.fulfill({ status: 503 });
      else await route.continue();
    });
    await openNewPost(page);
    await page.locator('[data-key-path="title"] input').fill('Second try');
    await expect(
      page.locator('iframe').first().contentFrame().locator('.shell-post-title'),
    ).toHaveText('Second try');
    expect(failed).toBeGreaterThan(1);
  });

  test('shows an image that is uploaded but not saved yet, and asks only for its description', async ({
    page,
  }) => {
    await openNewPost(page);
    const body = await scrollTo(page, 'body');
    await body.getByRole('button', { name: 'Image', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog
      .locator('input[type=file]')
      .first()
      .setInputFiles(new URL('../fixtures/media/photo.png', import.meta.url).pathname);
    // The admin policy blocks the stock photo services, so the picker doesn't list them.
    await expect(dialog.getByText(/Pexels|Pixabay|Unsplash|Picsum/)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
    const frame = page.locator('iframe').first().contentFrame();
    await expect(frame.locator('.shell-prose img')).toHaveAttribute('src', /^blob:/);
    await expect(frame.locator('.shell-preview-notes li')).toHaveText([
      'An image has no description (alt text). Describe it in a sentence',
    ]);
    // The box for it shows while the post's settings are folded away (F-DEPLOY, 23 Dec 2026).
    await expect(page.getByRole('button', { name: /^Post settings/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await body.locator('[data-key-path$=":alt"] input').fill('A red rectangle');
    await expect(frame.locator('.shell-preview-notes li')).toHaveCount(0);
    await expect(frame.locator('.shell-prose img')).toHaveAttribute('alt', 'A red rectangle');
  });

  test('shows it full width behind Preview when the second pane is off', async ({ page }) => {
    await openNewPost(page);
    await page.locator('[data-key-path="title"] input').fill('One pane');
    await page.getByRole('button', { name: 'Show Editor Options' }).last().click();
    await page.getByRole('menuitemcheckbox', { name: 'Show Second Pane' }).click();
    await page.locator('button[data-mode="preview"]').click();
    await expect(
      page.locator('iframe').first().contentFrame().locator('.shell-post-title'),
    ).toHaveText('One pane');
  });
});
