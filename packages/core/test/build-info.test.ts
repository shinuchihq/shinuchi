// Build information (Build tab, Integration lifecycle, Build information).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editBranch, readBuildInfo } from '../src/build-info.js';

const repoRoot = join(import.meta.dirname, '../../..');

describe('readBuildInfo', () => {
  it('takes the commit from Workers Builds, cut to 12 characters', () => {
    const info = readBuildInfo(repoRoot, {
      WORKERS_CI_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567',
    });
    expect(info.commit).toBe('0123456789ab');
  });

  it('ignores a branch name where the commit belongs, as a deploy-hook build passes it', () => {
    const info = readBuildInfo(repoRoot, { WORKERS_CI_COMMIT_SHA: 'main' });
    expect(info.commit).toMatch(/^[0-9a-f]{12}$/);
  });

  it('says null when nothing knows the commit', () => {
    const outside = mkdtempSync(join(tmpdir(), 'shinuchi-no-git-'));
    expect(readBuildInfo(outside, { WORKERS_CI_COMMIT_SHA: 'main' }).commit).toBeNull();
  });
});

describe('editBranch', () => {
  it('saves to main when the site is built from live, else where it was built (CP-0020)', () => {
    expect(editBranch('live')).toBe('main');
    expect(editBranch('main')).toBe('main');
    expect(editBranch('trunk')).toBe('trunk');
    expect(editBranch(null)).toBeNull();
  });
});
