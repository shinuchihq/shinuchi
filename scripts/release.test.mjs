// @ts-check
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  changelogSection,
  isPrerelease,
  packageVersions,
  pinShinuchi,
  publishRelease,
  shouldPinTemplate,
  workerVersion,
} from './release.mjs';
import { pointAtTarballs } from './template-check.mjs';

const CHANGELOG = `# Changelog

## 1.1.0

### What changed
- Added a thing.

### Site changes needed
None.

## 1.0.0

First release.
`;

describe('changelogSection', () => {
  it("returns one version's section, without the next one", () => {
    expect(changelogSection(CHANGELOG, '1.1.0')).toBe(
      '### What changed\n- Added a thing.\n\n### Site changes needed\nNone.',
    );
    expect(changelogSection(CHANGELOG, '1.0.0')).toBe('First release.');
  });

  it('finds no section for a version it lacks, or one whose number only starts the same', () => {
    expect(changelogSection(CHANGELOG, '1.2.0')).toBeNull();
    expect(changelogSection(CHANGELOG, '1.1')).toBeNull();
  });
});

describe('pinShinuchi', () => {
  it('moves every @shinuchi package, and nothing else', () => {
    const pkg = {
      dependencies: { '@shinuchi/core': '0.0.0', astro: '7.4.7' },
      devDependencies: { '@shinuchi/cli': '0.0.0', wrangler: '4.158.0' },
    };
    expect(pinShinuchi(pkg, '1.0.0')).toEqual({
      dependencies: { '@shinuchi/core': '1.0.0', astro: '7.4.7' },
      devDependencies: { '@shinuchi/cli': '1.0.0', wrangler: '4.158.0' },
    });
    expect(pkg.dependencies['@shinuchi/core']).toBe('0.0.0');
  });
});

describe('pre-releases', () => {
  it('go out under next, and stable versions under latest', () => {
    expect(isPrerelease('1.0.0-rc.1')).toBe(true);
    expect(isPrerelease('1.0.0')).toBe(false);
  });

  it('move the template only while it has no stable release', () => {
    expect(shouldPinTemplate('0.0.0', '1.0.0-rc.1')).toBe(true);
    expect(shouldPinTemplate('1.0.0-rc.1', '1.0.0-rc.2')).toBe(true);
    expect(shouldPinTemplate('1.0.0-rc.2', '1.0.0')).toBe(true);
    expect(shouldPinTemplate('1.0.0', '1.1.0-rc.1')).toBe(false);
    expect(shouldPinTemplate('1.0.0', '1.0.1')).toBe(true);
  });

  it('find their section in CHANGELOG.md', () => {
    expect(changelogSection('## 1.0.0-rc.1\n\nFirst candidate.\n', '1.0.0-rc.1')).toBe(
      'First candidate.',
    );
  });
});

describe('the packages', () => {
  it('share one version', () => {
    expect(new Set(Object.values(packageVersions())).size).toBe(1);
  });

  it('report that version from /api/health', () => {
    expect(workerVersion()).toBe(packageVersions()['@shinuchi/worker']);
  });
});

describe('publishing a release', () => {
  const version = '1.0.0-rc.1';
  const tag = `v${version}`;
  const repo = 'owner/shinuchi';
  const names = ['providers', 'core', 'worker', 'cli'];
  const integrity = (/** @type {string} */ name) =>
    `sha512-${createHash('sha512').update(name).digest('base64')}`;

  it.each(['resume', 'mismatch', 'unavailable'])(
    '%s using the exact tested tarball',
    (scenario) => {
      const packs = mkdtempSync(join(tmpdir(), 'shinuchi-publish-test-'));
      const sent = /** @type {string[]} */ ([]);
      let releaseCreated = false;
      const run = (/** @type {string} */ command, /** @type {string[]} */ args) => {
        if (command === 'npm' && args[0] === 'view') {
          const name = args[1]?.split('/')[1]?.split('@')[0] ?? '';
          if (scenario === 'unavailable') return { status: 1, stdout: '' };
          if (name === 'providers' || sent.includes(name))
            return {
              status: 0,
              stdout: JSON.stringify(scenario === 'mismatch' ? 'sha512-wrong' : integrity(name)),
            };
          return { status: 1, stdout: '{"error":{"code":"E404"}}' };
        }
        if (command === 'npm' && args[0] === 'publish') {
          expect(args.slice(2)).toEqual(['--access', 'public', '--tag', 'next']);
          sent.push(readFileSync(args[1] ?? '', 'utf8'));
        } else if (command === 'gh' && args[0] === 'api') {
          expect(args[1]).toBe(`repos/${repo}/releases/tags/${tag}`);
          return releaseCreated
            ? {
                status: 0,
                stdout: JSON.stringify({ tag_name: tag, draft: false, prerelease: true }),
              }
            : { status: 1, stdout: '{"status":"404"}' };
        } else if (command === 'gh' && args[1] === 'create') {
          expect(args).toEqual([
            'release',
            'create',
            tag,
            '--repo',
            repo,
            '--verify-tag',
            '--title',
            tag,
            '--notes-file',
            'notes.md',
            '--prerelease',
          ]);
          expect(releaseCreated).toBe(false);
          releaseCreated = true;
        }
        return { status: 0, stdout: '' };
      };
      try {
        for (const name of names)
          writeFileSync(join(packs, `shinuchi-${name}-${version}.tgz`), name);
        const publish = () => publishRelease({ version, packs, notes: 'notes.md', repo }, run);
        if (scenario === 'resume') {
          publish();
          publish();
          expect(sent).toEqual(['core', 'worker', 'cli']);
          expect(releaseCreated).toBe(true);
        } else {
          expect(publish).toThrow(scenario === 'mismatch' ? /integrity/ : /look up/);
          expect(sent).toEqual([]);
          expect(releaseCreated).toBe(false);
        }
      } finally {
        rmSync(packs, { recursive: true, force: true });
      }
    },
  );
});

describe('pointAtTarballs', () => {
  /** @param {string} path */
  const template = (path) => readFileSync(join(import.meta.dirname, '../template', path), 'utf8');
  const tarballs = {
    '@shinuchi/core': '/t/core.tgz',
    '@shinuchi/worker': '/t/worker.tgz',
    '@shinuchi/providers': '/t/providers.tgz',
    '@shinuchi/cli': '/t/cli.tgz',
  };

  it("points the template's packages and overrides at the tarballs", () => {
    const out = pointAtTarballs(
      template('package.json'),
      template('pnpm-workspace.yaml'),
      tarballs,
    );
    const pkg = JSON.parse(out.packageJson);
    expect(pkg.dependencies['@shinuchi/worker']).toBe('file:/t/worker.tgz');
    expect(pkg.devDependencies['@shinuchi/cli']).toBe('file:/t/cli.tgz');
    expect(out.workspaceYaml).toContain("  '@shinuchi/providers': 'file:/t/providers.tgz'\n");
    expect(out.workspaceYaml).toContain('blockExoticSubdeps: false');
    expect(out.workspaceYaml).toContain('katex: 0.19.1');
  });

  it('refuses a template that lacks one of the packages', () => {
    expect(() =>
      pointAtTarballs('{"dependencies":{}}', template('pnpm-workspace.yaml'), tarballs),
    ).toThrow(/lacks @shinuchi\/core/);
  });
});
