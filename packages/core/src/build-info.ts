// Build information (Build tab, Integration lifecycle, "Build information"). SHELL_REPO is the
// fallback F-DEPLOY needs if Workers Builds hides the Git remote; Workers Builds sets
// WORKERS_CI_COMMIT_SHA and WORKERS_CI_BRANCH itself.
import { execFileSync } from 'node:child_process';

export interface BuildInfo {
  /** The build time, to the second. */
  time: Date;
  /** The first 12 characters of the commit, or null. */
  commit: string | null;
  branch: string | null;
  /** `owner/name`, or null when the build cannot tell. */
  repo: string | null;
  /**
   * Where the site sits inside its repository, such as `examples/kitchen-sink/`, or `''` at the
   * root. The CMS's paths are relative to the repository, so they carry this prefix.
   */
  prefix: string;
}

type Env = Record<string, string | undefined>;

let processStart: Date | null = null;

/** SHELL_BUILD_TIME when set (tests set it); otherwise the clock when the build started. */
export function buildTime(env: Env = process.env): Date {
  const fixed = env.SHELL_BUILD_TIME;
  if (fixed !== undefined && fixed !== '') {
    const date = /(Z|[+-]\d{2}:\d{2})$/.test(fixed) ? new Date(fixed) : new Date(Number.NaN);
    if (Number.isNaN(date.getTime())) {
      throw new Error(
        `SHELL_BUILD_TIME is "${fixed}", which is not an ISO 8601 time with an offset, such as 2026-11-06T09:30:00Z.`,
      );
    }
    return new Date(Math.floor(date.getTime() / 1000) * 1000);
  }
  processStart ??= new Date(Math.floor(Date.now() / 1000) * 1000);
  return processStart;
}

export function readBuildInfo(root: string, env: Env = process.env): BuildInfo {
  const git = (...args: string[]): string | null => {
    try {
      const out = execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      return out === '' ? null : out;
    } catch {
      return null;
    }
  };
  const first = (...values: (string | null | undefined)[]): string | null =>
    values.find((v): v is string => v !== undefined && v !== null && v !== '') ?? null;

  // A build started by a deploy hook gets the branch name in WORKERS_CI_COMMIT_SHA (seen in F-SCHEDULE,
  // 12 Nov 2026), so only a hexadecimal hash counts as a commit.
  const sha = (value: string | null | undefined) =>
    value !== undefined && value !== null && /^[0-9a-f]{7,40}$/i.test(value) ? value : null;
  const commit = first(
    sha(env.WORKERS_CI_COMMIT_SHA),
    sha(env.GITHUB_SHA),
    sha(git('rev-parse', 'HEAD')),
  );
  const branch = first(
    env.WORKERS_CI_BRANCH,
    env.GITHUB_REF_NAME,
    git('rev-parse', '--abbrev-ref', 'HEAD'),
  );
  const remote = git('remote', 'get-url', 'origin');
  const repo = first(
    validRepo(env.SHELL_REPO),
    validRepo(env.GITHUB_REPOSITORY),
    remote === null ? null : repoFromRemote(remote),
  );
  return {
    time: buildTime(env),
    commit: commit === null ? null : commit.slice(0, 12),
    branch: branch === 'HEAD' ? null : branch,
    repo,
    prefix: git('rev-parse', '--show-prefix') ?? '',
  };
}

/**
 * The branch Workers Builds deploys once Publish Changes moves it (CP-0020). The editor saves to main
 * and Publish Changes moves live up to main, so only an approved save reaches readers.
 */
export const LIVE_BRANCH = 'live';

/**
 * The branch a site publishes from. A site in a folder of a larger repository gets one of its own,
 * such as live-sites-blog, so that publishing it leaves the repository's other sites as they are.
 * One already built from live keeps it.
 */
export function liveBranch(prefix: string, built: string | null): string {
  if (prefix === '' || built === LIVE_BRANCH) return LIVE_BRANCH;
  const folder = prefix.replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-|-$/g, '');
  return `${LIVE_BRANCH}-${folder || 'site'}`;
}

/** The branch the editor saves to and counts pending saves on: main for a site built from live. */
export function editBranch(built: string | null, prefix = ''): string | null {
  return built === liveBranch(prefix, built) ? 'main' : built;
}

const OWNER_NAME = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

function validRepo(value: string | undefined): string | null {
  return value !== undefined && OWNER_NAME.test(value) ? value : null;
}

/** `https://github.com/<owner>/<name>(.git)` or `git@github.com:<owner>/<name>(.git)`. */
export function repoFromRemote(remote: string): string | null {
  const match =
    /^https:\/\/(?:[^@/]+@)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      remote,
    ) ?? /^git@github\.com:([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(remote);
  return match ? `${match[1] ?? ''}/${match[2] ?? ''}` : null;
}
