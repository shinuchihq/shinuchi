// Pure helpers for the reader pages (Build tab, Pages), kept free of Astro's virtual modules so they
// can be tested directly; internal.ts binds them to the site's settings.
import type { PostSummary } from '../types.js';

/** The fields of a post these helpers read. */
export interface ReaderPost {
  id: string;
  front: { tags: string[]; visibility: 'public' | 'unlisted'; email: { send: boolean } };
  shell: { date: Date };
}

/** Links and emphasis in short settings text, such as the footer note (Interfaces tab, site.json → footerNote). */
export function inlineMarkdown(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped
    .replace(/\[([^\]]+)\]\(((?:https:\/\/|\/)[^\s)]*)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|\W)_([^_]+)_(?=\W|$)/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br>');
}

/**
 * What /privacy/ says about reading the site. Post blocks load small scripts of the site's own; a
 * frame runs a file's own code once a reader starts it, and some browsers leave it ways out (§19).
 */
export function readingNotes(blocks: boolean, frames: boolean): string[] {
  return [
    blocks
      ? 'Pages set no cookies and load nothing from other sites. Most run no scripts. Some use small scripts from this site, for things like sliders and copy buttons.'
      : 'Pages set no cookies, run no scripts and load nothing from other sites.',
    ...(frames
      ? [
          'Some posts have an interactive part that runs its own code after you press Start. It is sealed off from the rest of the site, but in some browsers it could still send out your IP address and anything you type into it.',
        ]
      : []),
  ];
}

/** The consent notice with {site} and {contact} filled in, as HTML paragraphs. */
export function consentNoticeHtmlFrom(notice: string, siteTitle: string, contact: string): string {
  const text = notice
    .replaceAll('{site}', siteTitle)
    .replaceAll('{contact}', contact || 'the site owner');
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${inlineMarkdown(paragraph.trim())}</p>`)
    .join('');
}

/** The subscribe box's own words (CP-0010): the heading, by default Subscribe to {site}, and the text as HTML. */
export function subscribeWordsFrom(
  words: { heading: string; text: string },
  siteTitle: string,
): { heading: string; textHtml: string } {
  const fill = (value: string) => value.replaceAll('{site}', siteTitle).trim();
  return {
    heading: fill(words.heading) || `Subscribe to ${siteTitle}`,
    textHtml: words.text.trim() === '' ? '' : inlineMarkdown(fill(words.text)),
  };
}

/**
 * An author's initials, shown in place of a photo (CP-0011): the first letter of the name's first and
 * last words, whole graphemes, so a letter with its marks stays together.
 */
export function initialsOf(name: string, language: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  const first = (word: string | undefined) => {
    if (word === undefined) return '';
    const segments = new Intl.Segmenter(language, { granularity: 'grapheme' }).segment(word);
    for (const { segment } of segments) return segment.toLocaleUpperCase(language);
    return '';
  };
  const picked = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return picked.map(first).join('') || '?';
}

/** The year a date falls in, in a time zone. */
export function yearIn(date: Date, timezone: string): number {
  let formatter = yearFormatters.get(timezone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: timezone });
    yearFormatters.set(timezone, formatter);
  }
  return Number(formatter.format(date));
}
const yearFormatters = new Map<string, Intl.DateTimeFormat>();

/** Posts grouped by year in the site's time zone, keeping their order (newest first). */
export function archiveGroupsIn(
  posts: PostSummary[],
  timezone: string,
): { year: number; posts: PostSummary[] }[] {
  const groups: { year: number; posts: PostSummary[] }[] = [];
  for (const post of posts) {
    const year = yearIn(post.date, timezone);
    const last = groups.at(-1);
    if (last?.year === year) last.posts.push(post);
    else groups.push({ year, posts: [post] });
  }
  return groups;
}

/** Every tag with its post count, by count and then by name. */
export function tagCounts(posts: readonly ReaderPost[]): { slug: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const post of posts)
    for (const tag of post.front.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return sortTagCounts([...counts].map(([slug, count]) => ({ slug, count })));
}

function sortTagCounts<T extends { slug: string; count: number }>(counts: T[]): T[] {
  return counts.sort(
    (a, b) => b.count - a.count || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
}

/** Index an already filtered, newest-first list. All buckets retain that order. */
export function indexPublicPosts<P extends ReaderPost & { shell: { authors: string[] } }>(
  posts: readonly P[],
) {
  const positions = new Map<string, number>();
  const byTag = new Map<string, P[]>();
  const byAuthor = new Map<string, P[]>();
  const add = (buckets: Map<string, P[]>, key: string, post: P) => {
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [post]);
    else bucket.push(post);
  };
  posts.forEach((post, index) => {
    positions.set(post.id, index);
    for (const tag of post.front.tags) add(byTag, tag, post);
    for (const author of new Set(post.shell.authors)) add(byAuthor, author, post);
  });
  return {
    neighbours: (id: string) => {
      const index = positions.get(id);
      return index === undefined
        ? { previous: undefined, next: undefined }
        : { previous: posts[index + 1], next: posts[index - 1] };
    },
    tags: () =>
      sortTagCounts([...byTag].map(([slug, posts]) => ({ slug, count: posts.length, posts }))),
    authorPosts: (key: string): readonly P[] => byAuthor.get(key) ?? [],
  };
}

/**
 * The subscribe page's frequency line: n is the number of live public posts with email.send on,
 * dated in the 365 days before the build.
 */
export function frequencyLine(posts: readonly ReaderPost[], now: Date): string {
  const yearAgo = now.getTime() - 365 * 24 * 60 * 60 * 1000;
  const n = posts.filter(
    (p) => p.front.email.send && p.shell.date.getTime() > yearAgo && p.shell.date <= now,
  ).length;
  const often =
    n === 0
      ? ''
      : n < 24
        ? `, about ${String(n)} a year`
        : `, about ${String(Math.round(n / 12))} a month`;
  return `You'll get each new post by email${often}. Every email has a one-click unsubscribe link.`;
}
