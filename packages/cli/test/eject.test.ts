// shinuchi eject (§6.3; Interfaces tab, Command line).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/main.js';

const core = join(import.meta.dirname, '../../core');

function site() {
  const dir = mkdtempSync(join(tmpdir(), 'shinuchi-site-'));
  mkdirSync(join(dir, 'node_modules/@shinuchi'), { recursive: true });
  symlinkSync(core, join(dir, 'node_modules/@shinuchi/core'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'my-site', dependencies: { astro: '7.4.4' } }),
  );
  writeFileSync(
    join(dir, 'astro.config.ts'),
    "import { defineConfig } from 'astro/config';\nimport shell from '@shinuchi/core';\n\nexport default defineConfig({ integrations: [shell()] });\n",
  );
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/content.config.ts'),
    "export { collections } from '@shinuchi/core/content';\n",
  );
  return dir;
}

async function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('shinuchi eject', () => {
  it('copies a component to src/overrides/ with a note, and refuses to overwrite it', async () => {
    const dir = site();
    const first = await run(['eject', 'PostHeader', 'Footer', '--cwd', dir]);
    expect(first.code).toBe(0);
    const file = readFileSync(join(dir, 'src/overrides/PostHeader.astro'), 'utf8');
    expect(file.startsWith('---\n// Ejected from @shinuchi/core')).toBe(true);
    expect(file).toContain(
      '// Licence: https://github.com/shinuchihq/shinuchi/blob/main/LICENSE\n',
    );
    expect(existsSync(join(dir, 'src/overrides/Footer.astro'))).toBe(true);
    const again = await run(['eject', 'PostHeader', '--cwd', dir]);
    expect(again).toMatchObject({ code: 1 });
    expect(again.err).toContain('Add --force');
    expect((await run(['eject', 'PostHeader', '--force', '--cwd', dir])).code).toBe(0);
  });

  it('refuses a name that is not overridable', async () => {
    const result = await run(['eject', 'Layout', '--cwd', site()]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("Layout isn't an overridable component");
  });

  it('copies all of core into src/shell/, points the config at it and adds core’s dependencies', async () => {
    const dir = site();
    const result = await run(['eject', '--all', '--cwd', dir]);
    expect(result.code).toBe(0);
    expect(readFileSync(join(dir, 'astro.config.ts'), 'utf8')).toContain(
      "import shell from './src/shell/index.ts';",
    );
    // The content collections come from the copy too, or schema edits there would do nothing.
    expect(readFileSync(join(dir, 'src/content.config.ts'), 'utf8')).toBe(
      "export { collections } from './shell/dist/content/collections.js';\n",
    );
    expect(existsSync(join(dir, 'src/shell/dist/index.js'))).toBe(true);
    expect(existsSync(join(dir, 'src/shell/src/components/PostHeader.astro'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies).toHaveProperty('katex');
    expect(pkg.dependencies.astro).toBe('7.4.4');
    expect(result.out).toContain('manual merges');
    expect((await run(['eject', '--all', '--cwd', dir])).code).toBe(1);
  });

  it('answers bad usage with exit code 2', async () => {
    expect((await run(['eject'])).code).toBe(2);
    expect((await run(['frobnicate'])).code).toBe(2);
    expect((await run([])).code).toBe(2);
    const { version } = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    expect((await run(['--version'])).out).toBe(version);
  });
});
