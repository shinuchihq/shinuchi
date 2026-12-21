// Slugs (Interfaces tab, Content schemas) and the reserved first path segments (§8.1).

/** A slug without its anchors, for patterns built on it: the CMS's, and layout.json's tag: sources. */
export const SLUG_RULE = '[a-z0-9]+(-[a-z0-9]+)*';
export const SLUG = new RegExp(`^${SLUG_RULE}$`);
export const SLUG_MAX = 80;
/** The longest tag a post can carry (Interfaces tab, Post front matter). */
export const TAG_MAX = 40;
/** A post's id: 26 lowercase letters and digits, as the CMS writes it. */
export const POST_ID = /^[0-9a-z]{26}$/;

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'oauth',
  '_shell',
  '_astro',
  'archive',
  'tags',
  'authors',
  'subscribe',
  'unsubscribed',
  'privacy',
  'feed',
  'rss',
  'sitemap',
  'og',
  'media',
  'files',
  'search',
  'p',
  'page',
  // The not-found page, which core injects at /404 (CP-0015).
  '404',
]);

/**
 * A tag's name as readers see it: its entry's title (CP-0009), or the slug with spaces for hyphens.
 * The slug's own lowercase stays, since capitals guessed from a slug get acronyms wrong.
 */
export function tagName(slug: string, title?: string): string {
  return title ?? slug.replace(/-/g, ' ');
}

export function isSlug(value: string): boolean {
  return value.length <= SLUG_MAX && SLUG.test(value);
}

export function isReserved(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}
