// Build information (Build tab, Integration lifecycle, Build information).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editBranch, liveBranch, readBuildInfo } from '../src/build-info.js';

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

describe('liveBranch', () => {
  it('is live, or a branch of its own for a site in a folder', () => {
    expect(liveBranch('', 'main')).toBe('live');
    expect(liveBranch('sites/blog/', 'main')).toBe('live-sites-blog');
    expect(liveBranch('sites/my site..lock/', 'main')).toBe('live-sites-my-site-lock');
    expect(liveBranch('ブログ/', 'main')).toBe('live-site');
    // One built from live by hand before folders had their own keeps it.
    expect(liveBranch('sites/blog/', 'live')).toBe('live');
  });
});

describe('editBranch', () => {
  it('saves to main when the site is built from live, else where it was built (CP-0020)', () => {
    expect(editBranch('live')).toBe('main');
    expect(editBranch('main')).toBe('main');
    expect(editBranch('trunk')).toBe('trunk');
    expect(editBranch(null)).toBeNull();
    expect(editBranch('live-sites-blog', 'sites/blog/')).toBe('main');
    expect(editBranch('live', 'sites/blog/')).toBe('main');
    // Another site's branch is a preview to this one.
    expect(editBranch('live-sites-shop', 'sites/blog/')).toBe('live-sites-shop');
  });
});
