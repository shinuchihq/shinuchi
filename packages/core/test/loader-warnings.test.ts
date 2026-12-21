// Content warnings (Build tab, Build errors and warnings): a build prints them all at its end, and
// `astro dev`, where Astro gives loaders a watcher, prints each pass's warnings at once.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LoaderContext } from 'astro/loaders';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { shellLoader } from '../src/content/loader.js';
import { allWarnings } from '../src/warnings.js';

const EXAMPLE = resolve(import.meta.dirname, '../../../examples/kitchen-sink/src');
const UNUSED = 'no post is tagged unused-tag';
const NO_DRAFT = 'src/content/posts/field-notes/index.md has no "draft:" line';
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'shell-loader-'));
  cpSync(EXAMPLE, join(root, 'src'), { recursive: true });
  // A tag entry no post uses gives a warning, never an error.
  writeFileSync(join(root, 'src/content/tags/unused-tag.json'), '{ "title": "Unused" }\n');
  // A post written by hand without draft: is live, but the editor's Draft default would hide it.
  const notes = join(root, 'src/content/posts/field-notes/index.md');
  writeFileSync(notes, readFileSync(notes, 'utf8').replace('draft: false\n', ''));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Runs the posts collection's loader the way Astro does, with or without dev's watcher. */
async function load(dev: boolean): Promise<ReturnType<typeof vi.fn>> {
  const warn = vi.fn();
  const context = {
    collection: 'posts',
    store: { keys: () => [], delete: () => undefined, set: () => true },
    logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    config: {
      root: pathToFileURL(`${root}/`),
      markdown: { processor: { createRenderer: () => undefined } },
    },
    parseData: ({ data }: { data: unknown }) => Promise.resolve(data),
    renderMarkdown: () => Promise.resolve({ html: '<p>Text.</p>', metadata: { frontmatter: {} } }),
    generateDigest: () => 'digest',
    ...(dev ? { watcher: {} } : {}),
  } as unknown as LoaderContext;
  await shellLoader('posts').load(context);
  return warn;
}

describe('content warnings', () => {
  it('print at once in dev', async () => {
    const warn = await load(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(UNUSED));
  });

  it('name a post with no draft: line, which the editor would turn into a draft', async () => {
    const warn = await load(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(NO_DRAFT));
    // The kitchen-sink's other posts all state it.
    expect(warn.mock.calls.filter(([m]) => String(m).includes('"draft:"'))).toHaveLength(1);
  });

  it('wait for the end of a build, which prints them with the rest', async () => {
    const warn = await load(false);
    expect(warn).not.toHaveBeenCalled();
    expect(allWarnings()).toContainEqual(expect.stringContaining(UNUSED));
  });

  it('reach the integration when the content layer loads its own copy of core', async () => {
    // Astro's content layer can load core's modules again, apart from the integration's copy (#39).
    const path = pathToFileURL(resolve(import.meta.dirname, '../src/warnings.ts')).href;
    const copy = (await import(/* @vite-ignore */ `${path}?copy`)) as {
      allWarnings: typeof allWarnings;
    };
    expect(copy.allWarnings).not.toBe(allWarnings);
    await load(false);
    expect(copy.allWarnings()).toContainEqual(expect.stringContaining(UNUSED));
  });
});
