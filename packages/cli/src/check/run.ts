// shinuchi check (Interfaces tab, Command line; Tooling and release tab, Tests). Runs the site-level
// checks against dist/ after a build.
import type { Io } from '../main.js';
import { checkAccessibility, checkPageWeight, checkResponsiveness } from './browser.js';
import { checkEmails } from './email.js';
import { readBuild, type Build } from './files.js';
import { checkLighthouse } from './lighthouse.js';
import {
  checkContrast,
  checkDrafts,
  checkFeed,
  checkHeaders,
  checkLimits,
  checkLinks,
} from './static.js';
import { checkUrls, type FetchManifest } from './url-guard.js';

interface CheckResult {
  name: string;
  problems: string[];
  skipped?: string;
}

type Check = (
  build: Build,
  deps: { fetchManifest?: FetchManifest },
) => Promise<Omit<CheckResult, 'name'>>;

const sync =
  (fn: (build: Build) => string[]): Check =>
  (build) =>
    Promise.resolve({ problems: fn(build) });

const CHECKS: Record<string, Check> = {
  links: sync(checkLinks),
  feed: sync(checkFeed),
  'headers-csp': sync(checkHeaders),
  'platform-limits': sync(checkLimits),
  'draft-privacy': sync(checkDrafts),
  email: (build) => Promise.resolve(checkEmails(build)),
  contrast: sync(checkContrast),
  'url-guard': (build, deps) => checkUrls(build, deps.fetchManifest),
  accessibility: async (build) => ({ problems: await checkAccessibility(build) }),
  'page-weight': async (build) => ({ problems: await checkPageWeight(build) }),
  responsiveness: async (build) => ({ problems: await checkResponsiveness(build) }),
  lighthouse: sync(checkLighthouse),
};

export async function runChecks(
  root: string,
  options: { only?: string[]; json?: boolean; fetchManifest?: FetchManifest },
  io: Io,
): Promise<number> {
  const unknown = (options.only ?? []).filter((n) => !(n in CHECKS));
  if (unknown.length > 0) {
    io.err(
      `Unknown check: ${unknown.join(', ')}. The checks are ${Object.keys(CHECKS).join(', ')}.`,
    );
    return 2;
  }
  const build = readBuild(root);
  if (typeof build === 'string') {
    io.err(build);
    return 1;
  }
  const names = options.only ?? Object.keys(CHECKS);
  const results: CheckResult[] = [];
  for (const name of names) {
    const check = CHECKS[name];
    if (check === undefined) continue;
    results.push({
      name,
      ...(await check(
        build,
        options.fetchManifest ? { fetchManifest: options.fetchManifest } : {},
      )),
    });
  }
  if (options.json === true) io.out(JSON.stringify(results, null, 2));
  else {
    for (const result of results) {
      if (result.skipped !== undefined)
        io.out(`- ${result.name}: skipped, because ${result.skipped}`);
      else if (result.problems.length === 0) io.out(`✓ ${result.name}`);
      else {
        io.out(
          `✗ ${result.name}: ${String(result.problems.length)} problem${result.problems.length === 1 ? '' : 's'}`,
        );
        for (const problem of result.problems.slice(0, 50)) io.out(`    ${problem}`);
        if (result.problems.length > 50)
          io.out(`    …and ${String(result.problems.length - 50)} more`);
      }
    }
  }
  return results.some((r) => r.problems.length > 0) ? 1 : 0;
}
