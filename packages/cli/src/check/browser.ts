// The browser checks of shinuchi check (Tooling and release tab, Tests): accessibility with axe on
// every page type in light and dark, and page weight against §10.4.
import { AxeBuilder } from '@axe-core/playwright';
import { chromium, type Browser as PwBrowser, type Response } from 'playwright-core';
import { chromePath, NO_CHROME } from './chrome.js';
import type { Build } from './files.js';
import { serveDist } from './serve.js';

const KB = 1024;

/** One page of each type, from the build's manifest and files. */
export function pageTypes(build: Build): Record<string, string> {
  const manifest = build.files.has('/_shell/manifest.json')
    ? (JSON.parse(build.read('/_shell/manifest.json')) as {
        posts: { visibility: string; url?: string }[];
        pages: string[];
      })
    : { posts: [], pages: [] };
  const path = (url: string | undefined) => (url === undefined ? undefined : new URL(url).pathname);
  const first = (prefix: string) =>
    [...build.files]
      .filter(
        (f) => f.startsWith(prefix) && f.endsWith('/index.html') && f !== `${prefix}index.html`,
      )
      .sort()[0]
      ?.replace(/index\.html$/, '');
  // The heaviest public post, so the budgets of §10.4 hold for every post, not only the newest.
  const posts = manifest.posts
    .flatMap((p) => (p.visibility === 'public' ? [path(p.url)] : []))
    .filter((p): p is string => p !== undefined && build.files.has(`${p}index.html`));
  const size = (p: string) => build.read(`${p}index.html`).length;
  const heaviest = posts.reduce<string | undefined>(
    (best, p) => (best === undefined || size(p) > size(best) ? p : best),
    undefined,
  );
  const candidates: Record<string, string | undefined> = {
    home: '/',
    post: heaviest,
    page: path(manifest.pages[0]),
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

/** Transferred bytes, gzipped, against §10.4: no JavaScript, HTML, one CSS file, fonts, and the post total. */
export async function checkPageWeight(build: Build): Promise<string[]> {
  const all = pageTypes(build);
  const pages = Object.fromEntries(
    ['home', 'post', 'archive', 'subscribe'].flatMap((t) =>
      all[t] === undefined ? [] : [[t, all[t]]],
    ),
  ) as Record<string, string>;
  const result = await withBrowser(build, async (browser, base) => {
    const problems: string[] = [];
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
      const sum = (kind: string) =>
        loaded.filter((r) => r.type === kind).reduce((n, r) => n + r.bytes, 0);
      const count = (kind: string) => loaded.filter((r) => r.type === kind).length;
      const html = sum('document');
      const htmlBudget = type === 'archive' ? 100 * KB : 30 * KB;
      if (count('script') > 0)
        problems.push(
          `${type} page ${path} loads ${String(count('script'))} script(s); core pages load none`,
        );
      if (html > htmlBudget)
        problems.push(
          `${type} page ${path}: ${(html / KB).toFixed(1)} KB of HTML, over ${String(htmlBudget / KB)} KB`,
        );
      if (count('stylesheet') > 1 && type !== 'post')
        problems.push(
          `${type} page ${path} loads ${String(count('stylesheet'))} CSS files; the budget is one`,
        );
      const css = loaded
        .filter((r) => r.type === 'stylesheet' && !r.url.includes('/katex/'))
        .reduce((n, r) => n + r.bytes, 0);
      if (css > 15 * KB)
        problems.push(`${type} page ${path}: ${(css / KB).toFixed(1)} KB of CSS, over 15 KB`);
      const fonts = loaded.filter((r) => r.type === 'font' && !r.url.includes('/katex/')).length;
      if (fonts > 4)
        problems.push(`${type} page ${path} loads ${String(fonts)} font files; the budget is 4`);
      if (type === 'post') {
        // KaTeX's CSS and fonts load only on pages with math (§3.1), outside the default theme the
        // §10.4 budget measures, as the CSS and font limits above already treat them.
        const total = loaded
          .filter((r) => r.type !== 'image' && !r.url.includes('/katex/'))
          .reduce((n, r) => n + r.bytes, 0);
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
  return typeof result === 'string' ? [result] : result;
}
