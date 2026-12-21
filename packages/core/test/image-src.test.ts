// Which file a body image's src names (Build tab, Images, fonts and social cards; Build errors and
// warnings). One rule serves the loader's checks, the web page, the feed, the email and the CMS
// preview, so they can't disagree about the same src.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LoaderContext } from 'astro/loaders';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IMAGE_MESSAGES } from '../src/content/image-messages.js';
import { shellLoader } from '../src/content/loader.js';
import { filePath, resolveImageSrc } from '../src/images/image-src.js';
import { IMAGE_GLOB } from '../src/vite/virtual-modules.js';

describe('filePath', () => {
  it.each([
    ['/media/logo.png', '/media/logo.png'],
    ['/media/team%20photo.jpg', '/media/team photo.jpg'],
    ['/media/logo.png?v=2', '/media/logo.png'],
    ['/media/logo.png#top', '/media/logo.png'],
    // A broken escape names the file as written, rather than throwing.
    ['/media/100%zz.png', '/media/100%zz.png'],
    ['./photo%2.png?x', './photo%2.png'],
  ])('%s → %s', (src, path) => {
    expect(filePath(src)).toBe(path);
  });
});

describe('resolveImageSrc', () => {
  it.each([
    ['https://example.com/a.png', 'post'],
    ['HTTP://example.com/a.png', 'post'],
    ['//cdn.example.com/a.png', 'post'],
    ['https://example.com/a', null],
  ])('%s on a %s is on another site', (src, folder) => {
    expect(resolveImageSrc(src, folder)).toEqual({ kind: 'external', href: src });
  });

  it.each([
    ['/media/logo.png', '/media/logo.png'],
    ['/media/Logo.PNG', '/media/Logo.PNG'],
    ['/media/team%20photo.jpg?v=1', '/media/team photo.jpg'],
    ['/media/a/b.svg#x', '/media/a/b.svg'],
  ])('%s is the media file %s, on a post or a page', (src, path) => {
    expect(resolveImageSrc(src, 'post')).toEqual({ kind: 'media', path });
    expect(resolveImageSrc(src, null)).toEqual({ kind: 'media', path });
  });

  it.each([
    ['./photo.webp', '/src/content/posts/why/photo.webp'],
    ['photo.webp', '/src/content/posts/why/photo.webp'],
    ['./Photo.JPG', '/src/content/posts/why/Photo.JPG'],
    ['./img/a%20b.png?v=1', '/src/content/posts/why/img/a b.png'],
    ['./100%zz.png', '/src/content/posts/why/100%zz.png'],
    ['../other/x.gif', '/src/content/posts/other/x.gif'],
    ['./a/../b/./c.avif', '/src/content/posts/why/b/c.avif'],
  ])('%s beside the post "why" is %s', (src, key) => {
    expect(resolveImageSrc(src, 'why')).toEqual({ kind: 'beside', key });
  });

  it('refuses a file type the build can’t serve, before anything else', () => {
    for (const src of ['./notes.pdf', '/media/clip.mp4', './photo.heic', './photo'])
      expect(resolveImageSrc(src, 'why')).toEqual({
        kind: 'invalid',
        message: IMAGE_MESSAGES.unsupported(src),
      });
  });

  it('refuses an image beside a page', () => {
    expect(resolveImageSrc('./photo.png', null)).toEqual({
      kind: 'invalid',
      message: IMAGE_MESSAGES.besidePage('./photo.png'),
    });
  });

  it('refuses an image outside the posts folder', () => {
    for (const src of ['../../pages/x.png', '../../../package.png', './%2E%2E/%2E%2E/%2E%2E/x.png'])
      expect(resolveImageSrc(src, 'why')).toEqual({
        kind: 'invalid',
        message: IMAGE_MESSAGES.outside(src),
      });
  });
});

describe('the post-image glob', () => {
  it('matches every body image extension in any case, as the resolver does', () => {
    // A glob can't ignore case, so each letter is a class.
    expect(IMAGE_GLOB).toBe(
      '{[wW][eE][bB][pP],[jJ][pP][gG],[jJ][pP][eE][gG],[pP][nN][gG],[aA][vV][iI][fF],[gG][iI][fF],[sS][vV][gG]}',
    );
  });
});

// The loader, run the way Astro runs it, over the kitchen-sink's content plus one post whose body
// holds the images below.
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/kitchen-sink/src');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'shell-image-src-'));
  cpSync(EXAMPLE, join(root, 'src'), { recursive: true });
  const post = join(root, 'src/content/posts/image-paths');
  mkdirSync(post, { recursive: true });
  writeFileSync(
    join(post, 'index.md'),
    '---\nid: imagecheckaaaaaaaaaaaaaaaa\ntitle: Image paths\ndate: 2026-11-01T08:00\n---\n\nBody.\n',
  );
  writeFileSync(join(post, 'photo.png'), PNG);
  writeFileSync(join(post, '100%zz.png'), PNG);
  mkdirSync(join(root, 'public/media'), { recursive: true });
  writeFileSync(join(root, 'public/media/team photo.png'), PNG);
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const placeholder = (src: string) => `<shell-img src="${src}" alt="A picture"></shell-img>`;

async function loadWith(srcs: string[]): Promise<void> {
  const context = {
    collection: 'posts',
    store: { keys: () => [], delete: () => undefined, set: () => true },
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    config: {
      root: pathToFileURL(`${root}/`),
      markdown: { processor: { createRenderer: () => undefined } },
    },
    parseData: ({ data }: { data: unknown }) => Promise.resolve(data),
    renderMarkdown: (_: string, options?: { fileURL?: URL }) =>
      Promise.resolve({
        html: options?.fileURL?.pathname.includes('/image-paths/')
          ? srcs.map(placeholder).join('\n')
          : '<p>Text.</p>',
        metadata: { frontmatter: {} },
      }),
    generateDigest: () => 'digest',
  } as unknown as LoaderContext;
  await shellLoader('posts').load(context);
}

describe('the loader’s image checks', () => {
  it('find files written with a query, a fragment or a broken escape', async () => {
    await expect(
      loadWith([
        './photo.png?v=1',
        './photo.png#x',
        './100%zz.png',
        '/media/team%20photo.png?v=2',
        '/media/team photo.png',
      ]),
    ).resolves.toBeUndefined();
  });

  it('name a missing file with a broken escape instead of throwing', async () => {
    await expect(loadWith(['./gone%zz.png'])).rejects.toThrow(
      IMAGE_MESSAGES.missing('./gone%zz.png'),
    );
  });

  it('refuse an image outside the posts folder', async () => {
    await expect(loadWith(['../../pages/x.png'])).rejects.toThrow(
      IMAGE_MESSAGES.outside('../../pages/x.png'),
    );
  });
});
