// /media/ files only drafts name leave dist/ (images/draft-media.ts; security review B1).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  dropDraftMedia,
  dropDraftPostImages,
  mediaRefs,
  namesFile,
} from '../src/images/draft-media.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dist(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'shell-draft-media-'));
  dirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const entry = (hash: string) => ({ hash, width: 100, height: 50, raster: true });

describe('draft-only media', () => {
  it('reads the /media/ addresses a source names, in Markdown, YAML and raw HTML', () => {
    expect(
      [
        ...mediaRefs(
          'cover: /media/a.webp\n![x](/media/b%20c.png "t")\n<img src="/media/d.svg?v=1">, /media/e.pdf.',
        ),
      ].sort(),
    ).toEqual(['/media/a.webp', '/media/b c.png', '/media/d.svg', '/media/e.pdf']);
  });

  it('counts a file as published by its address, encoded or not, or by its variants', () => {
    expect(namesFile('<img src="/media/a.webp">', '/media/a.webp', undefined)).toBe(true);
    expect(namesFile('url(/media/b%20c.png)', '/media/b c.png', undefined)).toBe(true);
    expect(namesFile('srcset="/_astro/media/0123abcd-480.webp"', '/media/x.png', '0123abcd')).toBe(
      true,
    );
    expect(namesFile('<p>nothing</p>', '/media/a.webp', 'ffff')).toBe(false);
  });

  it('drops a file only drafts name, with its variants, and keeps every file anything published names', () => {
    const root = dist({
      'media/secret.png': 'png',
      'media/shared.png': 'png',
      'media/variant-only.png': 'png',
      'media/unnamed.pdf': 'pdf',
      '_astro/media/aaaa-480.webp': 'v',
      '_astro/media/cccc-480.webp': 'v',
      'index.html': '<img src="/media/shared.png"><img srcset="/_astro/media/cccc-480.webp 480w">',
    });
    const removed = dropDraftMedia({
      dist: root,
      drafts: [
        'cover: /media/secret.png\n![](/media/shared.png)\n![](/media/variant-only.png)\n![](/media/gone.png)',
      ],
      published: [root],
      index: {
        '/media/secret.png': entry('aaaa'),
        '/media/shared.png': entry('bbbb'),
        '/media/variant-only.png': entry('cccc'),
      },
    });
    expect(removed).toEqual(['/media/secret.png']);
    expect(existsSync(join(root, 'media/secret.png'))).toBe(false);
    expect(existsSync(join(root, '_astro/media/aaaa-480.webp'))).toBe(false);
    for (const kept of [
      'media/shared.png',
      'media/variant-only.png',
      'media/unnamed.pdf',
      '_astro/media/cccc-480.webp',
    ])
      expect(existsSync(join(root, kept)), kept).toBe(true);
  });

  it('drops a draft-only file whose name has spaces or brackets', () => {
    const root = dist({
      'media/figure(1).webp': 'w',
      'media/figure 1.webp': 'w',
      'media/plain.webp': 'w',
      'media/plain.webp.zip': 'z',
      'index.html': '<p>nothing</p>',
    });
    const removed = dropDraftMedia({
      dist: root,
      drafts: [
        '![](</media/figure(1).webp>)\n<img src="/media/figure%201.webp">\n/media/plain.webp',
      ],
      published: [root],
      index: {},
    });
    expect(removed).toEqual(['/media/figure 1.webp', '/media/figure(1).webp', '/media/plain.webp']);
    // A longer name that only starts like a draft's file stays.
    expect(existsSync(join(root, 'media/plain.webp.zip'))).toBe(true);
  });

  it('keeps a file a private email names, since a test email loads it', () => {
    const root = dist({ 'media/t.png': 'png' });
    const shell = dist({ 'items/0.html': '<img src="https://example.com/media/t.png">' });
    expect(
      dropDraftMedia({ dist: root, drafts: ['/media/t.png'], published: [root, shell], index: {} }),
    ).toEqual([]);
  });
});

describe("copies of images beside posts that aren't live", () => {
  it('leaves dist/ unless something published names them', () => {
    const root = dist({
      'src/content/posts/draft/index.md': 'draft: true',
      'src/content/posts/draft/secret.webp': 'draft photo bytes',
      'src/content/posts/draft/shared.png': 'shared bytes',
      'src/content/posts/draft/tested.jpg': 'tested bytes',
      'src/content/posts/live/index.md': 'draft: false',
      'src/content/posts/live/lake.webp': 'live photo bytes',
      'dist/_astro/secret.AbC123xY.webp': 'draft photo bytes',
      'dist/_astro/shared.Zz9.png': 'shared bytes',
      'dist/_astro/tested.Qq1.jpg': 'tested bytes',
      'dist/_astro/lake.Lk2.webp': 'live photo bytes',
      'dist/_astro/other.Ot3.webp': 'other bytes',
      'dist/index.html': '<img src="/_astro/shared.Zz9.png">',
      '.shell/outbox/test.json': '{"html":"/_astro/tested.Qq1.jpg"}',
    });
    const removed = dropDraftPostImages({
      dist: join(root, 'dist'),
      draftFolders: [join(root, 'src/content/posts/draft')],
      published: [join(root, 'dist'), join(root, '.shell')],
    });
    expect(removed).toEqual(['_astro/secret.AbC123xY.webp']);
    expect(existsSync(join(root, 'dist/_astro/secret.AbC123xY.webp'))).toBe(false);
    for (const kept of ['shared.Zz9.png', 'tested.Qq1.jpg', 'lake.Lk2.webp', 'other.Ot3.webp'])
      expect(existsSync(join(root, 'dist/_astro', kept))).toBe(true);
  });

  it('does nothing when every post is live', () => {
    const root = dist({ 'dist/_astro/a.webp': 'bytes' });
    expect(
      dropDraftPostImages({ dist: join(root, 'dist'), draftFolders: [], published: [root] }),
    ).toEqual([]);
  });
});
