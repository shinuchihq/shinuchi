// What a build knows before Astro renders a page, and what astro:build:done writes from it (Build
// tab, Integration lifecycle): plan.ts, the settings module, check.json and the preview's data.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { previewData } from '../src/cms/preview/data.js';
import { existsInDist, previewCss } from '../src/finish.js';
import { checkFacts } from '../src/machine/files.js';
import { planSite } from '../src/plan.js';
import { mainSubset, subsetsFor, withOwnBold } from '../src/theme/fonts.js';
import type { ShellModule } from '../src/types.js';
import { settingsModule, VIRTUAL_TYPES } from '../src/vite/virtual-modules.js';

const EXAMPLE = resolve(import.meta.dirname, '../../../examples/kitchen-sink/src/settings');
const roots: string[] = [];

/** A site with the kitchen-sink's settings, and these files on top. */
function site(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'shell-plan-'));
  roots.push(root);
  cpSync(EXAMPLE, join(root, 'src/settings'), { recursive: true });
  mkdirSync(join(root, 'public'), { recursive: true });
  writeFileSync(join(root, 'public/favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const json = (path: string, change: (value: Record<string, unknown>) => void) => (root: string) => {
  const file = join(root, path);
  const value = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  change(value);
  writeFileSync(file, JSON.stringify(value));
};

const module = (name: string, extra: Partial<ShellModule> = {}): ShellModule => ({
  name,
  settingsKey: name,
  degrade: 'Nothing shows.',
  ...extra,
});

beforeAll(() => {
  vi.stubEnv('SHELL_REPO', 'owner/my-site');
  vi.stubEnv('SHELL_BUILD_TIME', '2026-11-06T09:30:00Z');
});
afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('planSite', () => {
  it('knows the settings, the build, KaTeX and the cache, with no problems', () => {
    const root = site();
    const { plan, problems } = planSite(root, undefined, 'build');
    expect(problems.errors).toEqual([]);
    expect(plan.build.repo).toBe('owner/my-site');
    expect(plan.settings.site.url).toMatch(/^https:\/\//);
    expect(plan.settingsFiles.length).toBeGreaterThan(0);
    expect(plan.katex.css).toBe(`/_astro/katex/${plan.katex.version}/katex.min.css`);
    expect(plan.cacheDir).toBe(join(root, 'node_modules/.astro/shinuchi'));
    expect(planSite(root, undefined, 'build', join(root, '.cache')).plan.cacheDir).toBe(
      join(root, '.cache/shinuchi'),
    );
    expect(plan.modulesOn.map((m) => m.name)).toEqual(['blocks']);
  });

  it('turns on the modules features.json names, and gathers every outside origin once', () => {
    const root = site();
    json('src/settings/features.json', (f) => {
      f.search = { enabled: true };
      f.comments = { enabled: false };
      f.frameOrigins = ['https://www.youtube-nocookie.com'];
    })(root);
    const search = module('search', {
      origins: { script: ['https://cdn.example.com'], frame: ['https://www.youtube-nocookie.com'] },
    });
    const { plan } = planSite(root, { modules: [search, module('comments')] }, 'build');
    expect(plan.modulesOn.map((m) => m.name)).toEqual(['blocks', 'search']);
    expect(plan.checks.origins).toEqual([
      'https://cdn.example.com',
      'https://www.youtube-nocookie.com',
    ]);
  });

  it('refuses two modules with one name or one settings key', () => {
    const { problems } = planSite(
      site(),
      { modules: [module('search'), module('search'), module('a', { settingsKey: 'search' })] },
      'build',
    );
    // Once for the second name, then twice for the second and third settings key.
    expect(problems.errors).toEqual(
      Array.from(
        { length: 3 },
        () => 'Two modules are named "search". Remove one of them from shell({ modules }).',
      ),
    );
  });

  it('names the overridden components, from src/overrides/ and the theme', () => {
    const root = site({ 'src/overrides/PostHeader.astro': '<header />' });
    const { plan } = planSite(
      root,
      { theme: { name: 'quiet', components: { Footer: './theme/Footer.astro' } } },
      'build',
    );
    expect(plan.overrides).toEqual(['PostHeader']);
    expect(plan.overridden).toEqual(expect.arrayContaining(['PostHeader', 'Footer']));
    expect(plan.overridden).toHaveLength(2);
  });

  it('warns when the fonts need more than four files a page (§10.4)', () => {
    const root = site();
    json('src/settings/design.json', (d) => {
      d.fonts = {
        body: {
          family: 'Inter',
          provider: 'fontsource',
          weights: ['400', '500', '700'],
          styles: ['normal', 'italic'],
        },
        heading: null,
      };
    })(root);
    const { plan, problems } = planSite(root, undefined, 'build');
    expect(plan.checks.fontFiles).toBe(6);
    expect(problems.warnings).toContainEqual(expect.stringContaining('need 6 font files'));
  });

  it('collects a bad option as an error and still plans', () => {
    const { plan, problems } = planSite(site(), { modules: 'search' } as never, 'build');
    expect(problems.errors).toEqual([expect.stringMatching(/^shell\(\): options\.modules: /)]);
    expect(plan.settings.site.title).not.toBe('');
  });
});

describe('virtual:shell/settings', () => {
  it('exports exactly what its declaration says', () => {
    const { plan } = planSite(site(), undefined, 'build');
    const source = settingsModule(plan, '@shinuchi/core 0.0.0');
    const exported = [...source.matchAll(/^export const (\w+) = /gm)].map((m) => m[1]);
    const declared = VIRTUAL_TYPES.slice(
      VIRTUAL_TYPES.indexOf("'virtual:shell/settings'"),
      VIRTUAL_TYPES.indexOf("'virtual:shell/post-images'"),
    );
    expect(exported).toEqual([...declared.matchAll(/export const (\w+):/g)].map((m) => m[1]));
    expect(source).toContain('export const build = {"time":"2026-11-06T09:30:00Z"');
  });
});

describe('.shell/check.json', () => {
  it('counts static and dynamic redirects, and carries the plan’s checks', () => {
    const facts = checkFacts({
      siteUrl: 'https://example.com',
      headers: '/*\n  X: y\n',
      checks: { contrast: ['low'], fontFiles: 2, origins: ['https://cdn.example.com'] },
      drafts: [{ id: 'a', text: 'Draft' }],
      rules: [{ from: '/old/' }, { from: '/p/:slug' }, { from: '/feed' }, { from: '/x/*' }],
      postalAddress: '1 Example Street',
    });
    expect(facts).toEqual({
      version: 1,
      siteUrl: 'https://example.com',
      headers: '/*\n  X: y\n',
      origins: ['https://cdn.example.com'],
      contrast: ['low'],
      fontFiles: 2,
      drafts: [{ id: 'a', text: 'Draft' }],
      redirects: { static: 2, dynamic: 2 },
      postalAddress: '1 Example Street',
    });
  });
});

describe('/admin/preview/data.json', () => {
  it('fills the newsletter’s words and cuts the frame from the home page', () => {
    const { plan } = planSite(site(), undefined, 'build');
    const data = previewData({
      kinds: [],
      hashes: {},
      settings: plan.settings,
      katexCss: plan.katex.css,
      overridden: ['Footer'],
      content: { authors: { me: 'Me' }, tagTitles: {}, posts: [], homePosts: [], samples: [] },
      presets: { journal: [] },
      frameHtml:
        '<html lang="en"><head></head><body><header>H</header><main id="main" class="shell-main">x</main><footer>F</footer></body></html>',
    });
    expect(data.consentNoticeHtml).not.toContain('{site}');
    expect(data.consentNoticeHtml).toContain(plan.settings.site.title);
    expect(data).toMatchObject({
      version: 1,
      language: plan.settings.site.language,
      katexCss: plan.katex.css,
      overridden: ['Footer'],
      authors: { me: 'Me' },
      home: { title: plan.settings.site.title, presets: { journal: [] } },
      frame: { header: '<header>H</header>', footer: '<footer>F</footer>' },
    });
  });
});

describe('the built files astro:build:done reads', () => {
  it('finds a redirect target as a file or a page', () => {
    const dist = mkdtempSync(join(tmpdir(), 'shell-dist-'));
    roots.push(dist);
    mkdirSync(join(dist, 'about'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '');
    writeFileSync(join(dist, 'about/index.html'), '');
    writeFileSync(join(dist, 'feed.xml'), '');
    writeFileSync(join(dist, 'a b.txt'), '');
    for (const path of ['/', '/about/', '/about', '/feed.xml', '/a%20b.txt'])
      expect(existsInDist(dist, path), path).toBe(true);
    for (const path of ['/gone/', '/feed', '/100%zz'])
      expect(existsInDist(dist, path), path).toBe(false);
  });

  it('joins the home page’s own stylesheets in order, leaving out other sites’', () => {
    const dist = mkdtempSync(join(tmpdir(), 'shell-dist-'));
    roots.push(dist);
    mkdirSync(join(dist, '_astro'), { recursive: true });
    writeFileSync(join(dist, '_astro/a.css'), 'a{}');
    writeFileSync(join(dist, '_astro/b c.css'), 'b{}');
    const html =
      '<link rel="stylesheet" href="/_astro/b%20c.css?v=1"><link rel=stylesheet href="/_astro/a.css"><link rel="stylesheet" href="//cdn.example.com/x.css"><link rel="icon" href="/favicon.svg">';
    expect(previewCss(dist, html)).toBe('b{}\na{}');
  });
});

describe('font subsets', () => {
  it.each([
    ['en', 'latin', ['latin', 'latin-ext']],
    ['en-GB', 'latin', ['latin', 'latin-ext']],
    ['hi-IN', 'devanagari', ['latin', 'latin-ext', 'devanagari']],
    ['UK', 'cyrillic', ['latin', 'latin-ext', 'cyrillic']],
    ['el', 'greek', ['latin', 'latin-ext', 'greek']],
    ['', 'latin', ['latin', 'latin-ext']],
  ])('%s', (language, main, all) => {
    expect(mainSubset(language)).toBe(main);
    expect(subsetsFor(language)).toEqual(all);
  });
});

describe('a headline font without a bold (§10.4)', () => {
  const weights = (...list: (string | number)[]) =>
    withOwnBold(list.map((weight) => ({ weight }))).map((face) => face.weight);

  it('stands for the heavier weights itself, so the browser doesn’t thicken it', () => {
    expect(weights(400)).toEqual(['400 900']);
    expect(weights('400', '400')).toEqual(['400 900', '400 900']); // one for each script
    expect(weights(300, 500)).toEqual([300, '500 900']);
    expect(weights('300 500')).toEqual(['300 900']);
  });

  it('is left alone when it has one', () => {
    expect(weights(400, 700)).toEqual([400, 700]);
    expect(weights('400', '600')).toEqual(['400', '600']);
    expect(weights('200 900')).toEqual(['200 900']);
    expect(weights()).toEqual([]);
  });
});

it('ships Post blocks inside core, disabled by default and validated when present', () => {
  const root = site({ 'src/settings/features.json': '{}' });
  expect(planSite(root, undefined, 'build').plan.modulesOn).toEqual([]);
  json('src/settings/features.json', (f) => {
    f.blocks = { enabled: 'yes' };
  })(root);
  expect(planSite(root, undefined, 'build').problems.errors.join()).toContain('blocks.enabled');
  json('src/settings/features.json', (f) => {
    f.blocks = { enabled: true };
  })(root);
  const { plan } = planSite(root, undefined, 'build');
  expect(plan.modulesOn.map((m) => m.name)).toEqual(['blocks']);
  expect(plan.checks.origins).toEqual([]);
});
