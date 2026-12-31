// The browser checks of shinuchi check (Tooling and release tab, Tests): accessibility with axe on
// every page type in light and dark, and page weight against §10.4.
import { gzipSync } from 'node:zlib';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium, type Browser as PwBrowser, type Response } from 'playwright-core';
import { chromePath, NO_CHROME } from './chrome.js';
import { readFileSync } from 'node:fs';
import { htmlPages, pageUrl, type Build } from './files.js';
import { serveDist } from './serve.js';

const KB = 1024;

const path = (url: string | undefined) => (url === undefined ? undefined : new URL(url).pathname);

/** The addresses of the public posts and of the pages, which the build's manifest lists. */
function published(build: Build): { posts: string[]; pages: string[] } {
  if (!build.files.has('/_shell/manifest.json')) return { posts: [], pages: [] };
  const manifest = JSON.parse(build.read('/_shell/manifest.json')) as {
    posts: { visibility: string; url?: string }[];
    pages: string[];
  };
  const built = (p: string | undefined): p is string =>
    p !== undefined && build.files.has(`${p}index.html`);
  return {
    posts: manifest.posts
      .flatMap((p) => (p.visibility === 'public' ? [path(p.url)] : []))
      .filter(built),
    pages: manifest.pages.map(path).filter(built),
  };
}

/** One page of each type, from the build's manifest and files. */
export function pageTypes(build: Build): Record<string, string> {
  const { posts, pages } = published(build);
  const first = (prefix: string) =>
    [...build.files]
      .filter(
        // One name deep: a long list's later pages (CP-0025) aren't its main page.
        (f) => f.startsWith(prefix) && /^[^/]+\/index\.html$/.test(f.slice(prefix.length)),
      )
      .sort()[0]
      ?.replace(/index\.html$/, '');
  // The heaviest public post, so the budgets of §10.4 hold for every post, not only the newest.
  const size = (p: string) => build.read(`${p}index.html`).length;
  const heaviest = posts.reduce<string | undefined>(
    (best, p) => (best === undefined || size(p) > size(best) ? p : best),
    undefined,
  );
  const candidates: Record<string, string | undefined> = {
    home: '/',
    post: heaviest,
    page: pages[0],
    archive: '/archive/',
    tags: '/tags/',
    tag: first('/tags/'),
    author: first('/authors/'),
    subscribe: '/subscribe/',
    'check-email': '/subscribe/check-email/',
    confirmed: '/subscribe/confirmed/',
    error: '/subscribe/error/',
    unsubscribed: '/unsubscribed/',
    privacy: '/privacy/',
    'not found': '/404.html',
  };
  return Object.fromEntries(
    Object.entries(candidates).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        (build.files.has(entry[1]) || build.files.has(`${entry[1]}index.html`)),
    ),
  );
}

async function withBrowser<T>(
  build: Build,
  run: (browser: PwBrowser, base: string) => Promise<T>,
): Promise<T | string> {
  const executablePath = chromePath();
  if (executablePath === null) return NO_CHROME;
  let browser: PwBrowser;
  try {
    browser = await chromium.launch({ executablePath });
  } catch (error) {
    return `The browser at ${executablePath} didn't start: ${error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)}`;
  }
  const server = await serveDist(build.dist);
  try {
    return await run(browser, server.url);
  } finally {
    await browser.close();
    await server.close();
  }
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];

/** axe on every page type, in light and dark: no violations. */
export async function checkAccessibility(build: Build): Promise<string[]> {
  const pages = pageTypes(build);
  const result = await withBrowser(build, async (browser, base) => {
    const problems: string[] = [];
    for (const scheme of ['light', 'dark'] as const) {
      const context = await browser.newContext({ colorScheme: scheme });
      const page = await context.newPage();
      for (const [type, path] of Object.entries(pages)) {
        await page.goto(base + path);
        const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        for (const v of violations) {
          const where = v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(' '))
            .join(', ');
          problems.push(`${type} page ${path} (${scheme}): ${v.id}, ${v.help}, at ${where}`);
        }
      }
      await context.close();
    }
    return problems;
  });
  return typeof result === 'string' ? [result] : result;
}

const EXPLORER = '/_shell/blocks/start.js';

/** The interactive block scripts, the controls each adds, and what writers call the block. */
const CONTROLS: Record<string, { selector: string; name: string; key?: string | null }> = {
  [EXPLORER]: { selector: 'shell-explorer input[type=range]', name: 'explorer' },
  '/_shell/blocks/compare.js': {
    selector: '.shell-block-compare input[type=range]',
    name: 'comparison',
  },
  '/_shell/blocks/recipe.js': {
    selector: '.shell-block-recipe input[type=number]',
    name: 'recipe',
    key: 'ArrowUp',
  },
  // A click starts it, and takes the picture away.
  '/_shell/blocks/simulation.js': {
    selector: '.shell-simulation-start:is(a, button)',
    name: 'simulation',
    key: null,
  },
};

/** The entry scripts each page declares; a build before the Copy button declared only explorers. */
function blockScripts(build: Build): Record<string, string[]> {
  const blocks = build.facts.blocks;
  return (
    blocks?.scripts ?? Object.fromEntries((blocks?.pages ?? []).map((path) => [path, [EXPLORER]]))
  );
}

// Charge all chunks, even when the reader never scrolls far enough to request them.
/** Checks them, and returns the bytes of script each page's blocks may load. */
function checkBlocks(build: Build, problems: string[]): Map<string, number> {
  const pageBytes = new Map<string, number>();
  const blocks = build.facts.blocks;
  const declared = blockScripts(build);
  for (const file of htmlPages(build)) {
    if (file.startsWith('/admin/')) continue;
    const path = pageUrl(file);
    const sources = [...build.read(file).matchAll(/<script\b[^>]*\ssrc=["']([^"']+)["']/gi)]
      .map((m) => m[1] ?? '')
      .filter((src) => src.startsWith('/_shell/blocks/'));
    const expected = declared[path] ?? [];
    for (const src of expected)
      if (!sources.includes(src)) problems.push(path + ' is missing the block script ' + src);
    for (const src of sources)
      if (!expected.includes(src))
        problems.push(path + ' loads the block script ' + src + ' outside its declared pages');
  }
  if (!blocks) return pageBytes;
  const own = new Map((blocks.modules ?? []).map((script) => [script.src, script]));
  const bytes = new Map<string, number>();
  let size = 0;
  for (const file of blocks.files) {
    if (!build.files.has(file)) {
      problems.push('Missing block script ' + file);
      continue;
    }
    const zipped = gzipSync(build.read(file)).byteLength;
    bytes.set(file, zipped);
    const script = own.get(file);
    if (script === undefined) size += zipped;
    else if (zipped > script.maxBytes)
      problems.push(
        `The script of the block ${script.name} is ${String(zipped)} gzipped bytes, over the ${String(script.maxBytes)} its module declares`,
      );
  }
  // A module's scripts and core's share one page's 16 KB (CP-0008).
  for (const [path, scripts] of Object.entries(declared)) {
    const added = scripts.filter((src) => own.has(src));
    const core = added.length < scripts.length ? size : 0;
    const total = added.reduce((sum, src) => sum + (bytes.get(src) ?? 0), core);
    pageBytes.set(path, total);
    if (added.length > 0 && total > 16 * KB)
      problems.push(
        `${path}: its blocks load ${String(total)} gzipped bytes of script, over the ${String(16 * KB)} one page's blocks may add`,
      );
  }
  const budget = Math.min(blocks.maxBytes, 16 * KB);
  if (size > budget)
    problems.push(
      'Block scripts use ' +
        String(size) +
        ' gzipped bytes, over the budget of ' +
        String(budget) +
        ' bytes',
    );
  return pageBytes;
}

const htmlBudget = (address: string) => (address === '/archive/' ? 100 * KB : 30 * KB);

const overHtml = (type: string, address: string, bytes: number) =>
  `${type} page ${address}: ${(bytes / KB).toFixed(1)} KB of HTML, over ${String(htmlBudget(address) / KB)} KB`;

/**
 * The HTML of every page a reader can find, gzipped, against §10.4. Tag, author and post pages grow
 * with the writing, so one page of each type says nothing about the rest. An unlisted post is left
 * out, as pageTypes leaves it out: naming it would put its address in a build log.
 */
export function checkHtmlWeight(build: Build): string[] {
  const { posts, pages } = published(build);
  const under = (prefix: string) =>
    [...build.files]
      .filter((f) => f.startsWith(prefix) && f.endsWith('/index.html'))
      .map((f) => f.slice(0, -'index.html'.length))
      .filter((f) => f !== prefix)
      .sort();
  const { home, archive, tags, subscribe, privacy } = pageTypes(build);
  const found: [string, string | undefined][] = [
    ['home', home],
    ['archive', archive],
    ['tags', tags],
    ['subscribe', subscribe],
    ['privacy', privacy],
    ...posts.map((p): [string, string] => ['post', p]),
    ...pages.map((p): [string, string] => ['page', p]),
    ...under('/tags/').map((p): [string, string] => ['tag', p]),
    ...under('/authors/').map((p): [string, string] => ['author', p]),
  ];
  return found.flatMap(([type, address]) => {
    if (address === undefined) return [];
    const file = `${address}index.html`;
    // Gzip only makes a page this small larger by a few bytes, so it can't be over.
    if ((build.sizes.get(file) ?? 0) < htmlBudget(address)) return [];
    const bytes = gzipSync(build.read(file)).length;
    return bytes > htmlBudget(address) ? [overHtml(type, address, bytes)] : [];
  });
}

/**
 * Transferred bytes, gzipped, against §10.4: every page's HTML, and in a browser, on one page of
 * each main type, no JavaScript, one CSS file, fonts, and the post total.
 */
export async function checkPageWeight(build: Build): Promise<string[]> {
  const heavy = checkHtmlWeight(build);
  const all = pageTypes(build);
  const pages = Object.fromEntries(
    ['home', 'post', 'archive', 'subscribe'].flatMap((t) =>
      all[t] === undefined ? [] : [[t, all[t]]],
    ),
  ) as Record<string, string>;
  const blocks = build.facts.blocks;
  for (const path of blocks?.pages ?? []) {
    if (!Object.values(pages).includes(path)) pages['block ' + path] = path;
  }
  const result = await withBrowser(build, async (browser, base) => {
    const problems: string[] = [];
    const blockBytes = checkBlocks(build, problems);
    const context = await browser.newContext({ extraHTTPHeaders: { 'Accept-Encoding': 'gzip' } });
    for (const [type, path] of Object.entries(pages)) {
      const page = await context.newPage();
      const responses: Promise<{ type: string; url: string; bytes: number } | null>[] = [];
      // A response that arrives as the page closes, such as a late lazy image, can't be measured;
      // it is left out rather than left to reject unhandled.
      const listen = (response: Response) => {
        responses.push(
          response
            .request()
            .sizes()
            .then((s) => ({
              type: response.request().resourceType(),
              url: response.url(),
              bytes: s.responseBodySize,
            }))
            .catch(() => null),
        );
      };
      page.on('response', listen);
      await page.goto(base + path, { waitUntil: 'load' });
      page.off('response', listen);
      const loaded = (await Promise.all(responses)).filter((r) => r !== null);
      const interactive = blocks?.pages.includes(path) === true;
      const allowed = (url: string) =>
        interactive && blocks.files.some((file) => url === base + file);
      const unexpected = loaded.filter((r) => r.type === 'script' && !allowed(r.url));
      if (unexpected.length > 0)
        problems.push(
          `${type} page ${path} loads ${String(unexpected.length)} script(s); core pages load none`,
        );
      // A block file's CSS loads only on the pages that use it, up to 4 KB each (CP-0008).
      const own = loaded.filter(
        (r) => r.type === 'stylesheet' && r.url.includes('/_astro/blocks/'),
      );
      const ownBytes = own.reduce((n, r) => n + r.bytes, 0);
      if (ownBytes > 16 * KB)
        problems.push(
          `${type} page ${path}: its blocks add ${(ownBytes / KB).toFixed(1)} KB of CSS, over 16 KB`,
        );
      // KaTeX's CSS loads only on pages with math, outside this limit as it is outside the others.
      const sheets = loaded.filter((r) => r.type === 'stylesheet' && !r.url.includes('/katex/'));
      if (sheets.length - own.length > 1)
        problems.push(
          `${type} page ${path} loads ${String(sheets.length)} CSS files; the budget is one`,
        );
      const css = loaded
        .filter((r) => r.type === 'stylesheet' && !r.url.includes('/katex/'))
        .reduce((n, r) => n + r.bytes, -ownBytes);
      if (css > 15 * KB)
        problems.push(`${type} page ${path}: ${(css / KB).toFixed(1)} KB of CSS, over 15 KB`);
      const fonts = loaded.filter((r) => r.type === 'font' && !r.url.includes('/katex/')).length;
      if (fonts > 4)
        problems.push(`${type} page ${path} loads ${String(fonts)} font files; the budget is 4`);
      if (type === 'post') {
        // KaTeX's CSS and fonts load only on pages with math (§3.1), outside the default theme the
        // §10.4 budget measures, as the CSS and font limits above already treat them.
        const total = loaded
          .filter((r) => r.type !== 'image' && !r.url.includes('/katex/') && !allowed(r.url))
          .reduce((n, r) => n + r.bytes, (blockBytes.get(path) ?? 0) - ownBytes);
        if (total > 50 * KB)
          problems.push(
            `post page ${path}: ${(total / KB).toFixed(1)} KB without images, over the 50 KB budget`,
          );
      }
      await page.close();
    }
    await context.close();
    return problems;
  });
  return [...heavy, ...(typeof result === 'string' ? [result] : result)];
}

// https://github.com/GoogleChrome/web-vitals#report-the-value-on-every-change
// https://web.dev/articles/inp — measure every explorer in a local browser. The
// measurement library is injected by Playwright and never copied to the site.
export async function checkResponsiveness(build: Build): Promise<string[]> {
  const pages = Object.entries(blockScripts(build))
    .map(([path, scripts]) => [path, scripts.flatMap((src) => CONTROLS[src] ?? [])] as const)
    .filter(([, controls]) => controls.length > 0);
  if (!pages.length) return [];
  const vitals = readFileSync(
    new URL('./web-vitals.iife.js', import.meta.resolve('web-vitals')),
    'utf8',
  );
  const result = await withBrowser(build, async (browser, base) => {
    const problems: string[] = [];
    for (const [path, controls] of pages) {
      const page = await browser.newPage();
      try {
        await page.addInitScript({
          content:
            vitals +
            '\nwebVitals.onINP(metric => { window.shellINP = metric.value }, {reportAllChanges:true, durationThreshold:16})',
        });
        await page.goto(base + path);
        let missing = false;
        for (const { selector, name, key = 'ArrowRight' } of controls) {
          const sliders = await page.locator(selector).all();
          if (!sliders.length) {
            problems.push(path + ' has no ' + name + ' controls to check');
            missing = true;
            continue;
          }
          for (const slider of sliders) {
            await slider.scrollIntoViewIfNeeded({ timeout: 3000 });
            await slider.click({ timeout: 3000 });
            if (key !== null) await slider.press(key, { timeout: 3000 });
          }
        }
        if (missing) continue;
        // Give the final paint and PerformanceObserver delivery a chance to run.
        await page.evaluate(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 100))))',
        );
        const inp = await page.evaluate<number>('window.shellINP ?? 0');
        if (inp > 200)
          problems.push(path + ' took ' + String(inp) + ' ms to respond, over the limit of 200 ms');
      } catch {
        const names = controls.map((control) => control.name).join(' and ');
        problems.push(path + ' could not run the ' + names + ' controls');
      } finally {
        await page.close();
      }
    }
    return problems;
  });
  return typeof result === 'string' ? [result] : result;
}
