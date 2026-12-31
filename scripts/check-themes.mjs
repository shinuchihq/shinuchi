// @ts-check
// The theme picker (CP-0001), on real builds of the example, whose code installs two themes. Two
// copies of it are built side by side, one of them warm, build after build:
//   - no choice, then ink, then ink with no theme installed at all. The last must equal the first,
//     file for file, but for the editor's: installing themes changes no page, and nothing of one
//     outlasts its choice.
//   - paper, and then a site's own src/overrides/Footer.astro on top of it.
// Each theme's build must hold only that theme's components and stylesheet, load the same number of
// stylesheets and no script it didn't load before, and pass shinuchi check: accessibility in light
// and dark, contrast, page weight, links, headers and the rest.
//
// Usage: node scripts/check-themes.mjs [--keep]   (--keep leaves the copies in examples/.themes)
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '..');
const SITE = join(ROOT, 'examples/kitchen-sink');
const COPIES = join(ROOT, 'examples/.themes');
const CHECKS =
  'links,feed,headers-csp,platform-limits,draft-privacy,email,contrast,url-guard,accessibility,page-weight,responsiveness';
/** Every build says it was made at one moment, so two builds of one site can be compared. */
const ENV = { ...process.env, SHELL_BUILD_TIME: new Date().toISOString() };

const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });

/** @type {string[]} */
const problems = [];
const expect = (/** @type {unknown} */ ok, /** @type {string} */ problem) => {
  if (!ok) problems.push(problem);
};

/** A copy of the example with packages of its own by link, so its build cache is its own too. */
function copySite(/** @type {string} */ name) {
  const site = join(COPIES, name);
  cpSync(SITE, site, {
    recursive: true,
    filter: (path) =>
      !/^(node_modules|dist|\.astro|\.shell|\.wrangler)(\/|$)/.test(relative(SITE, path)),
  });
  mkdirSync(join(site, 'node_modules'));
  for (const entry of readdirSync(join(SITE, 'node_modules')))
    if (!entry.startsWith('.') || entry === '.bin')
      symlinkSync(join(SITE, 'node_modules', entry), join(site, 'node_modules', entry));
  return site;
}

const choose = (/** @type {string} */ site, /** @type {object} */ design) => {
  writeFileSync(join(site, 'src/settings/design.json'), JSON.stringify(design));
};

/** Builds the site and returns every file of dist, as path and content hash, and what it printed. */
async function build(/** @type {string} */ site) {
  const { stdout, stderr } = await run(join(site, 'node_modules/.bin/astro'), ['build'], {
    cwd: site,
    env: ENV,
    maxBuffer: 1 << 26,
  });
  const dist = join(site, 'dist');
  /** @type {Record<string, string>} */
  const files = {};
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(dist, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  const text = (/** @type {RegExp} */ name) =>
    Object.keys(files)
      .filter((path) => name.test(path) && !path.startsWith('admin/'))
      .map((path) => readFileSync(join(dist, path), 'utf8'))
      .join('\n');
  return {
    files,
    html: text(/\.html$/),
    css: text(/\.css$/),
    scripts: Object.keys(files).filter(
      (path) => /\.m?js$/.test(path) && !path.startsWith('admin/'),
    ),
    home: readFileSync(join(dist, 'index.html'), 'utf8'),
    output: `${stdout}\n${stderr}`,
  };
}

/** @typedef {Awaited<ReturnType<typeof build>>} Built */

const stylesheets = (/** @type {string} */ html) =>
  [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].length;

/** What a build holds of each theme: its words, its classes and its rules. */
function holds(
  /** @type {string} */ name,
  /** @type {Built} */ built,
  /** @type {string[]} */ themes,
) {
  for (const theme of ['paper', 'ink']) {
    const wanted = themes.includes(theme);
    const is = wanted ? 'lacks' : 'has';
    expect(
      built.html.includes(`Set in the ${theme} theme`) === wanted,
      `${name}: its pages ${is} the ${theme} footer`,
    );
    expect(
      built.css.includes(`.${theme}-footer`) === wanted,
      `${name}: its CSS ${is} ${theme}'s rules`,
    );
  }
  const ink = themes.includes('ink');
  expect(
    built.html.includes('ink-callout') === ink,
    `${name}: ${ink ? 'lacks' : 'has'} ink's callout`,
  );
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

function sameLoad(
  /** @type {string} */ name,
  /** @type {Built} */ built,
  /** @type {Built} */ plain,
) {
  expect(
    stylesheets(built.home) === stylesheets(plain.home),
    `${name}: the home page loads another number of stylesheets`,
  );
  expect(built.scripts.join() === plain.scripts.join(), `${name}: the site has other scripts`);
}

async function warm() {
  const site = copySite('warm');
  const plain = await build(site);
  holds('no choice', plain, []);

  choose(site, { theme: 'ink' });
  const ink = await build(site);
  holds('ink', ink, ['ink']);
  sameLoad('ink', ink, plain);
  expect(ink.css.includes('#0b4f9c'), 'ink: its CSS lacks the theme’s accent colour');
  expect(/theme ink · /.test(ink.output), 'ink: the build doesn’t name the theme');
  await siteCheck('ink', site);

  const config = join(site, 'astro.config.ts');
  writeFileSync(config, readFileSync(config, 'utf8').replace(', themes: [paper, ink]', ''));
  const gone = await build(site);
  expect(
    gone.output.split('no theme named "ink" is installed').length === 2,
    'ink, no longer installed: the build doesn’t say so once',
  );
  const differ = [...new Set([...Object.keys(plain.files), ...Object.keys(gone.files)])].filter(
    (path) =>
      plain.files[path] !== gone.files[path] &&
      !path.startsWith('admin/') &&
      !path.startsWith('_shell/build.json'),
  );
  expect(
    differ.length === 0,
    `after ink is gone, these files differ from a site that never chose it: ${differ.join(', ')}`,
  );
  return plain;
}

async function cold() {
  const site = copySite('cold');
  choose(site, { theme: 'paper' });
  const paper = await build(site);
  holds('paper', paper, ['paper']);
  await siteCheck('paper', site);

  mkdirSync(join(site, 'src/overrides'), { recursive: true });
  writeFileSync(
    join(site, 'src/overrides/Footer.astro'),
    '<footer class="shell-footer">The site’s own footer</footer>\n',
  );
  const own = await build(site);
  expect(own.html.includes('The site’s own footer'), 'an override: the pages lack it');
  expect(
    !own.html.includes('Set in the paper theme'),
    'an override: the pages still have paper’s footer',
  );
  return paper;
}

rmSync(COPIES, { recursive: true, force: true });
try {
  const [plain, paper] = await Promise.all([warm(), cold()]);
  sameLoad('paper', paper, plain);
} finally {
  if (!values.keep) rmSync(COPIES, { recursive: true, force: true });
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('Both themes passed, and nothing of a theme outlasts its choice.');
