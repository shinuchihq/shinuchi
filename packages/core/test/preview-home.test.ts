// The home page in the CMS preview (CP-0009, phase 3; Writer and CMS tab, Preview pane). Its markup
// is checked against each preset's built page in scripts/check-layouts.mjs; this checks the defaults
// it fills before a save, and its notes.
import { describe, expect, it } from 'vitest';
import { renderHomePreview, withDefaults, type HomePreviewPost } from '../src/cms/preview/home.js';
import type { PreviewData } from '../src/cms/preview/types.js';
import { homeSection } from '../src/settings/schemas.js';

describe('the preview fills the defaults layout.json’s schema fills', () => {
  const inputs: Record<string, unknown>[] = [
    { type: 'intro' },
    { type: 'intro', note: 'Hello' },
    { type: 'featured' },
    { type: 'featured', post: 'tag:a', style: 'overlay' },
    { type: 'posts' },
    { type: 'posts', from: 'tag:a', style: 'compact', count: 4, heading: 'A', more: false },
    { type: 'subscribe' },
    { type: 'subscribe', heading: 'Join', text: 'Weekly.' },
    { type: 'tags' },
    { type: 'tags', heading: 'Topics', tags: ['a', 'b'] },
    { type: 'text', note: 'Start here.' },
  ];
  it.each(inputs)('%o', (input) => {
    expect(withDefaults(input)).toEqual(homeSection.parse(input));
  });

  it('knows no other type', () => {
    expect(withDefaults({ type: 'banner' })).toBeNull();
  });
});

describe('the preview’s notes', () => {
  const post = (n: number, ...tags: string[]): HomePreviewPost => ({
    id: `p${String(n)}`,
    url: `/p${String(n)}/`,
    title: `Post ${String(n)}`,
    description: 'D',
    date: '2026-11-01T00:00:00Z',
    readingMinutes: 1,
    tags,
    authors: ['Ada'],
  });
  const preview = {
    language: 'en',
    timezone: 'UTC',
    newsletter: false,
    consentNoticeHtml: '',
    subscribe: { heading: 'Subscribe to My site', textHtml: '' },
    tagTitles: { a: 'Series A' },
    home: { title: 'My site', tagline: 'T', homeLayout: 'list', posts: [post(1, 'a'), post(2)] },
    frame: { skip: '', header: '<header></header>', main: '<main>', footer: '' },
  } as unknown as PreviewData;
  const messages = (home: unknown[]) =>
    renderHomePreview({ home }, preview).notes.map((n) => `${n.level}: ${n.message}`);

  it('shows the homeLayout page while there are no sections, and says so', () => {
    const out = renderHomePreview({}, preview);
    expect(out.main).toContain('<h1 class="shell-home-title">My site</h1>');
    expect(out.main).toContain('class="shell-list shell-list-list"');
    expect(out.notes.map((n) => n.level)).toEqual(['info', 'info']);
    expect(out.page).toBe(`<header></header><main>${out.main}</main>`);
  });

  it('names a missing tag by the section’s place, and an unknown type or too many posts as errors', () => {
    expect(messages([{ type: 'posts', from: 'tag:gone' }, { type: 'banner' }])).toEqual([
      'error: section 2: expected a type: intro, featured, posts, subscribe, tags or text',
      'info: the posts shown are the ones published at the last rebuild',
      'warning: section 1: no live public post is tagged gone, so the section is left out',
    ]);
    expect(messages([{ type: 'featured' }, { type: 'posts', count: 40 }])[0]).toBe(
      'error: the sections show 41 posts in all; at most 40, so the home page stays within its size budget. Lower a count, or remove a section',
    );
  });

  it('draws a chosen preset at once, over a note that Save applies it', () => {
    const withPresets = {
      ...preview,
      home: { ...preview.home, presets: { index: [{ type: 'posts', style: 'minimal' }] } },
    } as PreviewData;
    const out = renderHomePreview({ preset: 'index', home: [{ type: 'intro' }] }, withPresets);
    expect(out.main).toContain('class="shell-list shell-list-minimal"');
    expect(out.main).not.toContain('shell-section-intro');
    expect(out.notes[0]).toEqual({
      level: 'info',
      message: 'previewing the Index preset. Save to use it; it replaces the sections below',
    });
    // No choice, or a name that isn't a preset, draws the sections.
    for (const preset of ['', 'banner', undefined]) {
      const drawn = renderHomePreview({ preset, home: [{ type: 'intro' }] }, withPresets);
      expect(drawn.main).toContain('shell-section-intro');
      expect(drawn.notes.some((n) => n.message.startsWith('previewing'))).toBe(false);
    }
  });

  it('labels the featured post, names its section by the label, and uses the description without a subtitle', () => {
    const out = renderHomePreview({ home: [{ type: 'featured' }] }, preview);
    expect(out.main).toContain(
      '<section class="shell-section shell-section-featured" aria-labelledby="shell-section-0">',
    );
    expect(out.main).toContain(
      '<p class="shell-featured-label" id="shell-section-0">Latest post</p>',
    );
    expect(out.main).toContain('<p class="shell-featured-description">D</p>');
  });

  it('heads a tag’s section with its title', () => {
    const out = renderHomePreview({ home: [{ type: 'posts', from: 'tag:a' }] }, preview);
    expect(out.main).toContain(
      '<h2 class="shell-section-heading" id="shell-section-0">Series A</h2>',
    );
    expect(out.main).toContain('<a href="/tags/a/">All posts in Series A</a>');
  });
});
