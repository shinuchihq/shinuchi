// The shinuchi command (Interfaces tab, Command line). Every command takes --cwd, --help and
// --version. Exit code 0 means success, 1 a failure the output explains, and 2 bad usage.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runChecks } from './check/run.js';
import { runDoctor } from './doctor.js';
import { ejectAll, ejectComponents } from './eject.js';
import { importSubstack } from './import/substack.js';
import { runMigrate } from './migrate.js';

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
}

const version = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

const HELP = `Usage: shinuchi <command> [options]

Commands:
  eject <Name> [<Name>...] [--force]  Copy core components to src/overrides/ to change them
  eject --all                         Copy all of core into src/shell/; upgrades become manual merges
  doctor [--json]                     Check the site's setup: Node, versions, files, wrangler.jsonc, settings
  import substack <export.zip> [--out <dir>]
                                      Turn a Substack posts export into posts (default: src/content/posts)
  migrate [--to <major>]              Make the code changes a major upgrade needs (none within 1.x)
  check [--only <name,...>] [--json]  Run the site checks against dist/ after astro build

Options:
  --cwd <dir>   Run in another folder (default: the current one)
  --help        Show this help
  --version     Show the version
`;

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        cwd: { type: 'string' },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
        force: { type: 'boolean' },
        all: { type: 'boolean' },
        only: { type: 'string' },
        json: { type: 'boolean' },
        to: { type: 'string' },
        out: { type: 'string' },
      },
    });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    io.err('Run shinuchi --help for the commands.');
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version === true) {
    io.out(version);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help === true || command === undefined) {
    io.out(HELP);
    return command === undefined && values.help !== true ? 2 : 0;
  }
  const cwd = resolve(values.cwd ?? process.cwd());
  switch (command) {
    case 'eject':
      if (values.all === true) {
        if (rest.length > 0) {
          io.err('eject --all copies everything; leave out the component names.');
          return 2;
        }
        return ejectAll(cwd, io);
      }
      if (rest.length === 0) {
        io.err('Name the components to eject, such as shinuchi eject PostHeader, or use --all.');
        return 2;
      }
      return ejectComponents(cwd, rest, values.force === true, io);
    case 'doctor':
      if (rest.length > 0) {
        io.err('doctor takes no names; run it in the site, or pass --cwd <folder>.');
        return 2;
      }
      return runDoctor(cwd, { json: values.json === true }, io);
    case 'import': {
      const [source, file, ...extra] = rest;
      if (source !== 'substack' || file === undefined || extra.length > 0) {
        io.err(
          'Use shinuchi import substack <export.zip> [--out <dir>]; Substack is the one source in 1.0.',
        );
        return 2;
      }
      return importSubstack(cwd, file, values.out, io);
    }
    case 'migrate':
      if (rest.length > 0) {
        io.err('migrate takes no names; use --to <major>, such as --to 2.');
        return 2;
      }
      return runMigrate(cwd, values.to, version, io);
    case 'check':
      if (rest.length > 0) {
        io.err('check takes no names; use --only <name,...>, such as --only links,feed.');
        return 2;
      }
      return runChecks(
        cwd,
        {
          ...(values.only === undefined
            ? {}
            : { only: values.only.split(',').map((n) => n.trim()) }),
          json: values.json === true,
        },
        io,
      );
    default:
      io.err(`There's no command "${command}". Run shinuchi --help for the commands.`);
      return 2;
  }
}
