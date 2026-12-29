// @ts-check
// Moving a site keeps every address (CP-0026; gate G4, §2). A writer who changes accounts takes the
// repository and nothing else: no build cache, no .shell/ and no installed packages. This copies the
// example's repository files to a new folder, builds them under another repository's name, and fails
// if any address or file the first build served is missing. The subscriber half of a move is
// packages/worker/test/move.test.ts.
//
// Run it after the example is built, as pnpm check does.
//
// Usage: node scripts/check-move.mjs
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SITE = join(ROOT, 'examples/kitchen-sink');

// Built by tsc -b, which pnpm check runs first.
const { readBuild } = await import(join(ROOT, 'packages/cli/dist/check/files.js'));
const { checkUrls } = await import(join(ROOT, 'packages/cli/dist/check/url-guard.js'));

/** @param {string} root */
function load(root) {
  const build = readBuild(root);
  if (typeof build === 'string') throw new Error(`${root}: ${build}`);
  return build;
}

/**
 * The hashes in the editor's script names can change with the folder a site is built in, and only the
 * editor's own index files name them, so its files compare without the hash. Every other name counts
 * in full: a sent email or another site may point at it.
 * @param {string} file
 */
const stableName = (file) =>
  file.startsWith('/admin/') ? file.replace(/-[\w-]{8}(?=\.\w+$)/, '') : file;

const old = load(SITE);
const manifest = JSON.parse(old.read('/_shell/manifest.json'));

// The repository's files, with any not committed yet, and nothing git ignores.
const files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
  cwd: SITE,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file !== '' && existsSync(join(SITE, file)));

const copy = realpathSync(mkdtempSync(join(tmpdir(), 'shinuchi-move-')));
try {
  for (const file of files) {
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    cpSync(join(SITE, file), join(copy, file));
  }
  // The same installed packages, which the lockfile would bring back, without the build caches that
  // Astro and Vite keep beside them.
  mkdirSync(join(copy, 'node_modules'));
  for (const name of readdirSync(join(SITE, 'node_modules')))
    if (name === '.bin' || !name.startsWith('.'))
      symlinkSync(join(SITE, 'node_modules', name), join(copy, 'node_modules', name));
  execFileSync(join(SITE, 'node_modules/.bin/astro'), ['build'], {
    cwd: copy,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, SHELL_REPO: 'new-owner/moved-site' },
  });
  const moved = load(copy);
  const { problems, skipped } = await checkUrls(moved, () => Promise.resolve(manifest));
  if (skipped !== undefined) problems.push(`The addresses weren't compared: ${skipped}`);
  if (manifest.posts.length === 0) problems.push('The example has no posts to compare.');
  // Beyond the manifest: tag and author pages, feeds, and the pictures that sent emails point at.
  const served = new Set([...moved.files].map(stableName));
  for (const file of old.files)
    if (!served.has(stableName(file))) problems.push(`${file} is missing from the moved site`);
  if (problems.length > 0) {
    console.error(`✗ move: ${String(problems.length)} problem(s)\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✓ move: a fresh copy of the repository serves all ${String(old.files.size)} files of the first build`,
    );
  }
} finally {
  rmSync(copy, { recursive: true, force: true });
}
