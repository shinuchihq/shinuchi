import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTime, repoFromRemote } from '../src/build-info.js';
import { decodeEntities, findImages, splitBody } from '../src/content/body.js';
import { crossCheck } from '../src/content/checks.js';
import { cspConfig, HEADERS } from '../src/csp/config.js';
import { Problems } from '../src/errors.js';
import { buildManifest, writePrivateOutbox } from '../src/machine/files.js';
import {
  checkRedirects,
  computeRedirects,
  redirectsText,
  toPattern,
} from '../src/machine/redirects.js';
import { designSchema } from '../src/settings/schemas.js';
import { tokensCss } from '../src/tokens/tokens.js';

const post = (over: Partial<Parameters<typeof crossCheck>[0]['posts'][number]> = {}) => ({
  file: 'src/content/posts/a/index.md',
  id: 'a'.repeat(26),
  slug: 'a',
  aliases: [],
  authors: ['me'],
  live: true,
  ...over,
});

describe('crossCheck (Build tab, Checks across entries)', () => {
  const run = (
    posts: ReturnType<typeof post>[],
    pages: { file: string; slug: string; live: boolean }[] = [],
    authors = ['me'],
  ) => {
    const problems = new Problems();
    crossCheck({ posts, pages, authorKeys: new Set(authors), siteAuthor: 'me' }, problems);
    return problems;
  };

  it('names both files when a live post and a live page share a slug', () => {
    const problems = run(
      [post({ slug: 'about' })],
      [{ file: 'src/content/pages/about.md', slug: 'about', live: true }],
    );
    expect(problems.errors).toEqual([
      '/about/ is claimed by both src/content/posts/a/index.md and src/content/pages/about.md. Change the slug of one of them.',
    ]);
  });

  it('names both files when a renamed folder would redirect away from a live page', () => {
    const problems = run(
      [post({ file: 'src/content/posts/hello/index.md', folder: 'hello', slug: 'hello-world' })],
      [{ file: 'src/content/pages/hello.md', slug: 'hello', live: true }],
    );
    expect(problems.errors).toEqual([
      'src/content/posts/hello/index.md: the folder name "hello" redirects to /hello-world/, so it would hide src/content/pages/hello.md at /hello/. Rename the folder or change one of the slugs.',
    ]);
  });

  it('only warns when a draft would clash once live', () => {
    const problems = run([
      post(),
      post({ file: 'src/content/posts/b/index.md', id: 'b'.repeat(26), live: false }),
    ]);
    expect(problems.errors).toEqual([]);
    expect(problems.warnings[0]).toMatch(/when it goes live, \/a\/ would clash/);
  });

  it('refuses an alias that is a live address, or shared by two posts', () => {
    const live = run(
      [post({ aliases: ['about'] })],
      [{ file: 'src/content/pages/about.md', slug: 'about', live: true }],
    );
    expect(live.errors[0]).toBe(
      'src/content/posts/a/index.md → aliases: "about" is the address of a live page. Remove it from aliases.',
    );
    const shared = run([
      post({ aliases: ['old'] }),
      post({
        file: 'src/content/posts/b/index.md',
        id: 'b'.repeat(26),
        slug: 'b',
        aliases: ['old'],
      }),
    ]);
    expect(shared.errors[0]).toMatch(/^"old" is an alias of two posts/);
  });

  it('refuses two posts with one id, and unknown authors', () => {
    const problems = run([
      post(),
      post({ file: 'src/content/posts/b/index.md', slug: 'b', authors: ['sam'] }),
    ]);
    expect(
      problems.errors.some((e) => e.startsWith(`Two posts have the id ${'a'.repeat(26)}`)),
    ).toBe(true);
    expect(problems.errors.some((e) => e.includes('there is no author "sam"'))).toBe(true);
  });
});

describe('redirects (Build tab; §8.2)', () => {
  const rules = computeRedirects(
    [
      { from: '/old/', to: '/a/', status: 301 },
      { from: '/blog/:slug', to: '/:slug/', status: 301 },
    ],
    [
      { folder: 'a', slug: 'a', aliases: ['first'], visibility: 'public', live: true },
      { folder: 'b-folder', slug: 'b', aliases: ['hidden'], visibility: 'unlisted', live: true },
      { folder: 'c', slug: 'c', aliases: ['never'], visibility: 'public', live: false },
    ],
  );

  it('keeps a writer’s rule to an unlisted post out of the manifest, however its target is written (D28)', () => {
    const unlisted = [
      { folder: 'b', slug: 'b', aliases: ['old-b'], visibility: 'unlisted' as const, live: true },
    ];
    const targets = ['/b/', '/b', '/b/?ref=x#top', 'https://example.com/b/', '/old-b/', '/a/'];
    const marked = computeRedirects(
      targets.map((to, i) => ({ from: `/r${String(i)}/`, to, status: 301 as const })),
      unlisted,
    )
      .filter((r) => r.group === 1)
      .map((r) => [r.to, r.unlistedTarget]);
    expect(marked).toEqual([
      ['/b/', true],
      ['/b', true],
      ['/b/?ref=x#top', true],
      ['https://example.com/b/', true],
      ['/old-b/', true],
      ['/a/', false],
    ]);
  });

  it('keeps every rule in a chain leading to an unlisted post out of the manifest (D28)', () => {
    const unlisted = [
      {
        folder: 'final',
        slug: 'final',
        aliases: ['alias'],
        visibility: 'unlisted' as const,
        live: true,
      },
    ];
    const marked = computeRedirects(
      [
        { from: '/first', to: '/second/', status: 301 },
        { from: '/second/', to: '/third/', status: 301 },
        { from: '/third/', to: '/final/', status: 301 },
        { from: '/third/', to: '/first/', status: 301 },
        { from: '/via-alias/', to: '/alias', status: 301 },
        { from: '/elsewhere/', to: '/a/', status: 301 },
        { from: '/a/', to: '/elsewhere/', status: 301 },
      ],
      unlisted,
    )
      .filter((r) => r.group === 1)
      .map((r) => [r.from, r.unlistedTarget]);
    expect(marked).toEqual([
      ['/first', true],
      ['/second/', true],
      ['/third/', true],
      ['/third/', true],
      ['/via-alias/', true],
      ['/elsewhere/', false],
      ['/a/', false],
    ]);
  });

  it('writes every static rule first, then every dynamic one, each in group order', () => {
    expect(redirectsText(rules).trim().split('\n')).toEqual([
      '/old/ /a/ 301',
      '/first/ /a/ 301',
      '/hidden/ /b/ 301',
      '/b-folder/ /b/ 301',
      '/feed /feed.xml 301',
      '/rss /feed.xml 301',
      '/rss.xml /feed.xml 301',
      '/sitemap.xml /sitemap-index.xml 301',
      '/blog/:slug /:slug/ 301',
      '/p/:slug /:slug/ 301',
      '/p/:slug/ /:slug/ 301',
    ]);
  });

  it('refuses a writer’s rule to nowhere, or one that hides a live page', () => {
    const problems = new Problems();
    checkRedirects(
      {
        rules: computeRedirects([{ from: '/a/', to: '/gone/', status: 301 }], []),
        exists: () => false,
        livePaths: new Set(['/a/']),
      },
      problems,
    );
    expect(problems.errors).toEqual([
      'src/settings/redirects.json → rules[0].from: /a/ is a live page, so this rule would hide it. Remove the rule or unpublish the page.',
      "src/settings/redirects.json → rules[0].to: /gone/ doesn't exist in this build. Point the rule at a live page or remove it.",
    ]);
  });

  it('stops past 1,900 static rules', () => {
    const many = Array.from({ length: 1900 }, (_, i) => ({
      from: `/x${String(i)}/`,
      to: '/a/',
      status: 301 as const,
    }));
    const problems = new Problems();
    checkRedirects(
      { rules: computeRedirects(many, []), exists: () => true, livePaths: new Set() },
      problems,
    );
    expect(problems.errors[0]).toMatch(/^The site would have 1,904 static redirects/);
  });

  it('matches Cloudflare placeholders', () => {
    expect(toPattern('/blog/:slug').test('/blog/hello')).toBe(true);
    expect(toPattern('/blog/:slug').test('/blog/a/b')).toBe(false);
    expect(toPattern('/files/*').test('/files/a/b.pdf')).toBe(true);
  });
});

describe('machine files', () => {
  it('lists an unlisted post only by the hash of its URL (D28), and leaves its redirects out', () => {
    const rules = computeRedirects(
      [],
      [{ folder: 'u', slug: 'u', aliases: ['old-u'], visibility: 'unlisted', live: true }],
    );
    const manifest = buildManifest({
      generator: '@shinuchi/core 1.0.0',
      builtAt: '2026-11-06T09:30:00Z',
      commit: null,
      site: 'https://example.com',
      posts: [
        {
          id: 'u'.repeat(26),
          url: 'https://example.com/u/',
          title: 'Secret',
          date: new Date(0),
          updated: null,
          visibility: 'unlisted',
        },
      ],
      pages: [],
      redirects: rules,
    });
    expect(manifest.posts).toEqual([
      {
        visibility: 'unlisted',
        urlHash: createHash('sha256').update('https://example.com/u/').digest('hex'),
      },
    ]);
    expect(JSON.stringify(manifest)).not.toContain('Secret');
    expect(manifest.redirects.some((r) => r.from === '/old-u/')).toBe(false);
  });

  it('writes the private outbox as a module that imports its items as text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-outbox-'));
    try {
      writePrivateOutbox(join(dir, '.shell'), {
        version: 1,
        builtAt: '2026-11-06T09:30:00Z',
        nextScheduledAt: null,
        repo: 'owner/site',
        branch: 'main',
        settings: { site: { title: 'T' } },
        items: [
          {
            key: 'test:x:1',
            kind: 'test',
            postId: 'x',
            publishedAt: '2026-11-06T09:30:00Z',
            url: 'https://example.com/x/',
            subject: 'S',
            preheader: 'P',
            html: '<p>H</p>',
            text: 'T',
            contentHash: '1',
          },
        ],
      });
      const module = readFileSync(join(dir, '.shell/private-outbox.js'), 'utf8');
      expect(module).toContain("import i0html from './items/0.html';");
      expect(module).toContain('branch: "main",');
      expect(module).toContain('html: i0html, text: i0text');
      expect(module).not.toContain('<p>H</p>');
      expect(readFileSync(join(dir, '.shell/items/0.html'), 'utf8')).toBe('<p>H</p>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('gives the exact _headers and the site CSP of the design', () => {
    expect(HEADERS).toContain("Content-Security-Policy: frame-ancestors 'none'");
    expect(HEADERS).toContain('  ! Cross-Origin-Opener-Policy\n');
    // An upload opened on its own runs no script beside the editor's token (security review B4, B5).
    for (const path of ['/media/*', '/_astro/*.svg']) {
      const block = HEADERS.split('\n\n').find((b) => b.startsWith(`${path}\n`)) ?? '';
      expect(block).toMatch(/Content-Security-Policy: default-src 'none';[^\n]*; sandbox$/);
      expect(block).not.toMatch(/script-src/);
    }
    const csp = cspConfig({ script: [], frame: [], connect: [], img: [] }, []);
    expect(csp.directives).toContain("frame-src 'none'");
    expect(csp.styleDirective.resources).toContainEqual({
      resource: "'unsafe-inline'",
      kind: 'attribute',
    });
  });
});

describe('build information', () => {
  it('reads the repository from both GitHub remote forms', () => {
    expect(repoFromRemote('https://github.com/Owner/my-site.git')).toBe('Owner/my-site');
    expect(repoFromRemote('git@github.com:owner/my.site.git')).toBe('owner/my.site');
    expect(repoFromRemote('https://gitlab.com/owner/site.git')).toBeNull();
  });

  it('uses SHELL_BUILD_TIME, to the second, and refuses one without an offset', () => {
    expect(buildTime({ SHELL_BUILD_TIME: '2026-11-06T09:30:00.900Z' }).toISOString()).toBe(
      '2026-11-06T09:30:00.000Z',
    );
    expect(() => buildTime({ SHELL_BUILD_TIME: '2026-11-06T09:30' })).toThrow(/with an offset/);
  });
});

describe('tokens and body', () => {
  it('writes both palettes, the scale and the system stacks', () => {
    const css = tokensCss(designSchema.parse({}));
    expect(css).toContain('color-scheme: light dark;');
    expect(css).toContain('--shell-color-accent: #b4232c;');
    expect(css).toMatch(
      /@media \(prefers-color-scheme: dark\) \{\n {2}:root \{\n {4}--shell-color-background: #151413;/,
    );
    expect(css).toContain('--shell-step--1: clamp(0.885rem, 0.847rem + 0.191vw, 1.000rem);');
    expect(css).toContain('--shell-measure: 68ch;');
    expect(css).toContain("--shell-font-body: Charter, 'Bitstream Charter'");
  });

  it('leaves the font variable to Astro when a web font is chosen', () => {
    const css = tokensCss(
      designSchema.parse({
        fonts: {
          body: {
            family: 'Literata',
            provider: 'fontsource',
            weights: ['400'],
            styles: ['normal'],
          },
        },
      }),
    );
    expect(css).not.toContain('--shell-font-body');
  });

  it('splits a body at its top-level placeholders and finds every image', () => {
    const html =
      '<p>Intro <shell-img src="./a.png" alt="A &#x26; B" data-line="1"></shell-img></p>\n<shell-figure src="./b.webp" alt="B" data-caption="Cap" data-line="3"></shell-figure>\n<shell-callout data-kind="tip" data-title="Tip"><p>Hi</p></shell-callout>';
    expect(findImages(html).map((i) => [i.kind, i.src, i.alt, i.line])).toEqual([
      ['img', './a.png', 'A & B', 1],
      ['figure', './b.webp', 'B', 3],
    ]);
    expect(splitBody(html).map((s) => s.type)).toEqual(['html', 'figure', 'callout']);
    expect(decodeEntities('&#34;x&#x22;&amp;')).toBe('"x"&');
  });
});
