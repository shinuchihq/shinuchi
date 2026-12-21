// @ts-check
// DCO check (§20.3; Tooling and release tab, Code quality). Every non-merge commit in a pull
// request must carry a `Signed-off-by:` line naming its author. Dependabot's commits are exempt,
// because a bot cannot certify the Developer Certificate of Origin.
//
// Usage: node scripts/dco-check.mjs <base-sha> <head-sha>
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {{ sha: string, authorName: string, authorEmail: string, message: string }} Commit
 * @typedef {{ name: string, email: string }} SignOff
 */

const EXEMPT_AUTHOR_EMAILS = new Set(['49699333+dependabot[bot]@users.noreply.github.com']);

/**
 * Every `Signed-off-by:` line in a commit message.
 * @param {string} message
 * @returns {SignOff[]}
 */
export function signOffs(message) {
  /** @type {SignOff[]} */
  const found = [];
  for (const match of message.matchAll(/^signed-off-by:[ \t]*(.+?)[ \t]*<([^<>\s]+)>[ \t]*$/gim)) {
    const [, name, email] = match;
    if (name !== undefined && email !== undefined) found.push({ name, email });
  }
  return found;
}

/**
 * Whether a commit is signed off by its own author, or exempt.
 * @param {Commit} commit
 * @returns {boolean}
 */
export function isSignedOff(commit) {
  const authorEmail = commit.authorEmail.trim().toLowerCase();
  if (EXEMPT_AUTHOR_EMAILS.has(authorEmail)) return true;
  const authorName = commit.authorName.trim().toLowerCase();
  return signOffs(commit.message).some(
    (s) => s.email.toLowerCase() === authorEmail && s.name.trim().toLowerCase() === authorName,
  );
}

const FIELD = '\x1f';
const RECORD = '\x1e';

/**
 * The non-merge commits reachable from `head` but not from `base`.
 * @param {string} base
 * @param {string} head
 * @param {string} [cwd]
 * @returns {Commit[]}
 */
export function readCommits(base, head, cwd = process.cwd()) {
  const format = ['%H', '%an', '%ae', '%B'].join(FIELD) + RECORD;
  const out = execFileSync(
    'git',
    ['log', '--no-merges', `--format=${format}`, `${base}..${head}`],
    {
      cwd,
      encoding: 'utf8',
    },
  );
  return out
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ''))
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [sha = '', authorName = '', authorEmail = '', message = ''] = record.split(FIELD);
      return { sha, authorName, authorEmail, message };
    });
}

/**
 * @param {number} n
 * @param {string} noun
 */
const countOf = (n, noun) => `${String(n)} ${noun}${n === 1 ? '' : 's'}`;

/**
 * @param {string[]} args
 * @returns {number} the exit code
 */
function main(args) {
  const [base, head] = args;
  if (base === undefined || head === undefined) {
    console.error('Usage: node scripts/dco-check.mjs <base-sha> <head-sha>');
    return 2;
  }
  const commits = readCommits(base, head);
  const missing = commits.filter((commit) => !isSignedOff(commit));
  if (missing.length === 0) {
    console.log(
      commits.length === 0
        ? 'DCO: there are no commits to check.'
        : `DCO: ${countOf(commits.length, 'commit')} checked; every one is signed off by its author.`,
    );
    return 0;
  }
  console.error(
    `DCO: ${String(missing.length)} of ${countOf(commits.length, 'commit')} ${missing.length === 1 ? 'lacks' : 'lack'} a Signed-off-by line matching the author:`,
  );
  for (const commit of missing) {
    const subject = commit.message.split('\n', 1)[0] ?? '';
    console.error(
      `  ${commit.sha.slice(0, 12)} ${commit.authorName} <${commit.authorEmail}>: ${subject}`,
    );
  }
  console.error(
    '\nTo fix: git rebase --signoff <base branch>, then git push --force-with-lease. See CONTRIBUTING.md.',
  );
  return 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = main(process.argv.slice(2));
}
