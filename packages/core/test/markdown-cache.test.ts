import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { LoaderContext } from 'astro/loaders';
import { expect, it, vi } from 'vitest';
import { shellLoader } from '../src/content/loader.js';
import { coreMarkdown } from '../src/markdown/processor.js';
import { allWarnings } from '../src/warnings.js';

it('reuses scoped Markdown renders while updating entries and replaying current diagnostics', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-markdown-'));
  const write = (file: string, contents: string) => {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  };
  const id = 'p'.repeat(26);
  const post = 'src/content/posts/cache-post/index.md';
  const page = `src/content/pages/${id}.md`;
  const image = 'public/media/cover.png';
  const file = (title: string, extra = '') =>
    `---\nid: ${id}\ntitle: ${title}\ndate: 2025-01-01\n${extra}---\n\nSame body.\n`;
  const warnings = () => allWarnings().filter((warning) => warning.includes('test render warning'));

  type Entry = Parameters<LoaderContext['store']['set']>[0];
  const scopedStore = () => {
    const entries = new Map<string, Entry>();
    return {
      get: (key: string) => entries.get(key),
      keys: () => entries.keys(),
      delete: (key: string) => entries.delete(key),
      set: (entry: Entry) => {
        if (entries.get(entry.id)?.digest === entry.digest) return false;
        entries.set(entry.id, entry);
        return true;
      },
    };
  };
  const posts = scopedStore();
  const pages = scopedStore();
  const store = (collection: 'posts' | 'pages') => (collection === 'posts' ? posts : pages);
  const renderMarkdown = vi.fn((_body: string, options: { fileURL: URL }) =>
    Promise.resolve({
      html: options.fileURL.pathname.includes('/pages/')
        ? '<p>Page</p>'
        : '<shell-img src="/media/cover.png" alt="Cover"></shell-img>',
      metadata: {
        frontmatter: {
          excerpt: 'Cached excerpt',
          shellWarnings: [{ line: 2, message: 'test render warning' }],
        },
      },
    }),
  );
  const processor = coreMarkdown({ math: false, frameOrigins: [] });
  const sync = (
    activeProcessor: { createRenderer: unknown } = processor,
    late?: 'posts' | 'pages',
  ) =>
    Promise.all(
      (['posts', 'pages'] as const).map(async (collection) => {
        if (collection === late) await setTimeout(20);
        return shellLoader(collection).load({
          collection,
          store: store(collection),
          config: {
            root: pathToFileURL(`${root}/`),
            markdown: { processor: activeProcessor },
            image: {},
          },
          parseData: ({ data }: { data: unknown }) => Promise.resolve(data),
          generateDigest: JSON.stringify,
          renderMarkdown,
        } as unknown as LoaderContext);
      }),
    );

  try {
    write('node_modules/.pnpm/lock.yaml', 'first installation');
    write(
      'src/settings/site.json',
      '{"title":"Fixture","url":"https://example.com","author":"ada"}',
    );
    write('src/content/authors/ada.json', '{"name":"Ada"}');
    write('public/favicon.svg', '<svg/>');
    write(image, 'Placeholder image');
    write(post, file('Original title'));
    write(page, '---\ntitle: Page\n---\n\nSame body.\n');
    await sync();
    expect(renderMarkdown).toHaveBeenCalledTimes(2);
    expect(warnings()).toContain(`${post}, line 7: test render warning.`);
    expect(pages.get(id)?.rendered?.html).toBe('<p>Page</p>');

    write(post, file('Edited title', 'draft: true\n'));
    await sync();
    expect(renderMarkdown).toHaveBeenCalledTimes(2);
    expect(posts.get(id)?.data).toMatchObject({
      title: 'Edited title',
      draft: true,
      shell: { description: 'Cached excerpt' },
    });
    expect(warnings()).toContain(`${post}, line 8: test render warning.`);

    rmSync(join(root, image));
    await expect(sync()).rejects.toThrow('/media/cover.png is missing');
    expect(renderMarkdown).toHaveBeenCalledTimes(2);
    write(image, 'Replacement image');

    write('node_modules/.pnpm/lock.yaml', 'renderer dependencies upgraded');
    await sync();
    expect(renderMarkdown).toHaveBeenCalledTimes(4);

    // Astro can start one loader well after the other; its renders are still reused.
    await sync(processor, 'posts');
    await sync(processor, 'pages');
    expect(renderMarkdown).toHaveBeenCalledTimes(4);

    await sync({ ...processor, createRenderer: () => undefined });
    await sync({ ...processor, createRenderer: () => undefined });
    expect(renderMarkdown).toHaveBeenCalledTimes(8);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
