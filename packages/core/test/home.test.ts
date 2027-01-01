// The home page's rules that index.astro and the CMS preview share (CP-0009; Build tab, Home page;
// Writer and CMS tab, Preview pane). Pure and free of Zod, so the preview's bundle can hold them.
import { describe, expect, it } from 'vitest';
import {
  FEATURED_STYLES,
  firstImage,
  HOME_POST_CAP,
  homeShape,
  legacySections,
  noteHtml,
  POSTS_STYLES,
  postsAskedFor,
} from '../src/layout/home.js';
import type { ResolvedSection } from '../src/layout/resolve.js';
import { homeSection, layoutSchema } from '../src/settings/schemas.js';

describe('the sections a site without layout.json shows', () => {
  it.each(['list', 'cards', 'minimal'] as const)('%s: as the schema fills them', (homeLayout) => {
    const minimal = [
      { type: 'intro' },
      { type: 'subscribe' },
      { type: 'posts', style: homeLayout, count: 10 },
    ];
    expect(legacySections(homeLayout)).toEqual(layoutSchema.parse({ home: minimal }).home);
  });
});

describe('the schema’s limits', () => {
  it('are the ones layout.json is checked against', () => {
    const at = (input: unknown) => homeSection.safeParse(input).success;
    for (const style of FEATURED_STYLES) expect(at({ type: 'featured', style })).toBe(true);
    for (const style of POSTS_STYLES) expect(at({ type: 'posts', style })).toBe(true);
    expect(at({ type: 'posts', count: HOME_POST_CAP })).toBe(true);
    expect(at({ type: 'posts', count: HOME_POST_CAP + 1 })).toBe(false);
    const asked = [{ type: 'featured' }, { type: 'posts', count: HOME_POST_CAP - 1 }];
    expect(postsAskedFor(asked)).toBe(HOME_POST_CAP);
    expect(layoutSchema.safeParse({ home: asked }).success).toBe(true);
    expect(layoutSchema.safeParse({ home: [...asked, { type: 'featured' }] }).success).toBe(false);
  });
});

describe('the page’s shape', () => {
  // A post named with a capital C has a cover.
  type S = ResolvedSection<{ id: string }>;
  const intro: S = { type: 'intro', note: '' };
  const posts = (style: 'list' | 'cards' | 'compact' | 'minimal', ids = ''): S => ({
    type: 'posts',
    style,
    heading: '',
    posts: Array.from(ids, (id) => ({ id })),
    more: null,
  });
  const featured = (id: string): S => ({
    type: 'featured',
    style: 'side',
    post: { id },
    label: 'Latest post',
  });
  const at = (section: number, post: number) => ({ section, post });

  it.each<[string, S[], ReturnType<typeof homeShape>]>([
    ['a list', [intro, posts('list', 'C')], { firstImage: null, wide: false, hasIntro: true }],
    ['a minimal list', [posts('minimal')], { firstImage: null, wide: false, hasIntro: false }],
    ['compact rows', [posts('compact', 'C')], { firstImage: null, wide: true, hasIntro: false }],
    [
      'cards after a list',
      [posts('list', 'C'), posts('cards', 'C')],
      { firstImage: at(1, 0), wide: true, hasIntro: false },
    ],
    [
      'a featured post',
      [intro, featured('C'), posts('cards', 'C')],
      { firstImage: at(1, 0), wide: true, hasIntro: true },
    ],
    [
      'cards whose first post has no cover',
      [posts('cards', 'abCC')],
      { firstImage: at(0, 2), wide: true, hasIntro: false },
    ],
    [
      'a featured post without a cover, then cards',
      [featured('a'), posts('cards', 'bC')],
      { firstImage: at(1, 1), wide: true, hasIntro: false },
    ],
    [
      'a cover far down the page',
      [posts('cards', 'abcdC')],
      { firstImage: null, wide: true, hasIntro: false },
    ],
    ['nothing', [], { firstImage: null, wide: false, hasIntro: false }],
  ])('%s', (_, sections, shape) => {
    expect(homeShape(sections, (post) => post.id === 'C')).toEqual(shape);
  });

  it.each<[string, S[], ReturnType<typeof firstImage>]>([
    ['any list', [intro, posts('list', 'C')], at(1, 0)],
    ['a lead without a cover', [featured('a'), posts('minimal', 'bC')], at(1, 1)],
    ['three posts without one', [featured('a'), posts('list', 'bcCC')], at(1, 2)],
    ['four posts without one', [featured('a'), posts('list', 'bcdC')], null],
  ])('under a look, where every list shows covers: %s', (_, sections, first) => {
    expect(
      firstImage(
        sections,
        (post) => post.id === 'C',
        () => true,
      ),
    ).toEqual(first);
  });
});

describe('a section’s note', () => {
  it('is a paragraph for each blank-line break, with inline Markdown', () => {
    expect(noteHtml('Hello *there*.\n\n\nSecond  \n')).toBe(
      '<p>Hello <em>there</em>.</p><p>Second</p>',
    );
    expect(noteHtml('a < b & c')).toBe('<p>a &lt; b &amp; c</p>');
  });
});
