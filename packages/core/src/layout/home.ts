// The home page's rules that index.astro and the CMS preview share (CP-0009, D39; Build tab, Home
// page; Writer and CMS tab, Preview pane). Pure and free of Zod, so the preview's bundle holds them
// too: settings/schemas.ts checks layout.json against these limits, and both pages draw from them.
import { inlineMarkdown } from '../content/reader.js';
import type { HomeSection } from '../settings/schemas.js';
import type { ResolvedSection } from './resolve.js';

export const FEATURED_STYLES = ['side', 'stacked', 'overlay'] as const;
export const POSTS_STYLES = ['list', 'cards', 'compact', 'minimal'] as const;
/** The most posts a home page shows, featured ones included, so it stays inside 30 KB (§10.4). */
export const HOME_POST_CAP = 40;

/** How many posts the sections ask for: a featured section shows one. */
export const postsAskedFor = (home: readonly { type: string; count?: number }[]): number =>
  home.reduce(
    (n, s) => n + (s.type === 'featured' ? 1 : s.type === 'posts' ? (s.count ?? 0) : 0),
    0,
  );

/**
 * Today's home page for each homeLayout, which a site without layout.json keeps exactly: the title
 * and tagline, the subscribe box, then the 10 newest posts and a link to the archive.
 */
export function legacySections(homeLayout: 'list' | 'cards' | 'minimal'): HomeSection[] {
  return [
    { type: 'intro', note: '' },
    { type: 'subscribe', heading: '', text: '' },
    { type: 'posts', from: 'latest', style: homeLayout, count: 10, heading: '', more: true },
  ];
}

/** How many posts without a cover the search for the first image passes: about a row of cards. */
const COVERLESS = 3;

/**
 * How the page around the sections is drawn: only the first image loads eagerly, the page takes
 * the wide column once a section lays posts out across it, and without an intro the site's title
 * is a hidden h1. The first image is the first cover, since a post without one draws no image. After
 * a few posts with none, the next cover is likely below the first screen, so nothing is eager.
 */
export function homeShape<P>(
  sections: readonly ResolvedSection<P>[],
  hasCover: (post: P) => boolean,
): {
  /** The section and the post in it whose cover loads eagerly, or null. */
  firstImage: { section: number; post: number } | null;
  wide: boolean;
  hasIntro: boolean;
} {
  const drawn = sections.flatMap((s, section) =>
    s.type === 'featured'
      ? [{ section, post: 0, cover: hasCover(s.post) }]
      : s.type === 'posts' && s.style === 'cards'
        ? s.posts.map((p, post) => ({ section, post, cover: hasCover(p) }))
        : [],
  );
  const first = drawn.slice(0, COVERLESS + 1).find((d) => d.cover);
  return {
    firstImage: first === undefined ? null : { section: first.section, post: first.post },
    wide: sections.some(
      (s) =>
        s.type === 'featured' ||
        (s.type === 'posts' && s.style !== 'list' && s.style !== 'minimal'),
    ),
    hasIntro: sections.some((s) => s.type === 'intro'),
  };
}

/** An intro's or a text section's note: a paragraph for each blank-line break, inline Markdown. */
export function noteHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${inlineMarkdown(paragraph.trim())}</p>`)
    .join('');
}
