// Which posts each home section shows (CP-0009, D39; Build tab, Home page). Pure, so the build, its
// warnings and the tests share it. A post shows once: a later section skips posts an earlier one
// already showed, except a post the writer chose by its ID.
import type { HomeSection } from '../settings/schemas.js';

export interface LayoutPost {
  id: string;
  tags: readonly string[];
}

interface MoreLink {
  href: string;
  label: string;
}

export type ResolvedSection<P> =
  | { type: 'intro'; note: string }
  | {
      type: 'featured';
      style: 'side' | 'stacked' | 'overlay';
      post: P;
      /** Why the post is there: Latest post, Latest in <tag>, or Featured post. */
      label: string;
    }
  | {
      type: 'posts';
      style: 'list' | 'cards' | 'compact' | 'minimal';
      heading: string;
      posts: P[];
      more: MoreLink | null;
    }
  | { type: 'subscribe'; heading: string; text: string }
  | { type: 'tags'; heading: string; tags: { slug: string; title: string; count: number }[] }
  | { type: 'text'; note: string };

export interface ResolvedHome<P> {
  sections: ResolvedSection<P>[];
  /** Plain-language warnings, each naming layout.json and the field. */
  warnings: string[];
}

const FILE = 'src/settings/layout.json';
const tagOf = (from: string): string | null => (from.startsWith('tag:') ? from.slice(4) : null);

/**
 * @param posts the live public posts, newest first
 * @param tagTitle a tag's display name: its entry's title, or the slug
 */
export function resolveHome<P extends LayoutPost>(
  home: readonly HomeSection[],
  posts: readonly P[],
  tagTitle: (slug: string) => string = (slug) => slug,
): ResolvedHome<P> {
  const shown = new Set<string>();
  const warnings: string[] = [];
  const sections: ResolvedSection<P>[] = [];
  const unshown = (tag: string | null) =>
    posts.filter((p) => !shown.has(p.id) && (tag === null || p.tags.includes(tag)));
  const counts = new Map<string, number>();
  for (const post of posts)
    for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);

  home.forEach((section, index) => {
    const at = `${FILE} → home.${String(index)}`;
    switch (section.type) {
      case 'intro':
      case 'text':
        sections.push({ type: section.type, note: section.note });
        return;
      case 'subscribe':
        sections.push({ type: 'subscribe', heading: section.heading, text: section.text });
        return;
      case 'featured': {
        let post: P | undefined;
        if (section.post !== 'latest' && tagOf(section.post) === null) {
          post = posts.find((p) => p.id === section.post);
          if (post === undefined) {
            warnings.push(
              `${at}.post: no live public post has the ID ${section.post}, so the section shows the latest post. Choose another post`,
            );
          }
        }
        const tag = tagOf(section.post);
        post ??= unshown(tag)[0];
        if (post === undefined) {
          // A tag whose posts were all shown above leaves the section out without a warning.
          if (tag !== null && !counts.has(tag)) {
            warnings.push(
              `${at}.post: no live public post is tagged ${tag}, so the section is left out`,
            );
          }
          return;
        }
        shown.add(post.id);
        // The newest post, or the newest with the tag, says so; any other is simply featured.
        const newest = tag === null ? posts[0] : posts.find((p) => p.tags.includes(tag));
        const label =
          post.id !== newest?.id
            ? 'Featured post'
            : tag === null
              ? 'Latest post'
              : `Latest in ${tagTitle(tag)}`;
        sections.push({ type: 'featured', style: section.style, post, label });
        return;
      }
      case 'posts': {
        const tag = tagOf(section.from);
        const chosen = unshown(tag).slice(0, section.count);
        if (chosen.length === 0) {
          if (tag !== null && !counts.has(tag)) {
            warnings.push(
              `${at}.from: no live public post is tagged ${tag}, so the section is left out`,
            );
          }
          return;
        }
        for (const post of chosen) shown.add(post.id);
        const title = tag === null ? '' : tagTitle(tag);
        sections.push({
          type: 'posts',
          style: section.style,
          heading: section.heading || title,
          posts: chosen,
          more: !section.more
            ? null
            : tag === null
              ? { href: '/archive/', label: 'All posts' }
              : { href: `/tags/${tag}/`, label: `All posts in ${title}` },
        });
        return;
      }
      case 'tags': {
        // By count and then by name, as the /tags/ page lists them (tagCounts).
        const all = [...counts].sort(
          (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
        );
        const listed =
          section.tags.length === 0
            ? all
            : section.tags.flatMap((slug) => {
                const count = counts.get(slug);
                if (count === undefined) {
                  warnings.push(
                    `${at}.tags: no live public post is tagged ${slug}, so it isn't listed`,
                  );
                  return [];
                }
                return [[slug, count] as [string, number]];
              });
        if (listed.length === 0) return;
        sections.push({
          type: 'tags',
          heading: section.heading || 'Tags',
          tags: listed.map(([slug, count]) => ({ slug, title: tagTitle(slug), count })),
        });
        return;
      }
    }
  });
  return { sections, warnings };
}

/** Every tag of the posts, most-used first, then by name. */
export function tagsByUse(posts: readonly LayoutPost[]): string[] {
  const counts = new Map<string, number>();
  for (const post of posts)
    for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([slug]) => slug);
}
