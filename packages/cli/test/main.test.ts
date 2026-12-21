// The shinuchi command end to end (Interfaces tab, Command line): main(argv, io), as bin.ts calls it.
// Exit code 0 means success, 1 a failure the output explains, and 2 bad usage.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/main.js';

const VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;
const MAJOR = Number(VERSION.split('.')[0]);

async function run(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** A folder with @shinuchi/core installed at `version`. */
function site(version: string): string {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-cli-'));
  mkdirSync(join(root, 'node_modules/@shinuchi/core'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules/@shinuchi/core/package.json'),
    JSON.stringify({ version }),
  );
  return root;
}

describe('the shinuchi command', () => {
  it('prints its version and its help', async () => {
    expect(await run('--version')).toMatchObject({ code: 0, out: VERSION });
    const help = await run('--help');
    expect(help.code).toBe(0);
    expect(help.out).toContain('Usage: shinuchi <command> [options]');
    // No command at all is bad usage, with the help to say what to type.
    expect(await run()).toMatchObject({ code: 2 });
  });

  it('calls an unknown command, an unknown option or a misused one bad usage', async () => {
    for (const argv of [
      ['frobnicate'],
      ['doctor', '--nope'],
      ['eject'],
      ['eject', '--all', 'PostHeader'],
      ['doctor', 'extra'],
      ['import'],
      ['import', 'ghost', 'x.zip'],
      ['import', 'substack', 'a.zip', 'b.zip'],
      ['migrate', 'extra'],
      ['migrate', '--to', 'two'],
      ['migrate', '--to', '1.5'],
      ['check', 'links'],
    ]) {
      const result = await run(...argv);
      expect([argv.join(' '), result.code]).toEqual([argv.join(' '), 2]);
      expect(result.err).not.toBe('');
    }
  });

  it('migrates nothing within a major, and explains every case it refuses', async () => {
    const same = await run('migrate', '--cwd', site(`${String(MAJOR)}.3.0`));
    expect(same).toMatchObject({ code: 0 });
    expect(same.out).toContain('Nothing to migrate');

    const ahead = await run('migrate', '--to', String(MAJOR + 1), '--cwd', site(VERSION));
    expect(ahead.code).toBe(1);
    expect(ahead.err).toContain(`Move @shinuchi/cli to ${String(MAJOR + 1)}.x first`);

    const missing = await run('migrate', '--cwd', mkdtempSync(join(tmpdir(), 'shinuchi-cli-')));
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("@shinuchi/core isn't installed here");
  });

  it('explains a missing export file for import', async () => {
    const root = mkdtempSync(join(tmpdir(), 'shinuchi-cli-'));
    const result = await run('import', 'substack', 'nowhere.zip', '--cwd', root);
    expect(result.code).toBe(1);
    expect(result.err).toContain("There's no file at");
  });
});
