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

/** The home page of a look (CP-0023) on a site without layout.json. */
const LOOK_SECTIONS: HomeSection[] = [
  { type: 'intro', note: '' },
  { type: 'featured', post: 'latest', style: 'stacked' },
  {
    type: 'posts',
    from: 'latest',
    style: 'cards',
    count: 12,
    heading: 'More posts',
    more: true,
  },
  { type: 'subscribe', heading: '', text: '' },
];

/** The sections a site without layout.json shows. */
export const defaultSections = (
  homeLayout: 'list' | 'cards' | 'minimal',
  look: boolean,
): HomeSection[] => (look ? LOOK_SECTIONS : legacySections(homeLayout));

/** How many posts without a cover the search for the first image passes: about a row of cards. */
const COVERLESS = 3;

/** The first picture of a home page: the section it stands in, and its post among the section's. */
export interface FirstImage {
  section: number;
  post: number;
}

/**
 * The one cover that loads eagerly, or null. A post without a cover draws no image, so it is passed
 * over; after a few of those the next cover is likely below the first screen, and nothing is eager.
 * `drawsCovers` says whether a list of posts shows their covers large enough to count.
 */
export function firstImage<P>(
  sections: readonly ResolvedSection<P>[],
  hasCover: (post: P) => boolean,
  drawsCovers: (list: { style: (typeof POSTS_STYLES)[number] }) => boolean,
): FirstImage | null {
  const drawn = sections.flatMap((s, section) =>
    s.type === 'featured'
      ? [{ section, post: 0, cover: hasCover(s.post) }]
      : s.type === 'posts' && drawsCovers(s)
        ? s.posts.map((p, post) => ({ section, post, cover: hasCover(p) }))
        : [],
  );
  const first = drawn.slice(0, COVERLESS + 1).find((d) => d.cover);
  return first === undefined ? null : { section: first.section, post: first.post };
}

/**
 * How the page around the sections is drawn: only the first image loads eagerly, the page takes
 * the wide column once a section lays posts out across it, and without an intro the site's title
 * is a hidden h1.
 */
export function homeShape<P>(
  sections: readonly ResolvedSection<P>[],
  hasCover: (post: P) => boolean,
): {
  /** The section and the post in it whose cover loads eagerly, or null. */
  firstImage: FirstImage | null;
  wide: boolean;
  hasIntro: boolean;
} {
  return {
    firstImage: firstImage(sections, hasCover, ({ style }) => style === 'cards'),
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
