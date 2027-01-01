// @ts-check
// The looks (CP-0023), on real builds of the example, which holds every kind of block. Side by side:
//   - One copy, build after build: no look, Literary, a saved look with other colours, and no look
//     again. The last must equal the first, file for file: nothing of a look outlasts its choice. A
//     change of colours may render no post again and make no picture again.
//   - A copy in each other starting point, and one in a saved look of parts none of them uses.
// The editor's drawings of a post, the home page and the archive must be the pages the build made, but
// for their pictures' addresses.
// Each look must pass shinuchi check (accessibility in light and dark, contrast, page weight and the
// rest), send no script the site didn't send before, and leave the facts for search engines, the feed
// and the emails as they are but for their colours. Then the stylesheet of every combination of parts is weighed, whole.
//
// Usage: node scripts/check-looks.mjs [--keep]   (--keep leaves the copies in examples/.looks-check)
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { addPosts, buildSite, copyExample, hashFiles, ROOT, writeSettings } from './sites.mjs';

const run = promisify(execFile);
const COPIES = join(ROOT, 'examples/.looks-check');
const CHECKS =
  'links,feed,headers-csp,platform-limits,draft-privacy,email,contrast,url-guard,accessibility,page-weight,responsiveness';
/** Every build says it was made at one moment, so two builds of one site can be compared. */
const ENV = { ...process.env, SHELL_BUILD_TIME: new Date().toISOString() };
/** The most CSS a page may load (§10.4). */
const MOST_CSS = 15_360;
const core = join(ROOT, 'packages/core');
const { lookCss } = await import(join(core, 'dist/looks/css.js'));
const { MISSING, PARTS, STARTING_POINTS } = await import(join(core, 'dist/looks/looks.js'));
const { previewMarkdown } = await import(join(core, 'dist/cms/preview/markdown.js'));
const { renderPreview } = await import(join(core, 'dist/cms/preview/page.js'));
const { renderHomePreview } = await import(join(core, 'dist/cms/preview/home.js'));
const { archiveHtml } = await import(join(core, 'dist/cms/preview/look.js'));
const { readFrontMatter } = await import(join(core, 'dist/content/frontmatter.js'));
const fromCore = createRequire(join(core, 'package.json'));
const { transform } = fromCore('lightningcss');
const sharp = fromCore('sharp');

const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });
/** @type {string[]} */
const problems = [];
const expect = (/** @type {unknown} */ ok, /** @type {string} */ problem) => {
  if (!ok) problems.push(problem);
};

const expectSame = (/** @type {string} */ name, /** @type {string | null} */ differs) =>
  expect(differs === null, `${name}: the editor's preview isn't the page: ${differs ?? ''}`);

/** A look the starting points don't cover: the list style, and pairs of parts, that none has. */
const MIX = {
  ...MISSING,
  header: 'strip',
  headline: 'centered',
  posts: 'spreads',
  archive: 'contact',
  text: 'pictures',
  gallery: 'rows',
};
const design = (/** @type {string} */ name) =>
  name === 'none'
    ? {}
    : { edition: { look: name, looks: { Mix: MIX, Blue: withAccent('#1d4ed8', '#93c5fd') } } };
const withAccent = (/** @type {string} */ light, /** @type {string} */ dark) => ({
  ...STARTING_POINTS.Literary,
  colors: {
    light: { ...STARTING_POINTS.Literary.colors.light, accent: light },
    dark: { ...STARTING_POINTS.Literary.colors.dark, accent: dark },
  },
});

/** Builds the site in a look: what readers get, and the work the build did. */
async function build(/** @type {string} */ site, /** @type {string} */ look) {
  writeSettings(site, 'design', design(look));
  const output = await buildSite(site, ENV);
  const files = hashFiles(site, ['dist', '.shell']);
  const facts = /** @type {Record<string, string[]>} */ ({});
  for (const path of Object.keys(files))
    if (path.endsWith('.html') && !path.startsWith('dist/admin/'))
      facts[path] = [
        ...readFileSync(join(site, path), 'utf8').matchAll(
          /<script type="application\/ld\+json">(.*?)<\/script>/gs,
        ),
      ].map((match) => match[1] ?? '');
  /** The feed and the emails, without their colours; a chart's picture is named after its own. */
  const sent = Object.fromEntries(
    Object.keys(files)
      .filter((path) => path === 'dist/feed.xml' || path.startsWith('.shell/items/'))
      .map((path) => [
        path,
        readFileSync(join(site, path), 'utf8')
          .replace(/#[\da-f]{6}\b/gi, '#')
          .replace(/(_astro\/charts\/)[\da-f]+/g, '$1'),
      ]),
  );
  return {
    files,
    output,
    lost: lostToScripts(site),
    twice: Object.keys(files).filter(
      (path) =>
        path.endsWith('.html') && /\bauto,\s*auto\b/.test(readFileSync(join(site, path), 'utf8')),
    ),
    facts,
    sent,
    scripts: Object.keys(files).filter((path) => /^dist\/(?!admin\/).*\.m?js$/.test(path)),
    rendered: Number(/Markdown: ([\d,]+) rendered/.exec(output)?.[1]?.replaceAll(',', '')),
    pictures: [...output.matchAll(/▶ \/_astro\/.*$/gm)].filter(
      ([line]) => !line.includes('reused cache entry'),
    ).length,
  };
}
/** @typedef {Awaited<ReturnType<typeof build>>} Built */

/** The classes the blocks' scripts add that core has rules for and the trimmed stylesheet lost. */
function lostToScripts(/** @type {string} */ site) {
  const read = (/** @type {string} */ folder, /** @type {RegExp} */ names) =>
    readdirSync(join(site, 'dist', folder))
      .filter((name) => names.test(name))
      .map((name) => readFileSync(join(site, 'dist', folder, name), 'utf8'))
      .join('\n');
  const classes = (/** @type {string} */ css) =>
    new Set([...css.matchAll(/\.(shell-[\w-]+)/g)].map((match) => match[1] ?? ''));
  const all = classes(read('_shell', /^cms-preview\.css$/));
  const kept = classes(read('_astro', /\.css$/));
  const added = new Set(read('_shell/blocks', /\.js$/).match(/shell-[\w-]+/g));
  return [...added].filter((name) => all.has(name) && !kept.has(name));
}

/** What a look may not change. */
function compare(
  /** @type {string} */ name,
  /** @type {Built} */ built,
  /** @type {Built} */ plain,
) {
  expect(built.output.includes(`look ${name} · `), `${name}: the build doesn't name the look`);
  expect(
    built.lost.length === 0,
    `${name}: no CSS is left for what a script adds: ${built.lost.join(', ')}`,
  );
  expect(
    built.twice.length === 0,
    `${name}: a picture's sizes say auto twice on ${built.twice.slice(0, 5).join(', ')}`,
  );
  expect(built.scripts.join() === plain.scripts.join(), `${name}: the site has other scripts`);
  expect(Object.keys(plain.sent).length > 1, 'the example sends no email to compare');
  for (const path of new Set([...Object.keys(plain.sent), ...Object.keys(built.sent)]))
    expect(built.sent[path] === plain.sent[path], `${name}: ${path} differs in more than colour`);
  const pages = Object.keys(plain.facts).filter(
    (path) => plain.facts[path]?.join() !== built.facts[path]?.join(),
  );
  expect(
    pages.length === 0,
    `${name}: the facts for search engines (JSON-LD) differ on ${pages.slice(0, 5).join(', ')}`,
  );
}

/** A post of everything a look arranges: a tall cover, a note, neighbouring pictures, a translation. */
function addProbe(/** @type {string} */ site) {
  const posts = join(site, 'src/content/posts');
  const folder = join(posts, 'look-probe');
  mkdirSync(folder);
  for (const name of ['lake.webp', 'hill.webp'])
    copyFileSync(join(posts, 'unlisted-note', name), join(folder, name));
  writeFileSync(
    join(folder, 'index.md'),
    `---
id: 0000000000000000000000look
title: A probe of the looks
date: 2026-10-01
draft: false
cover: ./lake.webp
coverAlt: A lake
composition: split
translation:
  show: beside
  from: es
---

A line with a note.[^1]

> El mar dobla
> la carta.
>
> The sea folds
> the letter.

![A lake](./lake.webp "At dusk")

![A hill](./hill.webp)

[^1]: The note.
`,
  );
}

/** A post, the home page and the archive as the editor draws them and as the build made them. */
async function previewDiffers(/** @type {string} */ site) {
  const folder = join(site, 'src/content/posts/look-probe');
  const file = readFrontMatter(readFileSync(join(folder, 'index.md'), 'utf8'));
  const preview = JSON.parse(readFileSync(join(site, 'dist/admin/preview/data.json'), 'utf8'));
  const render = await previewMarkdown({ math: preview.math, frameOrigins: [] });
  const { article } = await renderPreview({
    kind: 'posts',
    data: file.data,
    slug: 'look-probe',
    body: await render(file.body, file.data.translation),
    asset: (/** @type {string} */ path) => path,
    measure: async (/** @type {string} */ path) => sharp(join(folder, path)).metadata(),
    preview,
    now: new Date(ENV.SHELL_BUILD_TIME),
  });
  const page = readFileSync(join(site, 'dist/look-probe/index.html'), 'utf8');
  const built = (/** @type {string} */ path) => readFileSync(join(site, 'dist', path), 'utf8');
  const mainOf = (/** @type {string} */ html) =>
    /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
  const layoutFile = join(site, 'src/settings/layout.json');
  const layout = existsSync(layoutFile) ? JSON.parse(readFileSync(layoutFile, 'utf8')) : {};
  const home = renderHomePreview(layout, preview);
  const index = built('index.html');
  return (
    differs('the post', article, /<article\b[\s\S]*<\/article>/.exec(page)?.[0] ?? '') ??
    differs('the home page', home.main, mainOf(index)) ??
    differs(
      'the header',
      headerOf(home.page),
      headerOf(index).replace(/\saria-current="page"/g, ''),
    ) ??
    differs(
      'the archive',
      archiveHtml(preview.look?.look, preview),
      mainOf(built('archive/index.html')),
    )
  );
}

const headerOf = (/** @type {string} */ html) =>
  /<header\b[^>]*class="shell-header[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';

/** Where a preview and its page part, but for their pictures' addresses and sizes. */
function differs(
  /** @type {string} */ what,
  /** @type {string} */ preview,
  /** @type {string} */ page,
) {
  const same = (/** @type {string} */ html) =>
    html
      .replace(/<img\b[^>]*>/g, (tag) =>
        tag.replace(/\s(?:src|srcset|sizes|width|height)="[^"]*"/g, ''),
      )
      .replace(/\s+/g, ' ')
      .replace(/> </g, '><')
      .trim();
  const [a, b] = [same(preview), same(page)];
  if (a !== '' && a === b) return null;
  const at = [...a].findIndex((c, i) => c !== b[i]);
  return `${what}: preview …${a.slice(Math.max(0, at - 40), at + 80)}… page …${b.slice(Math.max(0, at - 40), at + 80)}…`;
}

async function siteCheck(/** @type {string} */ name, /** @type {string} */ site) {
  try {
    await run(join(site, 'node_modules/.bin/shinuchi'), ['check', '--only', CHECKS], {
      cwd: site,
      env: ENV,
      maxBuffer: 1 << 26,
    });
  } catch (error) {
    const { stdout = '', stderr = '' } = /** @type {{ stdout?: string, stderr?: string }} */ (
      error
    );
    problems.push(`${name}: shinuchi check failed\n${stdout}${stderr}`);
  }
}

const copy = (/** @type {string} */ name) => {
  const site = copyExample(join(COPIES, name));
  addPosts(site, 14);
  addProbe(site);
  return site;
};

async function warm() {
  const site = copy('warm');
  const plain = await build(site, 'none');
  const css = readdirSync(join(site, 'dist/_astro'))
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(site, 'dist/_astro', name), 'utf8'))
    .join('\n');

  expectSame('the original design', await previewDiffers(site));

  const literary = await build(site, 'Literary');
  compare('Literary', literary, plain);
  expectSame('Literary', await previewDiffers(site));
  expect(literary.rendered === 0, `Literary: rendered ${String(literary.rendered)} posts again`);
  await siteCheck('Literary', site);

  const blue = await build(site, 'Blue');
  expect(blue.rendered === 0, `other colours: rendered ${String(blue.rendered)} posts again`);
  expect(blue.pictures === 0, `other colours: made ${String(blue.pictures)} pictures again`);

  const gone = await build(site, 'none');
  const differ = [...new Set([...Object.keys(plain.files), ...Object.keys(gone.files)])].filter(
    (path) => plain.files[path] !== gone.files[path],
  );
  expect(
    differ.length === 0,
    `after a look is gone, these files differ from a site that never had one: ${differ.join(', ')}`,
  );
  return { plain, css };
}

async function cold(/** @type {string} */ name) {
  const site = copy(name);
  const built = await build(site, name);
  expectSame(name, await previewDiffers(site));
  await siteCheck(name, site);
  await firstCover(name, site);
  return { name, built };
}

/**
 * A lead and a first card without a cover: the second card's picture is the first on the page, so it
 * alone loads at once, there and in the preview (layout/home.ts).
 */
async function firstCover(/** @type {string} */ name, /** @type {string} */ site) {
  const layout = [
    { type: 'featured', post: `sp${'13'.padStart(24, '0')}` },
    { type: 'posts', from: 'tag:series-c', count: 4 },
  ];
  writeSettings(site, 'layout', { home: layout });
  await build(site, name);
  expectSame(`${name}, with a lead without a cover`, await previewDiffers(site));
  const cards = readFileSync(join(site, 'dist/index.html'), 'utf8').split(/(?=<article\b)/);
  const eager = cards.filter((card) => card.includes('loading="eager"'));
  expect(
    eager.length === 1 && eager[0]?.includes('href="/sample-0008/"'),
    `${name}: the first cover on the home page isn't the one picture that loads at once`,
  );
}

/** The heaviest stylesheet any combination of parts makes, before unused rules are left out. */
function heaviest(/** @type {string} */ base) {
  /** @type {Record<string, string>} */
  const small = {};
  // Each part is made small once, inside the layer it will stand in.
  const read = (/** @type {string} */ name) =>
    (small[name] ??= transform({
      filename: name,
      code: readFileSync(join(core, 'src/looks/styles', `${name}.css`)),
      minify: true,
    }).code.toString());
  let most = { size: 0, name: '' };
  for (const header of PARTS.header)
    for (const headline of PARTS.headline)
      for (const posts of PARTS.posts)
        for (const archive of PARTS.archive)
          for (const text of PARTS.text)
            for (const gallery of PARTS.gallery) {
              const parts = { header, headline, posts, archive, text, gallery };
              const size = gzipSync(base + lookCss({ ...MISSING, ...parts }, read)).length;
              if (size > most.size) most = { size, name: Object.values(parts).join(', ') };
            }
  return most;
}

rmSync(COPIES, { recursive: true, force: true });
/** @type {string | undefined} */
let line;
try {
  const [{ plain, css }, ...others] = await Promise.all([
    warm(),
    ...['Editorial', 'Photographic', 'Fieldbook', 'Mix'].map(cold),
  ]);
  for (const { name, built } of others) compare(name, built, plain);
  const { size, name } = heaviest(css);
  expect(size <= MOST_CSS, `the parts ${name} make ${String(size)} B of CSS, over 15 KB`);
  line = `The heaviest of the parts' stylesheets is ${size.toLocaleString('en')} B (${name}).`;
} finally {
  if (!values.keep) rmSync(COPIES, { recursive: true, force: true });
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Every look passed, and nothing of one outlasts its choice. ${line ?? ''}`);
