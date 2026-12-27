// shinuchi check's browser checks (Tooling and release tab, Tests): they must fail on real problems.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkAccessibility,
  checkHtmlWeight,
  checkPageWeight,
  pageTypes,
} from '../src/check/browser.js';
import { readBuild } from '../src/check/files.js';

function site(home: string, more: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-browser-'));
  for (const [path, body] of Object.entries({
    'index.html': home,
    'app.js': 'console.log(1)',
    'x.png': '',
    ...more,
  })) {
    const file = join(root, 'dist', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  mkdirSync(join(root, '.shell'));
  writeFileSync(
    join(root, '.shell/check.json'),
    JSON.stringify({
      version: 1,
      siteUrl: 'https://example.com',
      headers: '',
      origins: [],
      contrast: [],
      fontFiles: 0,
      drafts: [],
      redirects: { static: 0, dynamic: 0 },
    }),
  );
  const build = readBuild(root);
  if (typeof build === 'string') throw new Error(build);
  return build;
}

describe('browser checks', () => {
  it('passes a clean page', async () => {
    const build = site(
      '<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1><p>Text.</p></main></body></html>',
    );
    expect(await checkAccessibility(build)).toEqual([]);
    expect(await checkPageWeight(build)).toEqual([]);
  }, 60_000);

  it('fails an image without alt text, a page without lang, and a script', async () => {
    const build = site(
      '<!doctype html><html><head><title>Home</title><script src="/app.js"></script></head><body><main><h1>Home</h1><img src="/x.png"></main></body></html>',
    );
    const a11y = (await checkAccessibility(build)).join('\n');
    expect(a11y).toContain('image-alt');
    expect(a11y).toContain('html-has-lang');
    expect(a11y).toContain('(dark)');
    expect((await checkPageWeight(build)).join('\n')).toContain('loads 1 script(s)');
  }, 60_000);
});

describe('pageTypes', () => {
  it('measures the heaviest public post, leaving unlisted ones out', () => {
    const manifest = {
      posts: [
        { visibility: 'public', url: 'https://example.com/newest/' },
        { visibility: 'public', url: 'https://example.com/long-read/' },
        { visibility: 'unlisted', urlHash: 'a'.repeat(64) },
      ],
      pages: [],
    };
    const build = site('<p>home</p>', {
      '_shell/manifest.json': JSON.stringify(manifest),
      'newest/index.html': '<p>short</p>',
      'long-read/index.html': `<p>${'word '.repeat(200)}</p>`,
    });
    expect(pageTypes(build).post).toBe('/long-read/');
  });
});

describe('checkHtmlWeight', () => {
  it('names every page over its budget, and never an unlisted post', () => {
    // Random hex halves under gzip, so these are about 40 KB compressed.
    const heavy = `<p>${randomBytes(40 * 1024).toString('hex')}</p>`;
    const build = site('<p>home</p>', {
      '_shell/manifest.json': JSON.stringify({
        posts: [
          { visibility: 'public', url: 'https://example.com/long-read/' },
          { visibility: 'unlisted', urlHash: 'a'.repeat(64) },
        ],
        pages: ['https://example.com/about/'],
      }),
      'long-read/index.html': heavy,
      'secret-note/index.html': heavy,
      'about/index.html': '<p>about</p>',
      'archive/index.html': heavy,
      'tags/index.html': '<p>tags</p>',
      'tags/a-first/index.html': '<p>short</p>',
      'tags/essays/index.html': heavy,
      'authors/ada/index.html': heavy,
    });
    const problems = checkHtmlWeight(build);
    expect(problems.map((p) => p.replace(/\d+\.\d/, 'N'))).toEqual([
      'post page /long-read/: N KB of HTML, over 30 KB',
      'tag page /tags/essays/: N KB of HTML, over 30 KB',
      'author page /authors/ada/: N KB of HTML, over 30 KB',
    ]);
  });
});
