// @ts-check
// The template check (§6.1; Tooling and release tab, release.yml step 2). The Deploy button copies
// template/ on its own, so it must work from published packages alone. This packs the four
// packages, copies the template to a temporary folder, points its @shinuchi/* dependencies at the
// tarballs, installs, and runs the site's own pnpm check, then shinuchi doctor.
//
// Usage: node scripts/template-check.mjs [--keep] [--only <checks>] [--packs <dir>]
//   --keep            leave the temporary folder for a look afterwards
//   --only <checks>   pass to shinuchi check, such as links,feed (default: every check)
//   --packs <dir>     write the tarballs there and keep them, so release.yml publishes the very
//                     files this check tested
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = resolve(import.meta.dirname, '..');
export const PACKAGES = ['core', 'worker', 'providers', 'cli'];

/** Files of the template that a copy leaves behind: what a fresh clone wouldn't have. */
const LEFT_OUT = new Set(['node_modules', 'dist', '.astro', '.wrangler', '.shell', '.dev.vars']);

/**
 * The copy's package.json with each @shinuchi/* dependency on its tarball, and the copy's pnpm
 * settings with the same tarballs as overrides, since @shinuchi/worker depends on
 * @shinuchi/providers by version.
 * @param {string} packageJson
 * @param {string} workspaceYaml
 * @param {Record<string, string>} tarballs package name → absolute path of its .tgz
 */
export function pointAtTarballs(packageJson, workspaceYaml, tarballs) {
  /** @type {{ dependencies?: Record<string, string>, devDependencies?: Record<string, string> }} */
  const pkg = JSON.parse(packageJson);
  for (const field of /** @type {const} */ (['dependencies', 'devDependencies'])) {
    const deps = pkg[field];
    if (deps === undefined) continue;
    for (const name of Object.keys(deps)) {
      const tarball = tarballs[name];
      if (tarball !== undefined) deps[name] = `file:${tarball}`;
    }
  }
  const missing = Object.keys(tarballs).filter(
    (name) => pkg.dependencies?.[name] === undefined && pkg.devDependencies?.[name] === undefined,
  );
  if (missing.length > 0) throw new Error(`template/package.json lacks ${missing.join(', ')}`);
  const overrides = Object.entries(tarballs)
    .map(([name, tarball]) => `  '${name}': 'file:${tarball}'`)
    .join('\n');
  if (!/^overrides:\n/m.test(workspaceYaml))
    throw new Error('template/pnpm-workspace.yaml has no overrides: section');
  const yaml = workspaceYaml
    .replace(/^overrides:\n/m, `overrides:\n${overrides}\n`)
    // A transitive @shinuchi/* package now comes from a tarball, which this setting refuses deep
    // in the tree; the published packages need no such exception.
    .replace(/^blockExoticSubdeps: true\b.*$/m, 'blockExoticSubdeps: false');
  return { packageJson: `${JSON.stringify(pkg, null, 2)}\n`, workspaceYaml: yaml };
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 */
function run(cmd, args, cwd) {
  console.log(`\n$ ${[cmd, ...args].join(' ')}   (in ${cwd})`);
  // The Node running this script runs everything, even where a version manager would pick
  // another for a folder outside the repository.
  const PATH = `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`;
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, PATH, CI: 'true' } });
}

function main() {
  const { values } = parseArgs({
    options: { keep: { type: 'boolean' }, only: { type: 'string' }, packs: { type: 'string' } },
  });
  const work = mkdtempSync(join(tmpdir(), 'shinuchi-template-'));
  const packs = values.packs === undefined ? join(work, 'packs') : resolve(values.packs);
  const site = join(work, 'site');
  let passed = false;
  try {
    run('pnpm', ['run', 'build'], ROOT);
    mkdirSync(packs, { recursive: true });
    /** @type {Record<string, string>} */
    const tarballs = {};
    for (const name of PACKAGES) {
      const dir = join(ROOT, 'packages', name);
      run('pnpm', ['pack', '--pack-destination', packs], dir);
      const { version } = /** @type {{ version: string }} */ (
        JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      );
      const made = `shinuchi-${name}-${version}.tgz`;
      if (!readdirSync(packs).includes(made)) throw new Error(`pnpm pack didn't write ${made}`);
      tarballs[`@shinuchi/${name}`] = join(packs, made);
    }
    cpSync(join(ROOT, 'template'), site, {
      recursive: true,
      filter: (source) => !LEFT_OUT.has(basename(source)),
    });
    const pointed = pointAtTarballs(
      readFileSync(join(site, 'package.json'), 'utf8'),
      readFileSync(join(site, 'pnpm-workspace.yaml'), 'utf8'),
      tarballs,
    );
    writeFileSync(join(site, 'package.json'), pointed.packageJson);
    writeFileSync(join(site, 'pnpm-workspace.yaml'), pointed.workspaceYaml);
    // The template has no lockfile until its first release (Tooling and release tab, release.yml).
    run('pnpm', ['install', '--no-frozen-lockfile'], site);
    run('pnpm', ['exec', 'shinuchi', 'doctor'], site);
    if (values.only === undefined) run('pnpm', ['run', 'check'], site);
    else {
      run('pnpm', ['exec', 'astro', 'check'], site);
      run('pnpm', ['exec', 'astro', 'build'], site);
      run('pnpm', ['exec', 'shinuchi', 'check', '--only', values.only], site);
    }
    passed = true;
  } finally {
    if (values.keep === true || !passed) console.log(`\nThe copy is in ${site}`);
    else rmSync(work, { recursive: true, force: true });
  }
  console.log('\nThe template passes its checks with the packed packages.');
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main();
  } catch (error) {
    console.error(
      `\nThe template check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
