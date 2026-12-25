// The Import from Substack workflow's script (scripts/import-substack.sh; Tooling and release tab),
// run whole with stand-ins for gh, git and pnpm on the PATH that write down what they were asked.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../scripts/import-substack.sh', import.meta.url));

const POSTS = `post_id,audience,title
1.open,everyone,Open
2.paid,only_paid,Paid
3.founders,founding,Founders
`;

function run({
  priv,
  draft = true,
  stillDraft = true,
}: {
  priv?: string;
  draft?: boolean;
  stillDraft?: boolean;
}) {
  const dir = mkdtempSync(join(tmpdir(), 'shinuchi-import-'));
  const bin = join(dir, 'bin');
  const temp = join(dir, 'temp');
  const log = join(dir, 'log');
  for (const d of [bin, temp]) mkdirSync(d);
  execFileSync('python3', [
    '-c',
    `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.writestr('posts.csv', sys.argv[2])
    for p in ('1.open', '2.paid', '3.founders'): z.writestr('posts/' + p + '.html', '<p>' + p + '</p>')`,
    join(dir, 'export.zip'),
    POSTS,
  ]);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    'gh',
    `case "$*" in
  *--paginate*) ${draft ? 'echo 77' : 'true'} ;;
  *octet-stream*) cat "${join(dir, 'export.zip')}" ;;
  *.draft*) echo ${String(stillDraft)} ;;
  *releases/77*--jq*) echo 88 ;;
esac`,
  );
  stub('git', '');
  // The importer: keep the ZIP it was given, and print a report.
  stub('pnpm', `cp "\${@: -1}" "${join(dir, 'given.zip')}"; echo 'Imported.'`);
  const done = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      GITHUB_REPOSITORY: 'example/site',
      GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
      RUNNER_TEMP: temp,
      RELEASE_TAG: 'substack-import',
      REPO_PRIVATE: priv, // undefined leaves it unset
    },
  });
  const given = join(dir, 'given.zip');
  return {
    status: done.status,
    output: done.stdout,
    asked: readFileSync(log, 'utf8'),
    report: () => readFileSync(join(temp, 'report.md'), 'utf8'),
    given: () =>
      existsSync(given)
        ? execFileSync('python3', [
            '-c',
            `import sys, zipfile
z = zipfile.ZipFile(sys.argv[1]); print(*z.namelist()); print(z.read('posts.csv').decode())`,
            given,
          ]).toString()
        : null,
  };
}

describe('scripts/import-substack.sh', () => {
  it.each([['false'], [undefined]])(
    'leaves paid posts out of a repository that isn’t known to be private (%s)',
    (priv) => {
      const result = run({ ...(priv === undefined ? {} : { priv }) });
      expect(result.status).toBe(0);
      expect(result.given()).toContain('posts/1.open.html');
      expect(result.given()).not.toMatch(/paid|founders|Founders|Paid/);
      expect(result.report()).toContain('2 posts for paid subscribers were left out');
      expect(result.asked).toContain('git push origin import/substack-');
      expect(result.asked).toContain('gh pr create --head import/substack-');
      expect(result.asked).toContain('gh api -X DELETE repos/example/site/releases/77');
    },
  );

  it('gives a private repository every post', () => {
    const result = run({ priv: 'true' });
    expect(result.status).toBe(0);
    expect(result.given()).toContain('posts/2.paid.html');
    expect(result.report()).toBe('Imported.\n');
  });

  it('imports nothing without a draft release, and deletes only a draft', () => {
    const none = run({ priv: 'true', draft: false });
    expect(none.status).toBe(1);
    expect(none.output).toContain('::error::No draft release has the tag substack-import.');
    expect(none.given()).toBeNull();
    const published = run({ priv: 'true', stillDraft: false });
    expect(published.status).toBe(0);
    expect(published.asked).not.toContain('DELETE');
  });
});
