// The block files that the guide and the starter post tell people to copy: each must be accepted as
// it stands, with nothing left out, and so must the change the guide walks them through.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBlockSource } from '../src/markdown/block-draw.js';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const GUIDE = read('docs/guides/blocks.md');
const POST = read('template/src/content/posts/blocks/index.md');

const FENCED = /^(`{3,})html[^\n]*\n(---\nformat: shell-block\n[\s\S]*?)\n\1$/gm;
const files = (markdown: string): string[] =>
  [...markdown.matchAll(FENCED)].map((match) => match[2] ?? '');
const name = (source: string): string => /^name: (.+)$/m.exec(source)?.[1] ?? '';

const accepted = (source: string) => {
  const result = readBlockSource(source);
  expect(result.ok ? [] : result.errors).toEqual([]);
  expect(result.ok && result.block.removed).toEqual([]);
};

describe('the block files people copy', () => {
  it('are all found', () => {
    expect(files(GUIDE).map(name)).toEqual(['my/timeline', 'rosehip/opening-times', 'my/dice']);
    expect(files(POST).map(name)).toEqual(['my/timeline', 'my/dice']);
  });

  it.each([...files(GUIDE), ...files(POST)].map((source) => [name(source), source]))(
    '%s is accepted whole',
    (_, source) => {
      accepted(source);
    },
  );

  it('are the same in the guide and the post', () => {
    for (const source of files(POST)) expect(files(GUIDE)).toContain(source);
  });

  it('the timeline still works with the field the guide adds', () => {
    const field = /^ {6}- \{ name: story, .+$/m.exec(GUIDE)?.[0] ?? '';
    const shown = /^\{\{#story\}\}.+$/m.exec(GUIDE)?.[0] ?? '';
    expect(field).not.toBe('');
    expect(shown).not.toBe('');
    const what = '      - { name: what, label: What happened, widget: string }';
    const source = files(GUIDE)[0] ?? '';
    expect(source).toContain(what);
    accepted(source.replace(what, `${what}\n${field}`).replace('</li>', () => `${shown}</li>`));
  });
});
