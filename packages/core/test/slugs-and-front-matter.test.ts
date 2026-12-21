import { describe, expect, it } from 'vitest';
import { readFrontMatter } from '../src/content/frontmatter.js';
import { isReserved, isSlug, tagName } from '../src/content/slugs.js';

describe('slugs', () => {
  it.each(['why-i-left', 'a', '2026', 'x-1-y'])('accepts %s', (slug) => {
    expect(isSlug(slug)).toBe(true);
  });

  it.each(['Why-I-Left', 'why--left', '-why', 'why-', 'why_left', 'why left', 'é', 'a'.repeat(81)])(
    'refuses %s',
    (slug) => {
      expect(isSlug(slug)).toBe(false);
    },
  );

  it('reserves the site’s own first path segments (§8.1)', () => {
    for (const slug of ['admin', 'api', '_shell', 'archive', 'p', 'page', 'og', 'media']) {
      expect(isReserved(slug)).toBe(true);
    }
    expect(isReserved('about')).toBe(false);
  });

  it("names a tag by its entry's title, or by its slug with spaces and its own lowercase", () => {
    expect(tagName('philosophy-of-science')).toBe('philosophy of science');
    expect(tagName('ai-ethics')).toBe('ai ethics');
    expect(tagName('essays', 'Essays')).toBe('Essays');
  });
});

describe('readFrontMatter', () => {
  it('splits the front matter from the body and reports where the body starts', () => {
    const result = readFrontMatter('---\ntitle: Hello\n---\n\nBody text.\n');
    expect(result).toEqual({
      ok: true,
      data: { title: 'Hello' },
      body: '\nBody text.\n',
      bodyLine: 4,
    });
  });

  it('keeps dates as the text the writer typed (no YAML timestamps)', () => {
    const result = readFrontMatter('---\ndate: 2026-11-02T09:00\nupdated: 2026-11-03\n---\n');
    expect(result.ok && result.data).toEqual({ date: '2026-11-02T09:00', updated: '2026-11-03' });
  });

  it('keeps the source text of numbers and booleans in string fields', () => {
    const result = readFrontMatter(
      '---\ntitle: 2026\nid: 00000000000000000000000001\ntags: [2026, true]\ndraft: true\n---\n',
    );
    expect(result.ok && result.data).toEqual({
      title: '2026',
      id: '00000000000000000000000001',
      tags: ['2026', 'true'],
      draft: true,
    });
  });

  it('treats a file without front matter, or without its closing line, as missing it', () => {
    expect(readFrontMatter('# Just a heading\n')).toEqual({ ok: false, reason: 'missing' });
    expect(readFrontMatter('---\ntitle: x\n')).toEqual({ ok: false, reason: 'missing' });
  });

  it('reports a YAML error with the line in the file', () => {
    const result = readFrontMatter('---\ntitle: one\ntitle: two\n---\n');
    expect(result.ok).toBe(false);
    if (!result.ok && result.reason === 'yaml') {
      expect(result.line).toBe(3);
      expect(result.message).toMatch(/unique/i);
    }
  });

  it('accepts a byte-order mark and Windows line endings', () => {
    const result = readFrontMatter('\uFEFF---\r\ntitle: Hello\r\n---\r\nBody\r\n');
    expect(result.ok && result.data).toEqual({ title: 'Hello' });
  });
});
