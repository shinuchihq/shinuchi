// The build handoff (Build tab, Machine files; D21): astro:build:done reads every private file the
// pages wrote, with defaults for the optional ones, and the folder never survives the read.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HANDOFF_DIR, HANDOFF_NAMES, takeHandoff } from '../src/machine/handoff.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function dist(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-handoff-'));
  roots.push(root);
  mkdirSync(join(root, HANDOFF_DIR), { recursive: true });
  for (const [name, value] of Object.entries(files))
    writeFileSync(
      join(root, HANDOFF_DIR, `${name}.json`),
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  return root;
}

const FEED = { math: false, channel: {}, items: [] };

describe('the build handoff', () => {
  it('reads each private file back, with the optional ones defaulted, and removes the folder', () => {
    const root = dist({
      outbox: { version: 1 },
      redirects: { rules: [], livePaths: ['/a/'] },
      email: { items: [] },
      feed: FEED,
    });
    const taken = takeHandoff(root);
    expect(taken).toMatchObject({
      missing: [],
      handoff: {
        outbox: { version: 1 },
        redirects: { livePaths: ['/a/'] },
        cards: [],
        feed: FEED,
        check: { drafts: [], draftFiles: [] },
        preview: { authors: {}, tagTitles: {}, posts: [], homePosts: [] },
      },
    });
    expect(existsSync(join(root, HANDOFF_DIR))).toBe(false);
  });

  it('names each required file that is missing, the feed among them, and still removes the folder', () => {
    const root = dist({ outbox: { version: 1 }, cards: [] });
    expect(takeHandoff(root)).toEqual({ missing: ['redirects', 'email', 'feed'] });
    expect(existsSync(join(root, HANDOFF_DIR))).toBe(false);
  });

  it('counts a file cut short as missing, and still removes the folder with the rest in it', () => {
    const root = dist({
      outbox: { version: 1 },
      redirects: { rules: [], livePaths: [] },
      email: '{"items": [',
      feed: FEED,
    });
    expect(takeHandoff(root)).toEqual({ missing: ['email'] });
    expect(existsSync(join(root, HANDOFF_DIR))).toBe(false);
  });

  it('names one file per kind of handoff', () => {
    expect(HANDOFF_NAMES).toEqual([
      'outbox',
      'redirects',
      'email',
      'cards',
      'feed',
      'check',
      'preview',
      'blocks',
    ]);
  });
});
