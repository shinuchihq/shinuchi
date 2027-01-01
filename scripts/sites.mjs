// @ts-check
// Copies of the example site, for the scripts that build it several ways and compare the results.
// Each copy has packages of its own by link, so its build cache is its own too.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const ROOT = resolve(import.meta.dirname, '..');
export const EXAMPLE = join(ROOT, 'examples/kitchen-sink');

export function copyExample(/** @type {string} */ to) {
  cpSync(EXAMPLE, to, {
    recursive: true,
    filter: (path) =>
      !/^(node_modules|dist|\.astro|\.shell|\.wrangler)(\/|$)/.test(relative(EXAMPLE, path)),
  });
  mkdirSync(join(to, 'node_modules'));
  for (const entry of readdirSync(join(EXAMPLE, 'node_modules')))
    if (!entry.startsWith('.') || entry === '.bin')
      symlinkSync(join(EXAMPLE, 'node_modules', entry), join(to, 'node_modules', entry));
  return to;
}

const CONFIG = 'shell({ modules: [almanac] })';

/** Installs the tests' two themes in a copy of the example, neither of them chosen. */
export function installThemes(/** @type {string} */ site) {
  cpSync(join(ROOT, 'tests/fixtures/themes'), join(site, 'src/themes'), { recursive: true });
  const config = join(site, 'astro.config.ts');
  const text = readFileSync(config, 'utf8');
  if (!text.includes(CONFIG)) throw new Error(`${config} no longer holds ${CONFIG}`);
  writeFileSync(
    config,
    `import { ink, paper } from './src/themes';\n${text.replace(CONFIG, 'shell({ modules: [almanac], themes: [paper, ink] })')}`,
  );
}

export const readSettings = (/** @type {string} */ site, /** @type {string} */ name) =>
  /** @type {Record<string, unknown>} */ (
    JSON.parse(readFileSync(join(site, 'src/settings', `${name}.json`), 'utf8'))
  );
export function writeSettings(
  /** @type {string} */ site,
  /** @type {string} */ name,
  /** @type {object} */ value,
) {
  writeFileSync(join(site, 'src/settings', `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
}

/** Posts to fill a home page: covers on every second one, some long titles and three series. */
export function addPosts(
  /** @type {string} */ site,
  /** @type {number} */ count,
  /** @type {(n: number) => string[]} */ extra = () => [],
) {
  const cover = join(EXAMPLE, 'src/content/posts/reference-post/lake.webp');
  for (let n = 0; n < count; n++) {
    const dir = join(site, 'src/content/posts', `sample-${String(n).padStart(4, '0')}`);
    mkdirSync(dir, { recursive: true });
    if (n % 2 === 0) copyFileSync(cover, join(dir, 'cover.webp'));
    const date = new Date(Date.UTC(2026, 8, 1, 9) + n * 3_600_000).toISOString().slice(0, 16);
    writeFileSync(
      join(dir, 'index.md'),
      [
        '---',
        `id: sp${String(n).padStart(24, '0')}`,
        `title: "Sample ${String(n)}${n % 5 === 0 ? ': a longer title that has to wrap across two lines on a phone' : ''}"`,
        ...(n % 3 === 0 ? ['subtitle: A subtitle, as a featured post shows it'] : []),
        `date: ${date}Z`,
        'tags:',
        `  - series-${'abc'.charAt(n % 3)}`,
        ...(n % 2 === 0
          ? ['cover: ./cover.webp', 'coverAlt: A lake at dusk below a ridge of hills']
          : []),
        ...extra(n),
        '---',
        '',
        'A paragraph of text, so the post has a description and a reading time.',
        '',
      ].join('\n'),
    );
  }
}

/** Builds the site; what it printed. */
export async function buildSite(
  /** @type {string} */ site,
  /** @type {NodeJS.ProcessEnv} */ env = process.env,
) {
  const { stdout, stderr } = await run(join(site, 'node_modules/.bin/astro'), ['build'], {
    cwd: site,
    env,
    maxBuffer: 1 << 26,
  });
  return `${stdout}\n${stderr}`;
}

/** Every file under the folders, as path and content hash. */
export function hashFiles(/** @type {string} */ site, /** @type {string[]} */ folders) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const folder of folders)
    for (const entry of readdirSync(join(site, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      files[relative(site, path)] = createHash('sha256')
        .update(readFileSync(path))
        .digest('hex')
        .slice(0, 16);
    }
  return files;
}

/** Runs the jobs, a few at a time, and gives their results in order. */
export async function inTurn(
  /** @type {(() => Promise<void>)[]} */ jobs,
  /** @type {number} */ width = 4,
) {
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (let job = queue.shift(); job !== undefined; job = queue.shift()) await job();
    }),
  );
}

export function writeFileIn(
  /** @type {string} */ site,
  /** @type {string} */ path,
  /** @type {string} */ text,
) {
  mkdirSync(dirname(join(site, path)), { recursive: true });
  writeFileSync(join(site, path), text);
}
