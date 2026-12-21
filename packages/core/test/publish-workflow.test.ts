// The template's publish.yml (CP-0020, §9.4): its script runs here against a stand-in for the gh
// command, so the checks that keep live's own changes are tested as written.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(
  new URL('../../../template/.github/workflows/publish.yml', import.meta.url),
  'utf8',
);
const script = (() => {
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) => line.trim() === 'run: |');
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && !line.startsWith('          ')) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
})();

// main is at M; live at L, one commit ahead of main's last publish. A scenario sets what live's own
// commit L holds and which calls fail. The stand-in logs every call.
const GH = `#!/bin/bash
echo "$*" >> "$LOG"
args="$*"
case "$args" in
  "api repos/o/s/git/ref/heads/live") echo '{}' ;;
  "api repos/o/s/git/ref/heads/live --jq .object.sha") echo L ;;
  "api repos/o/s/compare/L...M --jq .status") echo diverged ;;
  "api repos/o/s/compare/M...L --jq .total_commits, .commits[].sha")
    [ "$FAIL" = compare ] && exit 1
    [ "$FAIL" = partial ] && { echo 2; echo L; exit 0; }
    echo 1; echo L ;;
  "api repos/o/s/git/commits/L --jq .parents[0].sha") echo P ;;
  "api repos/o/s/git/commits/L --jq .tree.sha")
    [ "$FAIL" = tree ] && exit 1
    [ "$CONTENT" = yes ] && echo T2 || echo T1 ;;
  "api repos/o/s/git/commits/P --jq .tree.sha") echo T1 ;;
  "api repos/o/s/git/commits/M --jq .tree.sha") echo T3 ;;
  "api repos/o/s/git/commits -f message=Publish changes -f tree=T3 -f parents[]=M --jq .sha") echo N ;;
  "api -X PATCH repos/o/s/git/refs/heads/live -f sha=N -F force=true") echo '{}' ;;
  *) echo "unexpected: $args" >&2; exit 2 ;;
esac
`;

function run(env: { FAIL?: string; CONTENT?: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'shell-publish-yml-'));
  writeFileSync(join(dir, 'gh'), GH);
  chmodSync(join(dir, 'gh'), 0o755);
  const log = join(dir, 'log');
  writeFileSync(log, '');
  const result = spawnSync('bash', ['-c', script], {
    env: {
      ...process.env,
      ...env,
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      LOG: log,
      REPO: 'o/s',
      SHA: 'M',
    },
    encoding: 'utf8',
  });
  const calls = readFileSync(log, 'utf8');
  return {
    status: result.status,
    moved: calls.includes('-X PATCH'),
    output: result.stdout + result.stderr,
  };
}

describe('publish.yml', () => {
  it('moves live past its own empty commits', () => {
    expect(run({})).toMatchObject({ status: 0, moved: true });
  });

  it("stops when live holds a change main doesn't", () => {
    const result = run({ CONTENT: 'yes' });
    expect(result).toMatchObject({ status: 1, moved: false });
    expect(result.output).toContain("live holds a change main doesn't (L)");
  });

  it('stops, never moving live, when GitHub fails or lists only part of live', () => {
    for (const FAIL of ['compare', 'partial', 'tree']) {
      const result = run({ FAIL, CONTENT: 'yes' });
      expect(result.status, FAIL).not.toBe(0);
      expect(result.moved, FAIL).toBe(false);
    }
  });
});
