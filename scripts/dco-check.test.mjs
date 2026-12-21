// @ts-check
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isSignedOff, readCommits, signOffs } from './dco-check.mjs';

const author = { authorName: 'Ada Writer', authorEmail: 'ada@example.com' };

describe('signOffs', () => {
  it('finds every sign-off line, whatever the case of the key', () => {
    const message =
      'feat: x\n\nSigned-off-by: Ada Writer <ada@example.com>\nsigned-off-by: Bo <bo@example.com>\n';
    expect(signOffs(message)).toEqual([
      { name: 'Ada Writer', email: 'ada@example.com' },
      { name: 'Bo', email: 'bo@example.com' },
    ]);
  });

  it('ignores a sign-off that is not on a line of its own', () => {
    expect(signOffs('fix: mention Signed-off-by: Ada <ada@example.com> inline')).toEqual([]);
  });
});

describe('isSignedOff', () => {
  /** @param {string} message */
  const commit = (message) => ({ sha: 'a'.repeat(40), ...author, message });

  it('accepts a sign-off by the author', () => {
    expect(isSignedOff(commit('feat: x\n\nSigned-off-by: Ada Writer <ada@example.com>'))).toBe(
      true,
    );
  });

  it('compares names and emails without regard to case', () => {
    expect(isSignedOff(commit('feat: x\n\nSigned-off-by: ada writer <ADA@example.com>'))).toBe(
      true,
    );
  });

  it('rejects a commit with no sign-off', () => {
    expect(isSignedOff(commit('feat: x'))).toBe(false);
  });

  it('rejects a sign-off by someone else', () => {
    expect(isSignedOff(commit('feat: x\n\nSigned-off-by: Bo <bo@example.com>'))).toBe(false);
  });

  it('rejects a sign-off with the right email but another name', () => {
    expect(isSignedOff(commit('feat: x\n\nSigned-off-by: Someone Else <ada@example.com>'))).toBe(
      false,
    );
  });

  it('exempts Dependabot', () => {
    expect(
      isSignedOff({
        sha: 'b'.repeat(40),
        authorName: 'dependabot[bot]',
        authorEmail: '49699333+dependabot[bot]@users.noreply.github.com',
        message: 'chore(deps): bump x',
      }),
    ).toBe(true);
  });
});

describe('readCommits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dco-check-'));
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Ada Writer', '-c', 'user.email=ada@example.com', ...args],
      {
        cwd: dir,
        encoding: 'utf8',
      },
    ).trim();

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads the commits of a range, and only those', () => {
    git('init', '--quiet');
    git('commit', '--quiet', '--allow-empty', '-m', 'chore: base');
    const base = git('rev-parse', 'HEAD');
    git('commit', '--quiet', '--allow-empty', '-s', '-m', 'feat: signed\n\nWith a body.');
    git('commit', '--quiet', '--allow-empty', '-m', 'fix: not signed');
    const head = git('rev-parse', 'HEAD');

    const commits = readCommits(base, head, dir);
    expect(commits.map((c) => c.message.split('\n', 1)[0])).toEqual([
      'fix: not signed',
      'feat: signed',
    ]);
    expect(commits.map((c) => isSignedOff(c))).toEqual([false, true]);
    expect(commits[1]).toMatchObject(author);
  });
});
