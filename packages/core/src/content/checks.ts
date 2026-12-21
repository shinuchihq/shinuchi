// Checks across entries (Build tab, Content loading). A live post and a live page with the same
// slug, two live posts with the same slug, an alias equal to any live slug, the same alias on two
// posts, a renamed folder that is another live address, two posts with the same id, or an author key with no file are build errors that name both
// files. A draft or scheduled post whose slug would clash gives a warning, since it fails only once
// it goes live.
import type { Problems } from '../errors.js';

export interface PostFacts {
  file: string;
  id: string;
  /** The post's folder; when it isn't the slug, the build redirects it to the slug. */
  folder?: string;
  slug: string;
  aliases: readonly string[];
  authors: readonly string[];
  live: boolean;
}

export interface PageFacts {
  file: string;
  slug: string;
  live: boolean;
}

export interface CrossCheckInput {
  posts: readonly PostFacts[];
  pages: readonly PageFacts[];
  authorKeys: ReadonlySet<string>;
  siteAuthor: string;
}

export function crossCheck(
  { posts, pages, authorKeys, siteAuthor }: CrossCheckInput,
  problems: Problems,
): void {
  // Live URLs: who claims each slug.
  const claims = new Map<string, { file: string; kind: 'post' | 'page' }>();
  const claim = (slug: string, file: string, kind: 'post' | 'page'): void => {
    const earlier = claims.get(slug);
    if (earlier) {
      problems.error(
        `/${slug}/ is claimed by both ${earlier.file} and ${file}. Change the slug of one of them`,
      );
      return;
    }
    claims.set(slug, { file, kind });
  };
  for (const post of posts) if (post.live) claim(post.slug, post.file, 'post');
  for (const page of pages) if (page.live) claim(page.slug, page.file, 'page');

  // Drafts and scheduled posts that would clash once live.
  for (const post of posts) {
    if (post.live) continue;
    const holder = claims.get(post.slug);
    if (holder) {
      problems.warn(
        `${post.file}: when it goes live, /${post.slug}/ would clash with ${holder.file}. Change one of the slugs before then`,
      );
    }
  }

  // Aliases: never a live address, never shared.
  const aliasOwners = new Map<string, string>();
  for (const post of posts) {
    for (const alias of post.aliases) {
      const holder = claims.get(alias);
      if (holder) {
        const what =
          holder.file === post.file ? 'its own address' : `the address of a live ${holder.kind}`;
        const message = `${post.file} → aliases: "${alias}" is ${what}. Remove it from aliases`;
        if (post.live) problems.error(message);
        else problems.warn(message);
        continue;
      }
      const owner = aliasOwners.get(alias);
      if (owner !== undefined && owner !== post.file) {
        problems.error(
          `"${alias}" is an alias of two posts: ${owner} and ${post.file}. Keep it on one of them`,
        );
        continue;
      }
      aliasOwners.set(alias, post.file);
    }
  }

  // A folder renamed by its slug redirects to it, and Cloudflare follows a redirect even where a
  // page exists, so the folder name must not be another live address.
  for (const post of posts) {
    if (!post.live || post.folder === undefined || post.folder === post.slug) continue;
    const holder = claims.get(post.folder);
    if (holder !== undefined) {
      problems.error(
        `${post.file}: the folder name "${post.folder}" redirects to /${post.slug}/, so it would hide ${holder.file} at /${post.folder}/. Rename the folder or change one of the slugs`,
      );
    }
  }

  // Ids: unique across every post, drafts included.
  const idOwners = new Map<string, string>();
  for (const post of posts) {
    const owner = idOwners.get(post.id);
    if (owner !== undefined) {
      problems.error(
        `Two posts have the id ${post.id}: ${owner} and ${post.file}. A copied folder keeps its id; on GitHub, change one character of the copy's id to another lowercase letter or digit`,
      );
      continue;
    }
    idOwners.set(post.id, post.file);
  }

  // Authors.
  for (const post of posts) {
    for (const key of post.authors) {
      if (!authorKeys.has(key)) {
        problems.error(
          `${post.file} → authors: there is no author "${key}". Add the author under Authors in the CMS, or fix the name`,
        );
      }
    }
  }
  if (!authorKeys.has(siteAuthor)) {
    problems.error(
      `src/settings/site.json → author: there is no author "${siteAuthor}". Add the author under Authors in the CMS, or fix the name`,
    );
  }
}
