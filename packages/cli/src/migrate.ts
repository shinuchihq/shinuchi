// shinuchi migrate [--to <major>] (Interfaces tab, Command line; §16.4). Runs the code changes a
// major upgrade needs, one major at a time. It has nothing to do within 1.x: patch and minor
// versions never need changes in a site.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Io } from './main.js';

/** A major upgrade's code changes: the edits it makes, each described in one line. */
interface Migration {
  to: number;
  run: (root: string, io: Io) => Promise<string[]>;
}

/** None within 1.x. A 2.0 adds its own here, with its guide in docs/guides/upgrading.md. */
const MIGRATIONS: Migration[] = [];

function siteMajor(root: string): number | null {
  const file = join(root, 'node_modules/@shinuchi/core/package.json');
  if (!existsSync(file)) return null;
  const version = (JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }).version;
  return typeof version === 'string' ? Number(version.split('.')[0]) : null;
}

export async function runMigrate(
  root: string,
  to: string | undefined,
  cliVersion: string,
  io: Io,
): Promise<number> {
  const cliMajor = Number(cliVersion.split('.')[0]);
  const target = to === undefined ? cliMajor : Number(to);
  if (!Number.isInteger(target) || target < 0) {
    io.err(`--to takes a major version, such as --to ${String(cliMajor)}.`);
    return 2;
  }
  if (target > cliMajor) {
    io.err(
      `This shinuchi is version ${cliVersion}, so it migrates sites up to ${String(cliMajor)}.x. Move @shinuchi/cli to ${String(target)}.x first, then run migrate again.`,
    );
    return 1;
  }
  const from = siteMajor(root);
  if (from === null) {
    io.err(
      "@shinuchi/core isn't installed here. Run pnpm install, or pass --cwd <folder> for the site.",
    );
    return 1;
  }
  if (target < from) {
    io.err(
      `The site is on ${String(from)}.x already; migrate only moves forward. To go back, undo the upgrade's commit.`,
    );
    return 1;
  }
  const steps = MIGRATIONS.filter((m) => m.to > from && m.to <= target).sort((a, b) => a.to - b.to);
  if (steps.length === 0) {
    io.out(`Nothing to migrate: moving within ${String(target)}.x needs no changes in the site.`);
    return 0;
  }
  for (const step of steps) {
    io.out(`Migrating to ${String(step.to)}.0:`);
    for (const line of await step.run(root, io)) io.out(`- ${line}`);
  }
  io.out('Done. Build the site and run shinuchi doctor to confirm, then commit the changes.');
  return 0;
}
