// @ts-check
// The home page's presets in a browser (CP-0009; §10.3, §10.4, §17.2). For each preset, and one
// layout that holds the remaining styles, this builds the example with 45 extra posts, and checks
// its home page: axe in light and dark, one h1, the HTML within 30 KB gzipped, a post's title in the
// first screen of a laptop (and, after a featured post, the next section's start), no sideways
// scrolling at 320 px, and that the editor's preview of the sections draws the same page. The
// newsletter is on for the run, with the subscribe box's own words (CP-0010), so the presets with a
// subscribe section check that box too. It restores the example afterwards, so pnpm check builds it
// as it is.
//
// Usage: node scripts/check-layouts.mjs [--keep]
//   --keep   leave the extra posts, the last layout.json and the newsletter switched on for a look
//            afterwards; git restores the site's own layout.json and newsletter.json
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '..');
const SITE = join(ROOT, 'examples/kitchen-sink');
const POSTS = join(SITE, 'src/content/posts');
const LAYOUT = join(SITE, 'src/settings/layout.json');
const NEWSLETTER = join(SITE, 'src/settings/newsletter.json');
const EXTRA = 45;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const LAPTOP = { width: 1280, height: 720 };
const KB = 1024;
// The site's own layout.json, put back afterwards: a writer may have saved one in Settings → Layout.
const SAVED_LAYOUT = existsSync(LAYOUT) ? readFileSync(LAYOUT) : undefined;
const SAVED_NEWSLETTER = readFileSync(NEWSLETTER);
const SITE_URL = /** @type {{ url: string }} */ (
  JSON.parse(readFileSync(join(SITE, 'src/settings/site.json'), 'utf8'))
).url;

const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });

// Built by tsc -b, which pnpm check runs first.
const { PRESET_NAMES, presetSections } = await import(
  join(ROOT, 'packages/core/dist/layout/presets.js')
);
const { serveDist } = await import(join(ROOT, 'packages/cli/dist/check/serve.js'));

/** @param {number} n */
const extraDir = (n) => join(POSTS, `layout-check-${String(n).padStart(2, '0')}`);
const SERIES = ['series-a', 'series-b', 'series-c'];

function writeExtraPosts() {
  const cover = join(POSTS, 'reference-post/lake.webp');
  for (let n = 0; n < EXTRA; n++) {
    const dir = extraDir(n);
    mkdirSync(dir, { recursive: true });
    const withCover = n % 2 === 0;
    if (withCover) copyFileSync(cover, join(dir, 'cover.webp'));
    const date = new Date(Date.UTC(2026, 9, 1, 9) + n * 3_600_000).toISOString().slice(0, 16);
    const title =
      n % 5 === 0
        ? `Layout check ${String(n)}: a longer title that has to wrap across two lines on a phone`
        : `Layout check ${String(n)}`;
    writeFileSync(
      join(dir, 'index.md'),
      [
        '---',
        `id: lc${String(n).padStart(24, '0')}`,
        `title: "${title}"`,
        ...(n % 3 === 0 ? ['subtitle: A subtitle, as a featured post shows it'] : []),
        `date: ${date}Z`,
        'tags:',
        `  - ${SERIES[n % 3] ?? 'series-a'}`,
        ...(withCover
          ? ['cover: ./cover.webp', 'coverAlt: A lake at dusk below a ridge of hills']
          : []),
        '---',
        '',
        'A paragraph of text, so the post has a description and a reading time.',
        '',
      ].join('\n'),
    );
  }
}

/** The newsletter on, with its own words: a link, emphasis and a character to escape (CP-0010). */
function enableNewsletter() {
  const saved = /** @type {Record<string, unknown>} */ (JSON.parse(SAVED_NEWSLETTER.toString()));
  writeFileSync(
    NEWSLETTER,
    `${JSON.stringify(
      {
        ...saved,
        enabled: true,
        // The build wants the sender on the site's own domain; nothing is sent from this build.
        fromEmail: `letters@${new URL(SITE_URL).hostname}`,
        startedAt: '2026-01-01T09:00',
        subscribe: {
          heading: 'Notes & letters from {site}',
          text: 'Every _Friday_, free. [Read the reference post](/reference-post/) first.',
        },
        providerOptions: { resend: { segmentId: 'segment-example' } },
      },
      null,
      2,
    )}\n`,
  );
}

function cleanUp() {
  for (let n = 0; n < EXTRA; n++) rmSync(extraDir(n), { recursive: true, force: true });
  writeFileSync(NEWSLETTER, SAVED_NEWSLETTER);
  if (SAVED_LAYOUT === undefined) rmSync(LAYOUT, { force: true });
  else writeFileSync(LAYOUT, SAVED_LAYOUT);
}

const layouts = {
  ...Object.fromEntries(
    /** @type {string[]} */ (PRESET_NAMES).map((name) => [name, presetSections(name, SERIES)]),
  ),
  // The styles no preset uses: a stacked featured post, a headed list, minimal, tags and text.
  'other styles': [
    { type: 'featured', style: 'stacked', post: 'tag:series-b' },
    { type: 'text', note: 'New here? Start with [the reference post](/reference-post/).' },
    { type: 'posts', heading: 'Latest', count: 6 },
    { type: 'posts', from: 'tag:series-c', style: 'minimal', count: 6 },
    { type: 'tags' },
  ],
};

/**
 * @param {string} name
 * @param {unknown[]} home
 * @param {import('@playwright/test').Browser} browser
 * @param {string} base
 */
async function checkHome(name, home, browser, base) {
  const problems = [];
  const html = readFileSync(join(SITE, 'dist/index.html'));
  // The editor's preview of the same sections (phase 3) must draw what the build wrote.
  const built = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html.toString('utf8'))?.[1] ?? '';
  const previewPage = await browser.newPage();
  await previewPage.goto(`${base}/admin/preview/data.json`);
  const drawn = await previewPage.evaluate(async (sections) => {
    const url = '/admin/preview/preview.js';
    const preview = await import(url);
    return (
      await preview.previewPage(
        'home',
        { home: sections },
        'layout',
        /** @param {string} p */ (p) => p,
      )
    ).output.article;
  }, home);
  await previewPage.close();
  const comparable = (/** @type {string} */ text) =>
    text.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
  if (comparable(drawn) !== comparable(built)) {
    problems.push(
      `the editor's preview draws a different page from the build:\n  built:   ${comparable(built).slice(0, 400)}\n  preview: ${comparable(drawn).slice(0, 400)}`,
    );
  }
  const gzipped = gzipSync(html).length;
  if (gzipped > 30 * KB) {
    problems.push(`the HTML is ${(gzipped / KB).toFixed(1)} KB gzipped; the budget is 30 KB`);
  }
  for (const scheme of /** @type {const} */ (['light', 'dark'])) {
    const context = await browser.newContext({ colorScheme: scheme, viewport: LAPTOP });
    const page = await context.newPage();
    await page.goto(`${base}/`);
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    for (const v of violations) {
      const where = v.nodes
        .slice(0, 3)
        .map((node) => node.target.join(' '))
        .join(', ');
      problems.push(`${scheme}: ${v.id}, ${v.help}, at ${where}`);
    }
    if (scheme === 'light') {
      const h1s = await page.locator('h1').count();
      if (h1s !== 1) problems.push(`it has ${String(h1s)} h1 elements; a page has one`);
      const title = await page
        .locator('.shell-featured-title a, .shell-card-title a')
        .first()
        .boundingBox();
      if (title === null || title.y + title.height > LAPTOP.height) {
        problems.push(
          `no post's title is in the first screen at ${String(LAPTOP.width)}×${String(LAPTOP.height)}`,
        );
      }
      const next = await page.locator('.shell-section-featured + .shell-section').first();
      if ((await next.count()) > 0) {
        const box = await next.boundingBox();
        if (box === null || box.y > LAPTOP.height) {
          problems.push('the section after the featured post starts below the first screen');
        }
      }
      await page.setViewportSize({ width: 320, height: 640 });
      const scroll = await page.evaluate(
        () => /** @type {any} */ (globalThis).document.documentElement.scrollWidth,
      );
      if (scroll > 320)
        problems.push(`at 320 px wide the page scrolls sideways (${String(scroll)} px)`);
    }
    await context.close();
  }
  return problems.map((p) => `${name}: ${p}`);
}

const problems = [];
writeExtraPosts();
enableNewsletter();
const browser = await chromium.launch();
try {
  for (const [name, home] of Object.entries(layouts)) {
    writeFileSync(LAYOUT, `${JSON.stringify({ home }, null, 2)}\n`);
    execFileSync('pnpm', ['--filter', 'kitchen-sink', 'build'], { cwd: ROOT, stdio: 'pipe' });
    const server = await serveDist(join(SITE, 'dist'));
    try {
      const found = await checkHome(name, home, browser, server.url.replace(/\/$/, ''));
      problems.push(...found);
      console.log(`${found.length === 0 ? '✓' : '✗'} ${name}`);
    } finally {
      await server.close();
    }
  }
} finally {
  await browser.close();
  if (!values.keep) cleanUp();
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Every layout passed, on a home page with ${String(EXTRA)} extra posts.`);
