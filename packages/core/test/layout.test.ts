// layout.json, its presets and the sections' posts (CP-0009, D39; §7.5; Build tab, Home page).
import { describe, expect, it } from 'vitest';
import { applyLayoutPreset } from '../src/cms/browser/status.js';
import { legacySections } from '../src/layout/home.js';
import { homeSections, PRESET_NAMES, presetSections } from '../src/layout/presets.js';
import { resolveHome, tagsByUse, type LayoutPost } from '../src/layout/resolve.js';
import { designSchema, layoutSchema, type HomeSection } from '../src/settings/schemas.js';

const messages = (input: unknown) => {
  const parsed = layoutSchema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const sections = (home: unknown[]): HomeSection[] => layoutSchema.parse({ home }).home;

describe('layout.json (§7.5)', () => {
  it('is optional, and an empty file has no sections', () => {
    expect(layoutSchema.parse(undefined)).toEqual({ home: [] });
    expect(layoutSchema.parse({})).toEqual({ home: [] });
  });

  it('fills each section’s defaults', () => {
    expect(sections([{ type: 'posts' }, { type: 'featured' }, { type: 'intro' }])).toEqual([
      { type: 'posts', from: 'latest', style: 'list', count: 10, heading: '', more: true },
      { type: 'featured', post: 'latest', style: 'side' },
      { type: 'intro', note: '' },
    ]);
  });

  it('reads the example from the proposal', () => {
    expect(
      messages({
        home: [
          { type: 'intro', note: 'Decoding minds, building intelligence.' },
          { type: 'featured', post: 'latest', style: 'side' },
          { type: 'posts', from: 'tag:core-glx', style: 'compact', count: 4, more: true },
          { type: 'posts', from: 'tag:research-glrx', style: 'compact', count: 4, more: true },
          { type: 'subscribe' },
          { type: 'posts', from: 'latest', style: 'cards', count: 9, more: true },
        ],
      }),
    ).toEqual([]);
  });

  it('names the field and the expected form of a mistake', () => {
    expect(messages({ home: [{ type: 'banner' }] })).toEqual([
      'home.0.type: expected a type: intro, featured, posts, subscribe, tags or text',
    ]);
    expect(messages({ home: [{ type: 'posts', from: 'tag:Core GLX', count: 0 }] })).toEqual([
      'home.0.from: expected latest, or tag: and a tag such as tag:essays',
      'home.0.count: expected a whole number from 1 to 40',
    ]);
    expect(messages({ home: [{ type: 'featured', post: 'my-post', style: 'hero' }] })).toEqual([
      'home.0.post: expected latest, tag: and a tag such as tag:essays, or a post ID',
      'home.0.style: expected side, stacked or overlay',
    ]);
    expect(messages({ home: [{ type: 'text' }] })).toEqual(['home.0.note: expected text']);
  });

  it('caps the home page at 40 posts, featured ones included (§10.4)', () => {
    expect(messages({ home: [{ type: 'featured' }, { type: 'posts', count: 39 }] })).toEqual([]);
    expect(
      messages({
        home: [{ type: 'featured' }, { type: 'posts', count: 20 }, { type: 'posts', count: 20 }],
      }),
    ).toEqual([
      'home: the sections show 41 posts in all; at most 40, so the home page stays within its size budget. Lower a count, or remove a section',
    ]);
  });
});

describe('presets', () => {
  it.each(PRESET_NAMES)('%s is a valid layout within the cap', (name) => {
    expect(messages({ home: presetSections(name, ['a', 'b', 'c', 'd']) })).toEqual([]);
  });

  it('gives Sections a row for each of the three most-used tags, or the latest posts', () => {
    const rows = (tags: string[]) =>
      sections(presetSections('sections', tags))
        .filter((s) => s.type === 'posts')
        .map((s) => s.from);
    expect(rows(['a', 'b', 'c', 'd'])).toEqual(['tag:a', 'tag:b', 'tag:c']);
    expect(rows([])).toEqual(['latest']);
  });

  it('keeps a site without layout.json on its homeLayout page', () => {
    const design = designSchema.parse({ homeLayout: 'cards' });
    expect(homeSections({ design, layout: layoutSchema.parse({}) })).toEqual(
      sections(legacySections('cards')),
    );
    expect(sections(legacySections('cards'))).toEqual([
      { type: 'intro', note: '' },
      { type: 'subscribe', heading: '', text: '' },
      { type: 'posts', from: 'latest', style: 'cards', count: 10, heading: '', more: true },
    ]);
    const layout = layoutSchema.parse({ home: [{ type: 'text', note: 'Hi' }] });
    expect(homeSections({ design, layout })).toEqual(layout.home);
  });
});

describe('the posts each section shows', () => {
  const post = (id: string, ...tags: string[]): LayoutPost => ({ id, tags });
  const id26 = (c: string) => c.repeat(26);
  const posts = [
    post('p1', 'core'),
    post('p2', 'research'),
    post('p3', 'core'),
    post(id26('x'), 'core', 'research'),
    post('p5'),
  ];
  const ids = (home: unknown[]) =>
    resolveHome(sections(home), posts).sections.map((s) =>
      s.type === 'featured' ? s.post.id : s.type === 'posts' ? s.posts.map((p) => p.id) : s.type,
    );

  it('shows each post once, in order down the page', () => {
    expect(
      ids([
        { type: 'intro' },
        { type: 'featured' },
        { type: 'posts', from: 'tag:core', count: 2 },
        { type: 'posts', count: 10 },
      ]),
    ).toEqual(['intro', 'p1', ['p3', id26('x')], ['p2', 'p5']]);
  });

  it('features the latest with a tag, or a chosen post even when shown above', () => {
    expect(ids([{ type: 'featured', post: 'tag:research' }])).toEqual(['p2']);
    expect(
      ids([
        { type: 'posts', count: 5 },
        { type: 'featured', post: id26('x') },
      ]),
    ).toEqual([['p1', 'p2', 'p3', id26('x'), 'p5'], id26('x')]);
  });

  it('resolves a saved page of every section type, with an old featured post and a tag that is gone', () => {
    // 150 posts, so the featured one is outside the 100 newest that Settings → Layout lists by name.
    const many = Array.from({ length: 150 }, (_, i) =>
      post(String(i).padStart(3, '0').padStart(26, 'p'), i % 2 === 0 ? 'core' : 'research'),
    );
    const old = many[140]?.id ?? '';
    const saved = JSON.stringify({
      home: [
        { type: 'intro', note: 'Hello' },
        { type: 'featured', post: old, style: 'side' },
        { type: 'posts', from: 'tag:gone', count: 3 },
        { type: 'posts', from: 'tag:core', count: 2, style: 'cards' },
        { type: 'subscribe' },
        { type: 'tags', tags: ['research', 'gone'] },
        { type: 'text', note: 'Bye' },
      ],
    });
    const home = resolveHome(layoutSchema.parse(JSON.parse(saved)).home, many);
    expect(home.sections).toMatchObject([
      { type: 'intro', note: 'Hello' },
      { type: 'featured', style: 'side', label: 'Featured post', post: { id: old } },
      { type: 'posts', style: 'cards', posts: [{ id: many[0]?.id }, { id: many[2]?.id }] },
      { type: 'subscribe' },
      { type: 'tags', tags: [{ slug: 'research', count: 75 }] },
      { type: 'text', note: 'Bye' },
    ]);
    expect(home.sections).toHaveLength(6);
    expect(home.warnings).toHaveLength(2);
  });

  it('labels a featured post by why it’s there', () => {
    const labels = (home: unknown[]) =>
      resolveHome(sections(home), posts, (slug) =>
        slug === 'research' ? 'Research' : slug,
      ).sections.flatMap((s) => (s.type === 'featured' ? [s.label] : []));
    expect(labels([{ type: 'featured' }])).toEqual(['Latest post']);
    expect(labels([{ type: 'featured', post: 'tag:research' }])).toEqual(['Latest in Research']);
    // The newest post overall is still the latest in its series.
    expect(labels([{ type: 'featured', post: 'tag:core' }])).toEqual(['Latest in core']);
    expect(labels([{ type: 'featured', post: id26('x') }])).toEqual(['Featured post']);
    // A section above already showed the newest, so this one isn't the latest.
    expect(labels([{ type: 'posts', count: 1 }, { type: 'featured' }])).toEqual(['Featured post']);
  });

  it('heads a tag’s posts with its title and links to its page', () => {
    const [section] = resolveHome(
      sections([{ type: 'posts', from: 'tag:core', count: 1 }]),
      posts,
      (slug) => (slug === 'core' ? 'Core [GLX]' : slug),
    ).sections;
    expect(section).toMatchObject({
      heading: 'Core [GLX]',
      more: { href: '/tags/core/', label: 'All posts in Core [GLX]' },
    });
    const [latest] = resolveHome(sections([{ type: 'posts', more: true }]), posts).sections;
    expect(latest).toMatchObject({ heading: '', more: { href: '/archive/', label: 'All posts' } });
  });

  it('warns about a post or tag that isn’t there, and leaves the section out or falls back', () => {
    const result = resolveHome(
      sections([
        { type: 'featured', post: id26('z') },
        { type: 'posts', from: 'tag:gone' },
        { type: 'tags', tags: ['core', 'gone'] },
      ]),
      posts,
    );
    expect(result.sections.map((s) => s.type)).toEqual(['featured', 'tags']);
    expect(result.warnings).toEqual([
      `src/settings/layout.json → home.0.post: no live public post has the ID ${id26('z')}, so the section shows the latest post. Choose another post`,
      'src/settings/layout.json → home.1.from: no live public post is tagged gone, so the section is left out',
      "src/settings/layout.json → home.2.tags: no live public post is tagged gone, so it isn't listed",
    ]);
  });

  it('leaves out, without a warning, a section whose posts were all shown above', () => {
    const result = resolveHome(
      sections([
        { type: 'posts', count: 5 },
        { type: 'posts', from: 'tag:core' },
        { type: 'featured', post: 'tag:core' },
      ]),
      posts,
    );
    expect(result.sections).toHaveLength(1);
    expect(result.warnings).toEqual([]);
  });

  it('lists every tag by use, or the chosen ones in their order', () => {
    const all = resolveHome(sections([{ type: 'tags' }]), posts).sections[0];
    expect(all).toMatchObject({
      heading: 'Tags',
      tags: [
        { slug: 'core', title: 'core', count: 3 },
        { slug: 'research', title: 'research', count: 2 },
      ],
    });
    expect(tagsByUse(posts)).toEqual(['core', 'research']);
    const chosen = resolveHome(sections([{ type: 'tags', tags: ['research', 'core'] }]), posts);
    expect(chosen.sections[0]).toMatchObject({ tags: [{ slug: 'research' }, { slug: 'core' }] });
  });
});

describe('Start from a preset (the editor’s save hook)', () => {
  // A stand-in for the Immutable Map Sveltia passes, with the methods the hook uses.
  class FakeMap {
    constructor(readonly values: Record<string, unknown>) {}
    get(key: string) {
      return this.values[key];
    }
    has(key: string) {
      return key in this.values;
    }
    set(key: string, value: unknown) {
      return new FakeMap({ ...this.values, [key]: value });
    }
    delete(key: string) {
      return new FakeMap(
        Object.fromEntries(Object.entries(this.values).filter(([k]) => k !== key)),
      );
    }
  }
  const hook = applyLayoutPreset({ journal: [{ type: 'intro' }] });
  const entry = (path: string, data: Record<string, unknown>) =>
    new FakeMap({ path, data: new FakeMap(data) });

  it('replaces the sections with the preset’s, and never saves the choice', () => {
    const result = hook({
      entry: entry('site/src/settings/layout.json', {
        preset: 'journal',
        home: [{ type: 'text' }],
      }),
    }) as unknown as FakeMap;
    expect(result.values).toEqual({ home: [{ type: 'intro' }] });
  });

  it('leaves the sections alone with no choice, and other files untouched', () => {
    const none = hook({ entry: entry('src/settings/layout.json', { preset: '', home: [] }) });
    expect((none as unknown as FakeMap).values).toEqual({ home: [] });
    expect(hook({ entry: entry('src/settings/layout.json', { home: [] }) })).toBeUndefined();
    expect(hook({ entry: entry('src/settings/site.json', { preset: 'journal' }) })).toBeUndefined();
  });
});
