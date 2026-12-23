// @ts-check
// Release helpers (Tooling and release tab, Releases and upgrades; release.yml). The four packages
// share one version and always release together.
//
// Usage:
//   node scripts/release.mjs bump <version>          set the four packages to <version>
//   node scripts/release.mjs check <version>         fail unless all four are at <version>
//   node scripts/release.mjs notes <version>         print that version's section of CHANGELOG.md
//   node scripts/release.mjs pin-template <version>  point template/ at the published <version>
//                                                    and refresh its lockfile (after the publish),
//                                                    unless it's a pre-release and the template
//                                                    already has a stable one
//   node scripts/release.mjs dist-tag <version>      print the npm tag: latest, or next for a
//                                                    pre-release such as 1.0.0-rc.1
//   node scripts/release.mjs publish <version> <packs> <notes>  publish or resume a tagged release
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
export const PACKAGES = ['providers', 'core', 'worker', 'cli']; // the order they publish in
/** The Worker has no package.json at run time, so /api/health reads its version from here. */
const WORKER_VERSION = 'packages/worker/src/version.ts';
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** @param {string} path */
const readJson = (path) =>
  /** @type {Record<string, unknown>} */ (JSON.parse(readFileSync(path, 'utf8')));
/** @param {string} path @param {unknown} value */
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** @param {string} version */
function assertVersion(version) {
  if (!SEMVER.test(version)) throw new Error(`"${version}" isn't a version such as 1.2.3`);
}

/**
 * The section of a changelog under `## <version>`, up to the next `## ` heading.
 * @param {string} changelog
 * @param {string} version
 */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) =>
    new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?(\\s|$)`).test(line),
  );
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  return body === '' ? null : body;
}

/**
 * A package.json with each @shinuchi/* dependency at <version>.
 * @param {Record<string, unknown>} pkg
 * @param {string} version
 */
export function pinShinuchi(pkg, version) {
  const out = /** @type {Record<string, unknown>} */ (JSON.parse(JSON.stringify(pkg)));
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = /** @type {Record<string, string> | undefined} */ (out[field]);
    if (deps === undefined) continue;
    for (const name of Object.keys(deps)) if (name.startsWith('@shinuchi/')) deps[name] = version;
  }
  return out;
}

/**
 * A pre-release, such as 1.0.0-rc.1, goes out under npm's next tag, so latest, which an install
 * without a version gets, stays on the newest stable release.
 * @param {string} version
 */
export const isPrerelease = (version) => version.includes('-');

/**
 * Whether template/, which the Deploy button copies, should move to <next>: always for a stable
 * release, and for a pre-release only while the template has no stable release yet (0.0.0 before
 * the first publish, or an earlier pre-release), so the field tests can deploy a release candidate
 * but writers who click Deploy after 1.0 never get one.
 * @param {string} current the template's @shinuchi/core version
 * @param {string} next
 */
export const shouldPinTemplate = (current, next) =>
  !isPrerelease(next) || current === '0.0.0' || isPrerelease(current);

/** @param {string} root */
export function packageVersions(root = ROOT) {
  return Object.fromEntries(
    PACKAGES.map((name) => [
      `@shinuchi/${name}`,
      String(readJson(join(root, 'packages', name, 'package.json')).version),
    ]),
  );
}

/** The version /api/health reports. @param {string} root */
export const workerVersion = (root = ROOT) =>
  /VERSION = '([^']*)'/.exec(readFileSync(join(root, WORKER_VERSION), 'utf8'))?.[1] ?? '';

/** @param {string} command @param {string[]} args */
function runReleaseCommand(command, args) {
  return spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

/** @param {string} output @returns {unknown} */
function commandJson(output) {
  try {
    return JSON.parse(output);
  } catch {
    return null;
  }
}

/**
 * Resume only when the registry already holds the exact artifact tested by this run.
 * @param {{ version: string, packs: string, notes: string, repo: string }} release
 * @param {(command: string, args: string[]) => {status: number | null, stdout: string}} run
 */
export function publishRelease({ version, packs, notes, repo }, run = runReleaseCommand) {
  const prerelease = isPrerelease(version);
  const distTag = prerelease ? 'next' : 'latest';
  for (const name of PACKAGES) {
    const target = `@shinuchi/${name}@${version}`;
    const path = join(packs, `shinuchi-${name}-${version}.tgz`);
    const integrity = `sha512-${createHash('sha512').update(readFileSync(path)).digest('base64')}`;
    const lookup = run('npm', ['view', target, 'dist.integrity', '--json', '--prefer-online']);
    const found = commandJson(lookup.stdout);
    if (lookup.status === 0) {
      if (found !== integrity)
        throw new Error(`Published tarball integrity differs for ${target}.`);
      console.log(`${target} is already published with matching integrity.`);
      continue;
    }
    const failure = /** @type {{ error?: { code?: string } } | null} */ (found);
    if (failure?.error?.code !== 'E404') throw new Error(`Couldn't look up ${target} on npm.`);
    if (run('npm', ['publish', path, '--access', 'public', '--tag', distTag]).status !== 0)
      throw new Error(`Couldn't publish ${target}.`);
  }

  const tag = `v${version}`;
  const lookup = run('gh', ['api', `repos/${repo}/releases/tags/${tag}`]);
  const found =
    /** @type {{ tag_name?: string, prerelease?: boolean, draft?: boolean, status?: string | number } | null} */ (
      commandJson(lookup.stdout)
    );
  if (lookup.status === 0) {
    if (found?.tag_name !== tag || found.draft !== false || found.prerelease !== prerelease)
      throw new Error(`The existing GitHub release for ${tag} does not match this release.`);
    console.log(`GitHub release ${tag} already exists.`);
    return;
  }
  if (String(found?.status) !== '404') throw new Error(`Couldn't look up GitHub release ${tag}.`);
  const flags = prerelease ? ['--prerelease'] : [];
  const create = run('gh', [
    'release',
    'create',
    tag,
    '--repo',
    repo,
    '--verify-tag',
    '--title',
    tag,
    '--notes-file',
    notes,
    ...flags,
  ]);
  if (create.status !== 0) throw new Error(`Couldn't create GitHub release ${tag}.`);
}

/** @param {string[]} argv */
export function main(argv) {
  const [command, version, packs, notes] = argv;
  if (
    version === undefined ||
    !['bump', 'check', 'notes', 'pin-template', 'dist-tag', 'publish'].includes(command ?? '')
  ) {
    throw new Error(
      'Usage: node scripts/release.mjs bump|check|notes|pin-template|dist-tag <version>, or publish <version> <packs> <notes>',
    );
  }
  assertVersion(version);
  switch (command) {
    case 'publish': {
      const repo = process.env.GITHUB_REPOSITORY;
      if (!packs || !notes || !repo)
        throw new Error('Publish needs tarballs, notes and GITHUB_REPOSITORY.');
      publishRelease({ version, packs, notes, repo });
      return;
    }
    case 'bump':
      for (const name of PACKAGES) {
        const path = join(ROOT, 'packages', name, 'package.json');
        writeJson(path, { ...readJson(path), version });
      }
      writeFileSync(
        join(ROOT, WORKER_VERSION),
        readFileSync(join(ROOT, WORKER_VERSION), 'utf8').replace(
          /VERSION = '[^']*'/,
          `VERSION = '${version}'`,
        ),
      );
      console.log(`The four packages are now at ${version}. Add its section to CHANGELOG.md.`);
      return;
    case 'check': {
      const wrong = Object.entries({
        ...packageVersions(),
        [WORKER_VERSION]: workerVersion(),
      }).filter(([, v]) => v !== version);
      if (wrong.length > 0)
        throw new Error(
          `The tag is ${version}, but ${wrong.map(([n, v]) => `${n} is ${v}`).join(', ')}`,
        );
      console.log(`All four packages are at ${version}.`);
      return;
    }
    case 'notes': {
      const section = changelogSection(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version);
      if (section === null) throw new Error(`CHANGELOG.md has no section for ${version}`);
      console.log(section);
      return;
    }
    case 'dist-tag':
      console.log(isPrerelease(version) ? 'next' : 'latest');
      return;
    case 'pin-template': {
      const path = join(ROOT, 'template/package.json');
      const pkg = readJson(path);
      const deps = /** @type {Record<string, string>} */ (pkg.dependencies ?? {});
      const current = deps['@shinuchi/core'] ?? '0.0.0';
      if (!shouldPinTemplate(current, version)) {
        console.log(`template/ stays on ${current}: ${version} is a pre-release.`);
        return;
      }
      writeJson(path, pinShinuchi(pkg, version));
      // The template is its own workspace (its own pnpm-workspace.yaml), outside the monorepo's.
      execFileSync('pnpm', ['install', '--lockfile-only', '--no-frozen-lockfile'], {
        cwd: join(ROOT, 'template'),
        stdio: 'inherit',
      });
      console.log(`template/ now depends on @shinuchi/* ${version}, with a fresh lockfile.`);
      return;
    }
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
