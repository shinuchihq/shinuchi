// shinuchi doctor (Interfaces tab, Command line; §6.2, §16.4). Checks the Node version, that all
// @shinuchi/* versions match, the required files, the required wrangler.jsonc keys, that .gitignore
// lists .shell/ and .dev.vars, and that settings validate. It prints one line per problem, with
// its fix. The files are the shared ones in §6.2, which a release's notes may ask a site to edit.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASTRO_CONFIGS } from './eject.js';
import { parseJsonc } from './jsonc.js';
import type { Io } from './main.js';

/** Node.js 24 LTS (§5), which .node-version names. */
const NODE_MAJOR = 24;

export const PACKAGES = ['core', 'worker', 'providers', 'cli'] as const;

export interface Problem {
  /** Which check found it: node, versions, files, wrangler, gitignore or settings. */
  check: string;
  problem: string;
  fix: string;
}

const MIGRATIONS_DIR = 'node_modules/@shinuchi/worker/migrations';
const OUTBOX_ALIAS = '@shinuchi/private-outbox';
const OUTBOX_FILE = './.shell/private-outbox.js';
const CRON = '* * * * *';
/** The schedule before CP-0018: still works, with scheduled posts up to 15 minutes late. */
const OLD_CRON = '*/15 * * * *';
const WORKER_PATHS = ['/api/*', '/oauth/*'];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

function readPackageJson(root: string): Json | string {
  if (!existsSync(join(root, 'package.json')))
    return `There's no package.json in ${root}. Run doctor in the site's folder, or pass --cwd <folder>.`;
  try {
    const pkg: unknown = JSON.parse(read(root, 'package.json'));
    return isObject(pkg) ? pkg : 'package.json holds no object. Restore it from the template.';
  } catch {
    return "package.json isn't valid JSON. Undo the last change to it.";
  }
}

export function checkNode(root: string, running = process.versions.node): Problem[] {
  const problems: Problem[] = [];
  const runningMajor = Number(running.split('.')[0]);
  if (!existsSync(join(root, '.node-version'))) {
    problems.push({
      check: 'node',
      problem: '.node-version is missing',
      fix: `Add it with the one line ${String(NODE_MAJOR)}, so Workers Builds and CI build with Node ${String(NODE_MAJOR)}`,
    });
  } else {
    const wanted = read(root, '.node-version').trim().replace(/^v/, '');
    const wantedMajor = Number(wanted.split('.')[0]);
    if (wantedMajor !== NODE_MAJOR) {
      problems.push({
        check: 'node',
        problem: `.node-version asks for Node ${wanted}, but Shinuchi needs Node ${String(NODE_MAJOR)}`,
        fix: `Change the file to the one line ${String(NODE_MAJOR)}`,
      });
    }
  }
  if (runningMajor !== NODE_MAJOR) {
    problems.push({
      check: 'node',
      problem: `Node ${running} is running here, but Shinuchi needs Node ${String(NODE_MAJOR)}`,
      fix: `Switch to Node ${String(NODE_MAJOR)}, for example with nvm install ${String(NODE_MAJOR)}, before building`,
    });
  }
  return problems;
}

/** Every @shinuchi/* package at one version, in package.json and in node_modules. */
function checkVersions(root: string, pkg: Json): Problem[] {
  const problems: Problem[] = [];
  const declared = new Map<string, string>();
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = pkg[field];
    if (!isObject(deps)) continue;
    for (const [name, spec] of Object.entries(deps)) {
      if (name.startsWith('@shinuchi/') && typeof spec === 'string') declared.set(name, spec);
    }
  }
  for (const name of PACKAGES) {
    if (!declared.has(`@shinuchi/${name}`)) {
      problems.push({
        check: 'versions',
        problem: `package.json doesn't list @shinuchi/${name}`,
        fix: `Add it at the same version as the other @shinuchi packages${name === 'cli' ? ', under devDependencies' : ''}, then run pnpm install`,
      });
    }
  }
  const exact = [...declared].filter(([, spec]) => /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(spec));
  const exactVersions = new Set(exact.map(([, spec]) => spec));
  if (exactVersions.size > 1) {
    problems.push({
      check: 'versions',
      problem: `The @shinuchi packages in package.json are at different versions: ${exact.map(([n, v]) => `${n} ${v}`).join(', ')}`,
      fix: 'Set them all to the newest of those versions, then run pnpm install',
    });
  }
  const installed = new Map<string, string>();
  for (const name of declared.keys()) {
    const file = join(root, 'node_modules', name, 'package.json');
    if (!existsSync(file)) continue;
    try {
      const version = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
      if (typeof version === 'string') installed.set(name, version);
    } catch {
      // A broken install shows up as a missing package below.
    }
  }
  const missing = [...declared.keys()].filter((name) => !installed.has(name));
  if (missing.length > 0) {
    problems.push({
      check: 'versions',
      problem: `${missing.join(', ')} ${missing.length === 1 ? "isn't" : "aren't"} installed`,
      fix: 'Run pnpm install',
    });
  }
  const installedVersions = new Set(installed.values());
  if (installedVersions.size > 1) {
    problems.push({
      check: 'versions',
      problem: `The installed @shinuchi packages are at different versions: ${[...installed].map(([n, v]) => `${n} ${v}`).join(', ')}`,
      fix: 'Set them all to one version in package.json, then run pnpm install',
    });
  } else {
    for (const [name, spec] of exact) {
      const version = installed.get(name);
      if (version !== undefined && version !== spec) {
        problems.push({
          check: 'versions',
          problem: `package.json asks for ${name} ${spec}, but ${version} is installed`,
          fix: 'Run pnpm install',
        });
      }
    }
  }
  return problems;
}

/** The shared files of §6.2 that a site can't build, deploy or upgrade without. */
function checkFiles(root: string, pkg: Json, main: string | undefined): Problem[] {
  const problems: Problem[] = [];
  const need = (path: string, fix: string, holds?: RegExp, wrong?: string) => {
    if (!existsSync(join(root, path))) {
      problems.push({ check: 'files', problem: `${path} is missing`, fix });
    } else if (holds !== undefined && !holds.test(read(root, path))) {
      problems.push({ check: 'files', problem: wrong ?? `${path} looks wrong`, fix });
    }
  };
  // Astro reads any of these; the template's is .ts (eject.ts takes the same three).
  const config = ASTRO_CONFIGS.find((name) => existsSync(join(root, name))) ?? 'astro.config.ts';
  need(
    config,
    "Add it with integrations: [shell()], shell being @shinuchi/core's default export, as in the template",
    /\bshell\s*\(/,
    `${config} doesn't call shell()`,
  );
  need(
    'src/content.config.ts',
    "Add it with the one line export { collections } from '@shinuchi/core/content';",
    /\bcollections\b/,
    "src/content.config.ts doesn't export Shinuchi's collections",
  );
  need(
    'pnpm-workspace.yaml',
    "Copy the template's, which makes new releases wait 7 days before install (§5)",
    /^minimumReleaseAge:/m,
    "pnpm-workspace.yaml doesn't set minimumReleaseAge, so new releases install at once",
  );
  if (main !== undefined)
    need(
      main,
      "Add it with export default createWorker(); from @shinuchi/worker, or point wrangler.jsonc's main at the Worker",
    );
  const scripts = isObject(pkg.scripts) ? pkg.scripts : {};
  const deploy = typeof scripts.deploy === 'string' ? scripts.deploy : '';
  if (
    !/\bwrangler d1 migrations apply DB --remote\b/.test(deploy) ||
    !/\bwrangler deploy\b/.test(deploy)
  ) {
    problems.push({
      check: 'files',
      problem: "package.json's deploy script doesn't apply the D1 migrations and then deploy",
      fix: 'Set it to wrangler d1 migrations apply DB --remote && wrangler deploy && node scripts/ping.ts (§13.2)',
    });
  }
  // Sites made before 1.2.1 have it as ping.mjs.
  const ping = /\bscripts\/ping\.(?:mjs|ts)\b/.exec(deploy)?.[0];
  if (ping !== undefined)
    need(ping, "Copy the template's, which wakes the dispatcher after each deploy");
  if (typeof scripts.build !== 'string') {
    problems.push({
      check: 'files',
      problem: 'package.json has no build script',
      fix: 'Add "build": "astro build"',
    });
  }
  if (typeof pkg.packageManager !== 'string' || !pkg.packageManager.startsWith('pnpm@')) {
    problems.push({
      check: 'files',
      problem: "package.json's packageManager doesn't name pnpm",
      fix: "Set it to pnpm@ and the template's exact version, so Workers Builds installs with pnpm",
    });
  }
  // A site that is its own repository runs CI from its workflows; one inside another repository,
  // such as the monorepo's example, is checked by that repository's CI.
  if (existsSync(join(root, '.git')))
    need(
      '.github/workflows/ci.yml',
      "Press Add the checks in the editor's Get started; the Deploy button leaves this file out",
    );
  return problems;
}

/** The wrangler.jsonc keys of §13.2 that the build, the Worker and the dispatcher rely on. */
function checkWrangler(root: string): { problems: Problem[]; main?: string } {
  const problem = (text: string, fix: string): Problem => ({
    check: 'wrangler',
    problem: text,
    fix,
  });
  if (!existsSync(join(root, 'wrangler.jsonc')))
    return {
      problems: [problem('wrangler.jsonc is missing', "Copy the template's, then set its name")],
    };
  let config: unknown;
  try {
    config = parseJsonc(read(root, 'wrangler.jsonc'));
  } catch (error) {
    return {
      problems: [
        problem(
          `wrangler.jsonc can't be read: ${error instanceof Error ? error.message : String(error)}`,
          'Undo the last change to it',
        ),
      ],
    };
  }
  if (!isObject(config))
    return { problems: [problem('wrangler.jsonc holds no object', "Copy the template's")] };
  const problems: Problem[] = [];
  const assets = isObject(config.assets) ? config.assets : {};
  if (assets.directory !== './dist' && assets.directory !== 'dist') {
    problems.push(
      problem(
        `wrangler.jsonc → assets.directory is ${JSON.stringify(assets.directory)}, not "./dist"`,
        'Set it to "./dist", where astro build writes the site',
      ),
    );
  }
  const first: unknown[] = Array.isArray(assets.run_worker_first) ? assets.run_worker_first : [];
  for (const path of WORKER_PATHS) {
    if (!first.includes(path)) {
      problems.push(
        problem(
          `wrangler.jsonc → assets.run_worker_first lacks "${path}"`,
          `Add it, or ${path === '/api/*' ? 'subscribing and the subscriber tools' : 'signing in to /admin'} can't reach the Worker`,
        ),
      );
    }
  }
  for (const path of first) {
    if (typeof path !== 'string' || !WORKER_PATHS.includes(path)) {
      problems.push(
        problem(
          `wrangler.jsonc → assets.run_worker_first also sends ${JSON.stringify(path)} to the Worker, so those page views would count against its 100,000 requests a day (§13.3)`,
          'Remove it; only "/api/*" and "/oauth/*" belong there',
        ),
      );
    }
  }
  const alias = isObject(config.alias) ? config.alias : {};
  if (alias[OUTBOX_ALIAS] !== OUTBOX_FILE) {
    problems.push(
      problem(
        `wrangler.jsonc → alias["${OUTBOX_ALIAS}"] isn't "${OUTBOX_FILE}"`,
        'Set it, so the Worker bundles the test emails the build writes (§8.3)',
      ),
    );
  }
  const databases: unknown[] = Array.isArray(config.d1_databases) ? config.d1_databases : [];
  const db = databases.find((d): d is Json => isObject(d) && d.binding === 'DB');
  if (db === undefined) {
    problems.push(
      problem(
        'wrangler.jsonc → d1_databases has no database with the binding "DB"',
        "Copy the template's d1_databases entry, which holds the subscribers",
      ),
    );
  } else if (db.migrations_dir !== MIGRATIONS_DIR) {
    problems.push(
      problem(
        `wrangler.jsonc → d1_databases DB's migrations_dir isn't "${MIGRATIONS_DIR}"`,
        'Set it, so each deploy applies the database changes that come with an upgrade',
      ),
    );
  }
  const triggers = isObject(config.triggers) ? config.triggers : {};
  const crons: unknown[] = Array.isArray(triggers.crons) ? triggers.crons : [];
  if (!crons.includes(CRON) && !crons.includes(OLD_CRON)) {
    problems.push(
      problem(
        `wrangler.jsonc → triggers.crons lacks "${CRON}"`,
        'Add it, or scheduled posts never go live and emails never send',
      ),
    );
  }
  return typeof config.main === 'string' ? { problems, main: config.main } : { problems };
}

/** .shell/ holds test emails of unpublished posts, and .dev.vars holds secrets (§6.2, §15.1). */
function checkGitignore(root: string): Problem[] {
  const wanted = [
    {
      name: '.shell/',
      accepts: ['.shell', '.shell/'],
      why: 'it holds test emails of unpublished posts',
    },
    { name: '.dev.vars', accepts: ['.dev.vars', '.dev.vars*'], why: 'it holds secrets' },
  ];
  const lines = existsSync(join(root, '.gitignore'))
    ? read(root, '.gitignore')
        .split('\n')
        .map((line) => line.trim().replace(/^\//, ''))
        .filter((line) => line !== '' && !line.startsWith('#'))
    : [];
  return wanted
    .filter((w) => !lines.some((line) => w.accepts.includes(line)))
    .map((w) => ({
      check: 'gitignore',
      problem: `.gitignore doesn't list ${w.name}`,
      fix: `Add a line ${w.name}, because ${w.why} and must never be committed`,
    }));
}

/** The settings, through the code the build runs. */
async function checkSettings(root: string): Promise<Problem[]> {
  const { loadSettings } = await import('@shinuchi/core/cli');
  const { problems } = loadSettings({ root, command: 'build' });
  return problems.errors.map((message) => ({
    check: 'settings',
    problem: message.replace(/\.$/, ''),
    fix: 'Correct it under Settings at /admin, or undo the last change to the file on GitHub',
  }));
}

export async function doctor(root: string): Promise<Problem[] | string> {
  const pkg = readPackageJson(root);
  if (typeof pkg === 'string') return pkg;
  const wrangler = checkWrangler(root);
  return [
    ...checkNode(root),
    ...checkVersions(root, pkg),
    ...checkFiles(root, pkg, wrangler.main),
    ...wrangler.problems,
    ...checkGitignore(root),
    ...(await checkSettings(root)),
  ];
}

export async function runDoctor(root: string, options: { json: boolean }, io: Io): Promise<number> {
  const result = await doctor(root);
  if (typeof result === 'string') {
    io.err(result);
    return 1;
  }
  if (options.json) io.out(JSON.stringify(result, null, 2));
  else if (result.length === 0) io.out('shinuchi doctor: everything it checks is in order.');
  else {
    for (const { problem, fix } of result) io.out(`- ${problem}. ${fix}.`);
    io.out(
      `shinuchi doctor found ${String(result.length)} problem${result.length === 1 ? '' : 's'}.`,
    );
  }
  return result.length === 0 ? 0 : 1;
}
