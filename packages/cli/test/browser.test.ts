// shinuchi check's browser checks (Tooling and release tab, Tests): they must fail on real problems.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkAccessibility,
  checkHtmlWeight,
  checkPageWeight,
  checkResponsiveness,
  pageTypes,
} from '../src/check/browser.js';
import { readBuild } from '../src/check/files.js';

function site(home: string, more: Record<string, string> = {}, facts: object = {}) {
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
      ...facts,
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

  it("takes a tag's own page, not a later page of a long list (CP-0025)", () => {
    const build = site('<p>home</p>', {
      'tags/essays/index.html': '<p>one</p>',
      'tags/essays/2/index.html': '<p>two</p>',
    });
    expect(pageTypes(build).tag).toBe('/tags/essays/');
  });
});

it('counts deferred explorer code and rejects a loader on an undeclared page', async () => {
  const script = '<script type="module" src="/_shell/blocks/start.js"></script>';
  const build = site('<h1>Home</h1>', {
    'try/index.html': script,
    'about/index.html': script,
    'extra/index.html': script.replace('start.js', 'explorer.js'),
    '_shell/blocks/start.js': '',
    '_shell/blocks/explorer.js': 'const message = "Content loaded only after scrolling";',
  });
  build.facts.blocks = {
    pages: ['/try/'],
    maxBytes: 30,
    files: ['/_shell/blocks/start.js', '/_shell/blocks/explorer.js'],
  };
  const errors = (await checkPageWeight(build)).join('\n');
  expect(errors).toContain('/about/');
  expect(errors).toContain('/extra/');
  expect(errors).toContain('30 bytes');
});

it('expects each page to load exactly the block scripts declared for it', async () => {
  const tag = (name: string) => `<script type="module" src="/_shell/blocks/${name}.js"></script>`;
  const build = site('<h1>Home</h1>', {
    'code/index.html': tag('copy'),
    'both/index.html': tag('start') + tag('copy'),
    'short/index.html': tag('start'),
    'stray/index.html': tag('copy'),
    '_shell/blocks/start.js': '',
    '_shell/blocks/copy.js': '',
  });
  build.facts.blocks = {
    pages: ['/code/', '/both/', '/short/'],
    scripts: {
      '/code/': ['/_shell/blocks/copy.js'],
      '/both/': ['/_shell/blocks/start.js', '/_shell/blocks/copy.js'],
      '/short/': ['/_shell/blocks/start.js', '/_shell/blocks/copy.js'],
    },
    maxBytes: 8192,
    files: ['/_shell/blocks/start.js', '/_shell/blocks/copy.js'],
  };
  const errors = await checkPageWeight(build);
  expect(errors).toContain('/short/ is missing the block script /_shell/blocks/copy.js');
  expect(errors).toContain(
    '/stray/ loads the block script /_shell/blocks/copy.js outside its declared pages',
  );
  expect(errors.join('\n')).not.toMatch(/\/code\/|\/both\//);
  // Only pages with an explorer have sliders to measure.
  build.facts.blocks.scripts = { '/code/': ['/_shell/blocks/copy.js'] };
  expect(await checkResponsiveness(build)).toEqual([]);
});

it('checks actual slider interactions against 200 ms and fails closed for missing controls', async () => {
  const build = site('<h1>Home</h1>', {
    'slow/index.html':
      '<shell-explorer><input type="range" oninput="const end=performance.now()+300;while(performance.now()<end){}"></shell-explorer>',
    'fast/index.html': '<shell-explorer><input type="range"></shell-explorer>',
    'broken/index.html': '<p>missing</p>',
  });
  build.facts.blocks = { pages: ['/fast/', '/slow/', '/broken/'], maxBytes: 8192, files: [] };
  const errors = (await checkResponsiveness(build)).join('\n');
  expect(errors).not.toContain('/fast/');
  expect(errors).toContain('/slow/');
  expect(errors).toContain('200 ms');
  expect(errors).toContain('/broken/');
}, 30000);

it('holds a module’s block script to its own limit, its pages and the page’s 16 KB', async () => {
  const page = (src: string) =>
    `<!doctype html><html lang="en"><head><title>P</title></head><body><main><h1>P</h1><script type="module" src="${src}"></script></main></body></html>`;
  const [small, big] = ['/_shell/blocks/zoo/small.js', '/_shell/blocks/zoo/big.js'];
  const check = (maxBytes: number, scripts: Record<string, string[]>, body = '//') =>
    checkPageWeight(
      site(
        page(small),
        { 'other/index.html': page(big), [small.slice(1)]: '//', [big.slice(1)]: body },
        {
          blocks: {
            pages: Object.keys(scripts),
            maxBytes: 8192,
            scripts,
            files: [small, big],
            modules: [
              { name: 'zoo/small', src: small, maxBytes: 1000 },
              { name: 'zoo/big', src: big, maxBytes },
            ],
          },
        },
      ),
    );
  const both = { '/': [small], '/other/': [big] };
  expect(await check(1000, both)).toEqual([]);
  expect((await check(10, both)).join('\n')).toMatch(
    /The script of the block zoo\/big is \d+ gzipped bytes, over the 10 its module declares/,
  );
  expect((await check(1000, { '/': [small] })).join('\n')).toContain(
    `/other/ loads the block script ${big} outside its declared pages`,
  );
  // Hashes don't compress, so this file stays over 16 KB.
  let noise = '';
  for (let i = 0; i < 700; i++) noise += createHash('sha256').update(String(i)).digest('base64');
  expect((await check(16_384, both, `/*${noise}*/`)).join('\n')).toMatch(
    /\/other\/: its blocks load \d+ gzipped bytes of script, over the 16384 one page's blocks may add/,
  );
}, 60_000);

it('lets a page with a block and math load KaTeX’s CSS, and nothing else beside its own', async () => {
  const page = (...sheets: string[]) =>
    `<!doctype html><html lang="en"><head><title>P</title>${sheets.map((s) => `<link rel="stylesheet" href="${s}">`).join('')}</head><body><main><h1>P</h1></main></body></html>`;
  const files = { '_astro/site.css': '', '_astro/katex/1/k.css': '', '_astro/more.css': '' };
  const facts = { blocks: { pages: ['/math/', '/more/'], maxBytes: 8192, files: [], scripts: {} } };
  const build = site(
    page('/_astro/site.css'),
    {
      ...files,
      'math/index.html': page('/_astro/site.css', '/_astro/katex/1/k.css'),
      'more/index.html': page('/_astro/site.css', '/_astro/more.css'),
    },
    facts,
  );
  expect(await checkPageWeight(build)).toEqual([
    'block /more/ page /more/ loads 2 CSS files; the budget is one',
  ]);
}, 30_000);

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
      'tags/essays/2/index.html': heavy,
      'authors/ada/index.html': heavy,
    });
    const problems = checkHtmlWeight(build);
    expect(problems.map((p) => p.replace(/\d+\.\d/, 'N'))).toEqual([
      'post page /long-read/: N KB of HTML, over 30 KB',
      'tag page /tags/essays/: N KB of HTML, over 30 KB',
      'tag page /tags/essays/2/: N KB of HTML, over 30 KB',
      'author page /authors/ada/: N KB of HTML, over 30 KB',
    ]);
  });
});
