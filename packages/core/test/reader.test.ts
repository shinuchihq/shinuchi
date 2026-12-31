// The reader pages' rules (Build tab, Pages): year groups, tag counts, the frequency line, previous
// and next, and the consent notice.
import { describe, expect, it } from 'vitest';
import {
  archiveGroupsIn,
  consentNoticeHtmlFrom,
  frequencyLine,
  indexPublicPosts,
  initialsOf,
  inlineMarkdown,
  readingNotes,
  subscribeWordsFrom,
  tagCounts,
  type ReaderPost,
} from '../src/content/reader.js';
import type { PostSummary } from '../src/types.js';

const post = (id: string, date: string, extra: Partial<ReaderPost['front']> = {}): ReaderPost => ({
  id,
  front: { tags: [], visibility: 'public', email: { send: true }, ...extra },
  shell: { date: new Date(date) },
});

describe('frequencyLine', () => {
  const now = new Date('2026-11-12T00:00:00Z');
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      post(String(i), new Date(now.getTime() - (i + 1) * 86_400_000).toISOString()),
    );

  it.each([
    [0, "You'll get each new post by email. Every email has a one-click unsubscribe link."],
    [
      1,
      "You'll get each new post by email, about 1 a year. Every email has a one-click unsubscribe link.",
    ],
    [
      23,
      "You'll get each new post by email, about 23 a year. Every email has a one-click unsubscribe link.",
    ],
    [
      24,
      "You'll get each new post by email, about 2 a month. Every email has a one-click unsubscribe link.",
    ],
    [
      53,
      "You'll get each new post by email, about 4 a month. Every email has a one-click unsubscribe link.",
    ],
  ])('with %i posts', (n, line) => {
    expect(frequencyLine(many(n), now)).toBe(line);
  });

  it('counts only emailed posts from the last 365 days', () => {
    const posts = [
      post('a', '2026-10-01T00:00:00Z'),
      post('b', '2026-10-02T00:00:00Z', { email: { send: false } }),
      post('c', '2025-11-01T00:00:00Z'),
      post('d', '2026-12-01T00:00:00Z'),
    ];
    expect(frequencyLine(posts, now)).toContain('about 1 a year');
  });
});

describe('archive, tags and neighbours', () => {
  it('groups by the year in the site’s time zone', () => {
    const summary = (id: string, date: string) => ({ id, date: new Date(date) }) as PostSummary;
    const posts = [summary('new', '2026-01-01T03:00:00Z'), summary('edge', '2025-12-31T20:00:00Z')];
    expect(archiveGroupsIn(posts, 'UTC').map((g) => g.year)).toEqual([2026, 2025]);
    // 20:00 UTC on 31 Dec is already 1 Jan in Kolkata.
    expect(archiveGroupsIn(posts, 'Asia/Kolkata').map((g) => [g.year, g.posts.length])).toEqual([
      [2026, 2],
    ]);
  });

  it('sorts tags by count, then by name', () => {
    const posts = [
      post('a', '2026-01-01', { tags: ['notes', 'essay'] }),
      post('b', '2026-01-02', { tags: ['essay'] }),
      post('c', '2026-01-03', { tags: ['books'] }),
    ];
    expect(tagCounts(posts)).toEqual([
      { slug: 'essay', count: 2 },
      { slug: 'books', count: 1 },
      { slug: 'notes', count: 1 },
    ]);
  });

  it('preserves post order across neighbours, tags and authors', () => {
    const list = [
      post('new', '2026-03-01'),
      post('mid', '2026-02-01'),
      post('old', '2026-01-01'),
    ].map((post) => ({
      ...post,
      front: { ...post.front, tags: post.id === 'mid' ? ['books'] : ['notes', 'essay'] },
      shell: { ...post.shell, authors: post.id === 'mid' ? ['bea'] : ['ada', 'ada'] },
    }));
    const index = indexPublicPosts(list);
    expect(index.neighbours('mid')).toEqual({ previous: list[2], next: list[0] });
    expect(index.neighbours('new').next).toBeUndefined();
    expect(index.neighbours('hidden')).toEqual({ previous: undefined, next: undefined });
    expect(index.tags()).toEqual([
      { slug: 'essay', count: 2, posts: [list[0], list[2]] },
      { slug: 'notes', count: 2, posts: [list[0], list[2]] },
      { slug: 'books', count: 1, posts: [list[1]] },
    ]);
    expect(index.authorPosts('ada')).toEqual([list[0], list[2]]);
    expect(index.authorPosts('unused')).toEqual([]);
  });
});

describe('the consent notice', () => {
  it('fills in the site and contact, escapes HTML and keeps links and emphasis', () => {
    expect(
      consentNoticeHtmlFrom(
        'From {site}. Write to {contact}.\n\nSee [the policy](/privacy/) <b>now</b>, _please_.',
        'Ana & Co',
        'ana@example.com',
      ),
    ).toBe(
      '<p>From Ana &amp; Co. Write to ana@example.com.</p><p>See <a href="/privacy/">the policy</a> &lt;b&gt;now&lt;/b&gt;, <em>please</em>.</p>',
    );
    expect(consentNoticeHtmlFrom('Write to {contact}.', 'S', '')).toBe(
      '<p>Write to the site owner.</p>',
    );
  });

  it('allows only https and site-relative links', () => {
    expect(inlineMarkdown('[x](javascript:alert(1))')).toBe('[x](javascript:alert(1))');
  });
});

describe("the subscribe box's words (CP-0010)", () => {
  it('fills in the site, defaults the heading and keeps links and emphasis in the text', () => {
    expect(subscribeWordsFrom({ heading: '', text: '' }, 'Tidewater')).toEqual({
      heading: 'Subscribe to Tidewater',
      textHtml: '',
    });
    expect(
      subscribeWordsFrom(
        { heading: 'Letters from {site}', text: 'Every _Friday_, [free](/about/) & short.' },
        'Tidewater',
      ),
    ).toEqual({
      heading: 'Letters from Tidewater',
      textHtml: 'Every <em>Friday</em>, <a href="/about/">free</a> &amp; short.',
    });
  });
});

describe("an author's initials (CP-0011)", () => {
  it('takes the first letters of the first and last words, as whole graphemes', () => {
    expect(initialsOf('Ada Writer', 'en')).toBe('AW');
    expect(initialsOf('José da Silva', 'pt')).toBe('JS');
    expect(initialsOf('  cleo  ', 'en')).toBe('C');
    expect(initialsOf('गिरीश कुमार', 'hi')).toBe('गिकु');
    expect(initialsOf('', 'en')).toBe('?');
  });
});

describe('the privacy page on reading the site', () => {
  it('says pages run no scripts only while that is true', () => {
    expect(readingNotes(false, false)).toEqual([
      'Pages set no cookies, run no scripts and load nothing from other sites.',
    ]);
    const [on, ...rest] = readingNotes(true, false);
    expect(on).toContain('Some use small scripts from this site');
    expect(rest).toEqual([]);
  });

  it('warns of code a reader can start', () => {
    const notes = readingNotes(true, true);
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain('could still send out your IP address and anything you type');
  });
});
