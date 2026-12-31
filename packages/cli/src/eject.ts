// shinuchi eject (§6.3; Interfaces tab, Command line).
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import type { Io } from './main.js';

/** The names Astro reads its config from; doctor checks the same three. */
export const ASTRO_CONFIGS = ['astro.config.ts', 'astro.config.mjs', 'astro.config.js'] as const;

/** The names Astro reads the content config from, inside src/. */
const CONTENT_CONFIGS = [
  'content.config.ts',
  'content.config.mts',
  'content.config.mjs',
  'content.config.js',
];

/** The overridable components (Interfaces tab, Overridable components). */
const OVERRIDABLE = [
  'BaseHead',
  'Header',
  'Footer',
  'PostHeader',
  'PostFooter',
  'PostCard',
  'Byline',
  'TagList',
  'SubscribeForm',
  'Figure',
  'EmbedCard',
  'Callout',
  'ArchiveList',
  'AuthorCard',
] as const;

/** The site's installed @shinuchi/core, or null with a message. */
function corePackage(cwd: string, io: Io): { dir: string; version: string } | null {
  try {
    // Core's exports don't include package.json, so resolve its entry and walk up to its folder.
    const require = createRequire(join(cwd, 'package.json'));
    let dir = dirname(require.resolve('@shinuchi/core'));
    while (!existsSync(join(dir, 'package.json'))) dir = dirname(dir);
    const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      version: string;
    };
    return { dir, version };
  } catch {
    io.err(
      `@shinuchi/core isn't installed in ${cwd}. Run pnpm install there first, or pass --cwd.`,
    );
    return null;
  }
}

export function ejectComponents(cwd: string, names: string[], force: boolean, io: Io): number {
  const unknown = names.filter((n) => !(OVERRIDABLE as readonly string[]).includes(n));
  if (unknown.length > 0) {
    io.err(
      `${unknown.join(', ')} ${unknown.length === 1 ? "isn't an" : "aren't"} overridable component${unknown.length === 1 ? '' : 's'}. Choose from: ${OVERRIDABLE.join(', ')}.`,
    );
    return 1;
  }
  const core = corePackage(cwd, io);
  if (core === null) return 1;
  const target = join(cwd, 'src/overrides');
  const existing = names.filter((n) => existsSync(join(target, `${n}.astro`)));
  if (existing.length > 0 && !force) {
    io.err(
      `src/overrides/ already has ${existing.map((n) => `${n}.astro`).join(', ')}. Add --force to replace ${existing.length === 1 ? 'it' : 'them'}.`,
    );
    return 1;
  }
  mkdirSync(target, { recursive: true });
  for (const name of names) {
    const source = readFileSync(join(core.dir, 'src/components', `${name}.astro`), 'utf8');
    const note = `// Ejected from @shinuchi/core ${core.version}. This file now replaces core's ${name} everywhere and\n// receives the props in the Interfaces tab. Imports from @shinuchi/core/internal may change in any release.\n// Licence: https://github.com/shinuchihq/shinuchi/blob/main/LICENSE\n`;
    writeFileSync(join(target, `${name}.astro`), source.replace(/^---\n/, `---\n${note}`));
    io.out(`src/overrides/${name}.astro: ejected; edit it to change ${name}.`);
  }
  return 0;
}

export function ejectAll(cwd: string, io: Io): number {
  const core = corePackage(cwd, io);
  if (core === null) return 1;
  const config = ASTRO_CONFIGS.map((f) => join(cwd, f)).find(existsSync);
  if (config === undefined) {
    io.err(`There's no astro.config.ts in ${cwd}.`);
    return 1;
  }
  const target = join(cwd, 'src/shell');
  if (existsSync(target)) {
    io.err(
      'src/shell/ already exists, so core has been ejected before. Remove the folder to eject again.',
    );
    return 1;
  }
  const text = readFileSync(config, 'utf8');
  const pattern = /from\s+(['"])@shinuchi\/core\1/;
  if (!pattern.test(text)) {
    io.err(`${config} doesn't import @shinuchi/core, so there's nothing to point at the copy.`);
    return 1;
  }
  // The whole package: compiled code, components, routes, styles and fonts, with its licence.
  for (const part of ['package.json', 'LICENSE', 'dist', 'src', 'fonts']) {
    const from = join(core.dir, part);
    if (existsSync(from)) cpSync(from, join(target, part), { recursive: true });
  }
  writeFileSync(
    join(target, 'index.ts'),
    `// Core, ejected from @shinuchi/core ${core.version}. The site looks after this copy; upgrades are manual merges.\nexport { default } from './dist/index.js';\nexport type * from './dist/index.js';\n`,
  );
  writeFileSync(config, text.replace(pattern, "from './src/shell/index.ts'"));
  // The content collections too, so the copy's schemas are the ones the build validates with.
  const content = CONTENT_CONFIGS.map((f) => join(cwd, 'src', f)).find(existsSync);
  const collections = /from\s+(['"])@shinuchi\/core\/content\1/g;
  if (content !== undefined) {
    const before = readFileSync(content, 'utf8');
    const after = before.replace(collections, "from './shell/dist/content/collections.js'");
    if (after !== before) writeFileSync(content, after);
  }
  // The copy resolves its own dependencies from the site, so the site now lists them.
  const sitePackage = join(cwd, 'package.json');
  const site = JSON.parse(readFileSync(sitePackage, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  const coreDeps =
    (
      JSON.parse(readFileSync(join(core.dir, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
      }
    ).dependencies ?? {};
  site.dependencies = { ...coreDeps, ...site.dependencies };
  writeFileSync(sitePackage, `${JSON.stringify(site, null, 2)}\n`);
  io.out(
    `Copied @shinuchi/core ${core.version} to src/shell/ and pointed ${config.slice(cwd.length + 1)}${content === undefined ? '' : ` and src/${basename(content)}`} at it.`,
  );
  io.out("Added core's dependencies to package.json; run pnpm install.");
  io.out('Core upgrades are now manual merges into src/shell/.');
  return 0;
}
