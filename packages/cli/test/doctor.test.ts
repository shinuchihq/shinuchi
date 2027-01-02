// shinuchi doctor and shinuchi migrate (Interfaces tab, Command line; §6.2, §16.4).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNode, doctor, type Problem } from '../src/doctor.js';
import { parseJsonc } from '../src/jsonc.js';
import { main } from '../src/main.js';

const template = join(import.meta.dirname, '../../../template');
/** The version template/ depends on: 0.0.0 before the first release, then the latest pin. */
const pinned = (
  JSON.parse(readFileSync(join(template, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  }
).dependencies['@shinuchi/core'];

/** A copy of the template with each @shinuchi package "installed" at a version. */
function site(versions: Partial<Record<string, string>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shinuchi-doctor-'));
  cpSync(template, dir, {
    recursive: true,
    filter: (source) => !['node_modules', 'dist', '.astro', '.shell'].includes(basename(source)),
  });
  for (const name of ['core', 'worker', 'providers', 'cli']) {
    const version = name in versions ? versions[name] : pinned;
    if (version === undefined) continue;
    mkdirSync(join(dir, 'node_modules/@shinuchi', name), { recursive: true });
    writeFileSync(
      join(dir, 'node_modules/@shinuchi', name, 'package.json'),
      JSON.stringify({ name: `@shinuchi/${name}`, version }),
    );
  }
  return dir;
}

const edit = (dir: string, path: string, change: (text: string) => string) => {
  writeFileSync(join(dir, path), change(readFileSync(join(dir, path), 'utf8')));
};

async function problems(dir: string): Promise<Problem[]> {
  const result = await doctor(dir);
  if (typeof result === 'string') throw new Error(result);
  // The Node check depends on the Node running the tests; it has its own test below.
  return result.filter((p) => p.check !== 'node');
}

async function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('shinuchi doctor', () => {
  it('finds nothing wrong with the template', async () => {
    expect(await problems(site())).toEqual([]);
  });

  it('says so in one line, and exits with 0', async () => {
    const dir = site();
    const result = await run(['doctor', '--cwd', dir]);
    const nodeOk = Number(process.versions.node.split('.')[0]) === 24;
    if (nodeOk) {
      expect(result.code).toBe(0);
      expect(result.out).toBe('shinuchi doctor: everything it checks is in order.');
    }
  });

  it('finds @shinuchi packages at different versions, declared and installed', async () => {
    const dir = site({ worker: '1.0.1', core: '1.0.0', providers: '1.0.0', cli: '1.0.0' });
    edit(dir, 'package.json', (t) =>
      t
        .replace(/"@shinuchi\/(core|providers|cli)": "[^"]+"/g, '"@shinuchi/$1": "1.0.0"')
        .replace(/"@shinuchi\/worker": "[^"]+"/, '"@shinuchi/worker": "1.0.1"'),
    );
    const found = (await problems(dir)).map((p) => p.problem);
    expect(found).toContain(
      'The @shinuchi packages in package.json are at different versions: @shinuchi/core 1.0.0, @shinuchi/worker 1.0.1, @shinuchi/providers 1.0.0, @shinuchi/cli 1.0.0',
    );
    expect(
      found.some((p) => p.startsWith('The installed @shinuchi packages are at different')),
    ).toBe(true);
  });

  it('finds a package that is listed but not installed, or installed at another version', async () => {
    const missing = site({ providers: undefined });
    expect((await problems(missing)).map((p) => p.problem)).toEqual([
      "@shinuchi/providers isn't installed",
    ]);
    const stale = site({ core: '0.9.0', worker: '0.9.0', providers: '0.9.0', cli: '0.9.0' });
    expect((await problems(stale)).map((p) => p.problem)).toContain(
      `package.json asks for @shinuchi/core ${String(pinned)}, but 0.9.0 is installed`,
    );
  });

  it('finds the wrangler.jsonc keys the build, the Worker and the dispatcher need', async () => {
    const dir = site();
    edit(dir, 'wrangler.jsonc', (t) =>
      t
        .replace(
          '"run_worker_first": ["/api/*", "/oauth/*"]',
          '"run_worker_first": ["/api/*", "/*"]',
        )
        .replace('"./.shell/private-outbox.js"', '"./shell/outbox.js"')
        .replace('"crons": ["* * * * *"]', '"crons": []')
        .replace(
          '"migrations_dir": "node_modules/@shinuchi/worker/migrations"',
          '"migrations_dir": "migrations"',
        ),
    );
    expect((await problems(dir)).map((p) => `${p.problem}. ${p.fix}.`)).toEqual([
      `wrangler.jsonc → assets.run_worker_first lacks "/oauth/*". Add it, or signing in to /admin can't reach the Worker.`,
      'wrangler.jsonc → assets.run_worker_first also sends "/*" to the Worker, so those page views would count against its 100,000 requests a day (§13.3). Remove it; only "/api/*" and "/oauth/*" belong there.',
      'wrangler.jsonc → alias["@shinuchi/private-outbox"] isn\'t "./.shell/private-outbox.js". Set it, so the Worker bundles the test emails the build writes (§8.3).',
      'wrangler.jsonc → d1_databases DB\'s migrations_dir isn\'t "node_modules/@shinuchi/worker/migrations". Set it, so each deploy applies the database changes that come with an upgrade.',
      'wrangler.jsonc → triggers.crons lacks "* * * * *". Add it, or scheduled posts never go live and emails never send.',
    ]);
  });

  it('finds missing files and scripts', async () => {
    const dir = site();
    rmSync(join(dir, 'src/content.config.ts'));
    rmSync(join(dir, 'worker/index.ts'));
    edit(dir, 'package.json', (t) =>
      t
        .replace(/"deploy": "[^"]*"/, '"deploy": "wrangler deploy"')
        .replace(/"packageManager": "[^"]*",/, ''),
    );
    expect((await problems(dir)).map((p) => p.problem)).toEqual([
      'src/content.config.ts is missing',
      'worker/index.ts is missing',
      "package.json's deploy script doesn't apply the D1 migrations and then deploy",
      "package.json's packageManager doesn't name pnpm",
    ]);
  });

  it.each(['ping.ts', 'ping.mjs'])(
    'misses scripts/%s when the deploy script runs it',
    async (name) => {
      const dir = site();
      for (const file of ['ping.ts', 'ping.mjs'])
        rmSync(join(dir, 'scripts', file), { force: true });
      edit(dir, 'package.json', (t) => t.replace(/scripts\/ping\.\w+/, `scripts/${name}`));
      expect((await problems(dir)).map((p) => p.problem)).toEqual([`scripts/${name} is missing`]);
    },
  );

  it('takes an astro.config.mjs or .js as the config, and still says when none calls shell()', async () => {
    const dir = site();
    const config = readFileSync(join(dir, 'astro.config.ts'), 'utf8');
    rmSync(join(dir, 'astro.config.ts'));
    writeFileSync(join(dir, 'astro.config.mjs'), config);
    expect(await problems(dir)).toEqual([]);
    writeFileSync(join(dir, 'astro.config.mjs'), 'export default {};\n');
    expect((await problems(dir)).map((p) => p.problem)).toEqual([
      "astro.config.mjs doesn't call shell()",
    ]);
  });

  it('asks for CI only in a site that is its own repository', async () => {
    const dir = site();
    rmSync(join(dir, '.github'), { recursive: true });
    expect(await problems(dir)).toEqual([]);
    mkdirSync(join(dir, '.git'));
    expect((await problems(dir)).map((p) => p.problem)).toEqual([
      '.github/workflows/ci.yml is missing',
    ]);
  });

  it('finds a .gitignore that would commit test emails or secrets', async () => {
    const dir = site();
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n# .shell/\n.dev.vars.*\n');
    expect((await problems(dir)).map((p) => p.problem)).toEqual([
      ".gitignore doesn't list .shell/",
      ".gitignore doesn't list .dev.vars",
    ]);
    writeFileSync(join(dir, '.gitignore'), '/.shell\n.dev.vars*\n');
    expect(await problems(dir)).toEqual([]);
  });

  it('validates settings with the code the build runs', async () => {
    const dir = site();
    writeFileSync(
      join(dir, 'src/settings/design.json'),
      JSON.stringify({ colors: { light: { accent: 'red' } } }),
    );
    const found = await problems(dir);
    expect(found).toHaveLength(1);
    expect(found[0]?.check).toBe('settings');
    expect(found[0]?.problem).toMatch(/^src\/settings\/design\.json → colors\.light/);
  });

  it('checks the Node version against .node-version and Node 24', () => {
    const dir = site();
    expect(checkNode(dir, '24.22.2')).toEqual([]);
    expect(checkNode(dir, '22.23.4').map((p) => p.problem)).toEqual([
      'Node 22.23.4 is running here, but Shinuchi needs Node 24',
    ]);
    writeFileSync(join(dir, '.node-version'), '22\n');
    expect(checkNode(dir, '24.22.2').map((p) => p.problem)).toEqual([
      '.node-version asks for Node 22, but Shinuchi needs Node 24',
    ]);
  });

  it('prints one line per problem with its fix, as JSON on request, and exits with 1', async () => {
    const dir = site();
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
    const text = await run(['doctor', '--cwd', dir]);
    expect(text.code).toBe(1);
    expect(text.out).toContain(
      "- .gitignore doesn't list .shell/. Add a line .shell/, because it holds test emails of unpublished posts and must never be committed.",
    );
    const json = await run(['doctor', '--json', '--cwd', dir]);
    const parsed = JSON.parse(json.out) as Problem[];
    expect(parsed.filter((p) => p.check === 'gitignore')).toHaveLength(2);
  });

  it('explains a folder that is not a site', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shinuchi-empty-'));
    const result = await run(['doctor', '--cwd', dir]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^There's no package\.json in .*\. Run doctor in the site's folder/);
  });
});

describe('wrangler.jsonc', () => {
  it('reads comments and trailing commas, and leaves them alone inside strings', () => {
    expect(
      parseJsonc(
        '{\n  // a comment\n  "a": "x // y", /* b */ "b": [1, 2,],\n  "c": "/* z */",\n}\n',
      ),
    ).toEqual({ a: 'x // y', b: [1, 2], c: '/* z */' });
  });

  it('points a parse error at the original line', () => {
    expect(() => parseJsonc('{\n  // one\n  /* two\n  three */\n  "a": 1 2\n}')).toThrow(/line 5/);
  });
});

describe('shinuchi migrate', () => {
  it('has nothing to do within a major version', async () => {
    const dir = site();
    const result = await run(['migrate', '--cwd', dir]);
    expect(result.code).toBe(0);
    const major =
      (
        JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
          version: string;
        }
      ).version.split('.')[0] ?? '';
    expect(result.out).toBe(
      `Nothing to migrate: moving within ${major}.x needs no changes in the site.`,
    );
  });

  it('refuses a major this CLI does not know, or a bad --to', async () => {
    const dir = site();
    expect((await run(['migrate', '--to', '9', '--cwd', dir])).code).toBe(1);
    expect((await run(['migrate', '--to', 'two', '--cwd', dir])).code).toBe(2);
  });

  it('needs the site installed', async () => {
    const dir = site({ core: undefined });
    const result = await run(['migrate', '--cwd', dir]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^@shinuchi\/core isn't installed here/);
  });
});
