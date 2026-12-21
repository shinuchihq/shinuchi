// Routes read content only through these functions (Build tab, Content loading). They add the
// values that depend on the build time: a post is live when it is not a draft and its date is at or
// before the build time, and scheduled when its date is after it.
import { getCollection } from 'astro:content';
import { existsSync, readdirSync } from 'node:fs';
import { build, pagesDir, settings, tagsDir } from 'virtual:shell/settings';
import type { AuthorData, PageFrontMatter, PostFrontMatter, TagData } from './schemas.js';
import type { PageComputed, PostComputed } from './loader.js';
import { indexPublicPosts } from './reader.js';

interface RawEntry {
  id: string;
  data: Record<string, unknown>;
  body?: string;
  filePath?: string;
  rendered?: { html: string };
}

const collection = getCollection as unknown as (name: string) => Promise<RawEntry[]>;

/**
 * Content can't change during astro build, so each query runs once per build: a post page asks for
 * every post to find its neighbours, and a sort per page made a build quadratic in posts. Under
 * astro dev each call reads afresh, so an edit shows without a restart.
 */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => (import.meta.env.DEV ? load() : (cached ??= load()));
}

export interface PostView {
  id: string;
  front: PostFrontMatter;
  shell: PostComputed;
  live: boolean;
  scheduled: boolean;
  /** The URL path, such as /why-i-left/. */
  path: string;
  /** The absolute URL. */
  url: string;
  html: string;
  body: string;
  filePath: string;
}

export interface PageView {
  id: string;
  front: PageFrontMatter;
  shell: PageComputed;
  live: boolean;
  path: string;
  url: string;
  html: string;
  filePath: string;
}

export interface AuthorView {
  key: string;
  data: AuthorData;
  path: string;
}

export function buildTimeDate(): Date {
  return new Date(build.time);
}

/** Every post, drafts and scheduled ones included, newest date first; equal dates by id, descending. */
export async function getPosts(): Promise<PostView[]> {
  // A copy each time, so a caller that sorts or splices its list leaves the others' alone.
  return [...(await allPosts())];
}
const allPosts = once(async (): Promise<PostView[]> => {
  const now = buildTimeDate().getTime();
  const posts = (await collection('posts')).map((entry): PostView => {
    const { shell, ...front } = entry.data as PostFrontMatter & { shell: PostComputed };
    const draft = front.draft;
    return {
      id: entry.id,
      front,
      shell,
      live: !draft && shell.date.getTime() <= now,
      scheduled: !draft && shell.date.getTime() > now,
      path: `/${shell.slug}/`,
      url: shell.url,
      html: entry.rendered?.html ?? '',
      body: entry.body ?? '',
      filePath: entry.filePath ?? '',
    };
  });
  return posts.sort(
    (a, b) =>
      b.shell.date.getTime() - a.shell.date.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
});

export const publicPostIndex = once(async () =>
  indexPublicPosts((await allPosts()).filter((p) => p.live && p.front.visibility === 'public')),
);

export async function getPages(): Promise<PageView[]> {
  return [...(await allPages())];
}
/** Like tags, a site may have no pages, and Astro warns about every read of an empty collection. */
const allPages = once(async (): Promise<PageView[]> =>
  !existsSync(pagesDir) || !readdirSync(pagesDir).some((f) => f.endsWith('.md'))
    ? []
    : (await collection('pages')).map((entry): PageView => {
        const { shell, ...front } = entry.data as PageFrontMatter & { shell: PageComputed };
        return {
          id: entry.id,
          front,
          shell,
          live: !front.draft,
          path: `/${shell.slug}/`,
          url: shell.url,
          html: entry.rendered?.html ?? '',
          filePath: entry.filePath ?? '',
        };
      }),
);

export async function getAuthors(): Promise<Map<string, AuthorView>> {
  return new Map(await allAuthors());
}
const allAuthors = once(async (): Promise<Map<string, AuthorView>> => {
  const authors = new Map<string, AuthorView>();
  for (const entry of await collection('authors')) {
    authors.set(entry.id, {
      key: entry.id,
      data: entry.data as AuthorData,
      path: `/authors/${entry.id}/`,
    });
  }
  return authors;
});

export interface TagView {
  slug: string;
  data: TagData;
}

/**
 * The tags that have an entry in src/content/tags/ (CP-0009), by slug. Most sites have none, and
 * Astro warns about every read of an empty collection, so the folder is looked at first.
 */
export async function getTags(): Promise<Map<string, TagView>> {
  return new Map(await allTags());
}
const allTags = once(async (): Promise<Map<string, TagView>> => {
  if (!existsSync(tagsDir) || !readdirSync(tagsDir).some((f) => f.endsWith('.json'))) {
    return new Map();
  }
  return new Map(
    (await collection('tags')).map((entry) => [
      entry.id,
      { slug: entry.id, data: entry.data as TagData },
    ]),
  );
});

export { settings, build };
