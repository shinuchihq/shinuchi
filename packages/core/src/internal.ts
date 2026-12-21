// Helpers for core's own .astro files (Build tab, Package layout). Not a public interface: it may
// change in any release, and ESLint bans importing it outside core.
import { isoSeconds, resolveDateTime } from './content/dates.js';
import { tagName } from './content/slugs.js';
import {
  getAuthors,
  getPages,
  getPosts,
  getTags,
  buildTimeDate,
  settings,
  build,
  type AuthorView,
  type PostView,
  type TagView,
} from './content/query.js';
import { buildManifest, type BuildJson, type PrivateOutbox } from './machine/files.js';
import { computeRedirects, type RedirectRule } from './machine/redirects.js';
import { assets, cacheDir, generator, moduleOrigins, modulesOn } from 'virtual:shell/settings';
import { media } from 'virtual:shell/media';
import { mediaImageRef } from './images/media-ref.js';
import {
  archiveGroupsIn,
  consentNoticeHtmlFrom,
  frequencyLine as frequencyLineAt,
  initialsOf,
  inlineMarkdown,
  subscribeWordsFrom,
  tagCounts,
  yearIn,
} from './content/reader.js';

export { initialsOf, inlineMarkdown, tagCounts, tagName };
export { publicPostIndex } from './content/query.js';
export { homeSections } from './layout/presets.js';
export { homeShape, noteHtml } from './layout/home.js';
export { mainSubset } from './theme/fonts.js';
export { resolveHome } from './layout/resolve.js';
import { getImage } from 'astro:assets';
import { images } from 'virtual:shell/post-images';
import { resolveImageSrc } from './images/image-src.js';
import { postImage, SIZES } from './images/variants.js';
import { findImages, splitBody } from './content/body.js';
import type { AuthorRef, ImageRef, NavItem, PostSummary, TagRef } from './types.js';
import type { Settings } from './settings/schemas.js';
import type { PreviewContent } from './cms/preview/data.js';
import { createOembed, fallbackTitle, type EmbedProvider } from './content/oembed.js';
import {
  emailPreheader,
  emailSubject,
  selectOutbox,
  testsReady,
  type EmailCandidate,
  type PrivateEmail,
} from './email/outbox.js';
import { bodyIsSerif } from './email/styles.js';
import { join } from 'node:path';
import type { Handoff, HandoffName, PrivateFeed } from './machine/handoff.js';

export { getAuthors, getPages, getPosts, getTags, settings, moduleOrigins, assets, isoSeconds };
export type { AuthorView, PageView, PostView, TagView } from './content/query.js';
export { splitBody } from './content/body.js';
export { imgTag, resolveBodyImages, SIZES } from './images/variants.js';
export type RuntimeSettings = Settings;

export function authorRef(authors: Map<string, AuthorView>, key: string): AuthorRef {
  const author = authors.get(key);
  return {
    key,
    name: author?.data.name ?? key,
    url: `/authors/${key}/`,
    ...(author?.data.bio === undefined ? {} : { bio: author.data.bio }),
    links: author?.data.links ?? [],
    showPhoto: author?.data.showPhoto ?? true,
    showBanner: author?.data.showBanner ?? true,
  };
}

export async function toSummary(
  post: PostView,
  authors: Map<string, AuthorView>,
): Promise<PostSummary> {
  const cover =
    post.shell.cover === null ? null : await postImage(post.shell.cover, post.front.coverAlt ?? '');
  return {
    id: post.id,
    url: post.path,
    title: post.front.title,
    ...(post.front.subtitle === undefined ? {} : { subtitle: post.front.subtitle }),
    description: post.shell.description,
    date: post.shell.date,
    ...(post.shell.updated === null ? {} : { updated: post.shell.updated }),
    authors: post.shell.authors.map((key) => authorRef(authors, key)),
    tags: tagRefs(post.front.tags, await getTags()),
    ...(cover === null ? {} : { cover }),
    readingMinutes: post.shell.readingMinutes,
    visibility: post.front.visibility,
  };
}

/** A post's tags, each with its entry's title when it has one (CP-0009). */
function tagRefs(slugs: readonly string[], tags: Map<string, TagView>): TagRef[] {
  return slugs.map((slug) => ({
    slug,
    url: `/tags/${slug}/`,
    title: tagName(slug, tags.get(slug)?.data.title),
  }));
}

/** A tag's display name: its entry's title, or the slug with spaces for hyphens. */
export function tagTitleIn(tags: Map<string, TagView>): (slug: string) => string {
  return (slug) => tagName(slug, tags.get(slug)?.data.title);
}

/** Live public posts, newest first: the home page, archive, tags and feed list only these. */
export async function livePublicPosts(): Promise<PostView[]> {
  return (await getPosts()).filter((p) => p.live && p.front.visibility === 'public');
}

export function navItems(
  items: readonly { label: string; url: string }[],
  currentPath: string,
): NavItem[] {
  return items.map((item) => ({
    label: item.label,
    url: item.url,
    current: item.url === currentPath,
  }));
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
export function formatDate(date: Date, style: 'long' | 'short' = 'long'): string {
  const { language, timezone } = settings.site;
  const key = JSON.stringify([language, timezone, style]);
  let formatter = dateFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      ...(style === 'long' ? { year: 'numeric' } : {}),
      timeZone: timezone,
    });
    dateFormatters.set(key, formatter);
  }
  return formatter.format(date);
}

export function absolute(path: string): string {
  return new URL(path, `${settings.site.url}/`).href;
}

// Video embeds (Build tab, Body rendering, step 2).

const embedFacts = createOembed({ cacheFile: join(cacheDir, 'oembed.json') });

/** An embed's title and its thumbnail at 480 px WebP, copied onto the site at build. */
export async function embedCard(
  provider: EmbedProvider,
  url: string,
): Promise<{ title: string; thumbnail?: ImageRef }> {
  const facts = await embedFacts(provider, url);
  if (facts === null) return { title: fallbackTitle(provider) };
  if (facts.thumbnail === null) return { title: facts.title };
  try {
    const image = await getImage({
      src: facts.thumbnail,
      inferSize: true,
      width: 480,
      format: 'webp',
      quality: 80,
    });
    const width = Number(image.attributes.width ?? 480);
    const height = Number(image.attributes.height ?? 270);
    return {
      title: facts.title,
      thumbnail: {
        src: image.src,
        srcset: `${image.src} ${String(width)}w`,
        width,
        height,
        alt: '',
      },
    };
  } catch {
    return { title: facts.title };
  }
}

export function sizesFor(width: 'narrow' | 'wide'): string {
  return width === 'wide' ? SIZES.wide : SIZES.narrow;
}

// Machine files (Build tab, Machine files): computed in prerendered endpoints, because only they
// can read the content collections.

export function buildJson(): BuildJson {
  return {
    version: 1,
    generator,
    builtAt: isoSeconds(buildTimeDate()),
    commit: build.commit,
    branch: build.branch,
  };
}

export async function privateRedirectsJson(): Promise<Handoff['redirects']> {
  const [rules, posts, pages] = await Promise.all([redirectRules(), getPosts(), getPages()]);
  return {
    rules,
    livePaths: [
      ...posts.filter((p) => p.live).map((p) => p.path),
      ...pages.filter((p) => p.live).map((p) => p.path),
    ],
  };
}

async function redirectRules(): Promise<RedirectRule[]> {
  const posts = await getPosts();
  return computeRedirects(
    settings.redirects.rules,
    posts.map((p) => ({
      folder: p.shell.folder,
      slug: p.shell.slug,
      aliases: p.front.aliases,
      visibility: p.front.visibility,
      live: p.live,
    })),
  );
}

export async function manifestJson() {
  const posts = (await getPosts()).filter((p) => p.live);
  const pages = (await getPages()).filter((p) => p.live);
  return buildManifest({
    generator,
    builtAt: isoSeconds(buildTimeDate()),
    commit: build.commit,
    site: settings.site.url,
    posts: posts.map((p) => ({
      id: p.id,
      url: p.url,
      title: p.front.title,
      date: p.shell.date,
      updated: p.shell.updated,
      visibility: p.front.visibility,
    })),
    pages: pages.map((p) => p.url),
    redirects: await redirectRules(),
  });
}

/** The private outbox: the Worker's settings and private email items (§8.3). */
export async function privateOutboxJson(): Promise<PrivateOutbox> {
  const scheduled = (await getPosts()).filter((p) => p.scheduled);
  const next = scheduled.reduce<Date | null>(
    (min, p) => (min === null || p.shell.date < min ? p.shell.date : min),
    null,
  );
  const { site, newsletter } = settings;
  return {
    version: 1,
    builtAt: isoSeconds(buildTimeDate()),
    nextScheduledAt: next === null ? null : isoSeconds(next),
    repo: build.repo,
    branch: build.branch,
    settings: {
      site: {
        title: site.title,
        url: site.url,
        language: site.language,
        postalAddress: site.postalAddress,
        contactEmail: site.contactEmail,
      },
      newsletter,
      consentNoticeVersion: await noticeVersion(newsletter.consentNotice),
      modules: modulesOn,
    },
    items: [],
  };
}

// Page metadata (Build tab, Feeds, sitemap, robots.txt and page metadata).

export interface HeadProps {
  title: string;
  description: string;
  canonical: string;
  image: { url: string; width: 1200; height: 630; alt: string };
  type: 'website' | 'article';
  noindex: boolean;
  publishedTime?: Date;
  modifiedTime?: Date;
  jsonLd: object[];
  /**
   * A post's tags, written by Layout as article:tag after BaseHead (Build tab, Page metadata).
   * BaseHead's frozen props carry no tags, so overrides are unaffected.
   */
  tags?: string[];
}

/** The home page uses site.title alone; every other page is `<its title> – <site.title>`. */
export function pageTitle(title: string | null): string {
  return title === null ? settings.site.title : `${title} – ${settings.site.title}`;
}

export function iconType(favicon: string): string {
  const lower = favicon.toLowerCase();
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/x-icon';
}

/** A post's cover crop, 1,200 by 630 px JPEG at quality 82; else its drawn card. */
export async function socialImage(post: PostView): Promise<HeadProps['image']> {
  if (post.shell.cover !== null) {
    const load = images[post.shell.cover];
    if (load !== undefined) {
      const crop = await getImage({
        src: await load(),
        width: 1200,
        height: 630,
        fit: 'cover',
        position: 'center',
        format: 'jpeg',
        quality: 82,
      });
      return {
        url: absolute(crop.src),
        width: 1200,
        height: 630,
        alt: post.front.coverAlt ?? post.front.title,
      };
    }
  }
  return { url: absolute(`/og/${post.id}.png`), width: 1200, height: 630, alt: post.front.title };
}

export function siteImage(): HeadProps['image'] {
  return { url: absolute('/og/site.png'), width: 1200, height: 630, alt: settings.site.title };
}

/** An author's own card for shared links (CP-0011), drawn at build. */
export function authorImage(key: string, name: string): HeadProps['image'] {
  return { url: absolute(`/og/authors/${key}.png`), width: 1200, height: 630, alt: name };
}

export function websiteJsonLd(): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: settings.site.title,
    url: `${settings.site.url}/`,
    description: settings.site.tagline || settings.site.title,
  };
}

export function postJsonLd(
  post: PostView,
  image: HeadProps['image'],
  authors: Map<string, AuthorView>,
): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.front.title,
    description: post.shell.description,
    datePublished: isoSeconds(post.shell.date),
    dateModified: isoSeconds(post.shell.updated ?? post.shell.date),
    author: post.shell.authors.map((key) => ({
      '@type': 'Person',
      name: authors.get(key)?.data.name ?? key,
      url: absolute(`/authors/${key}/`),
    })),
    image: image.url,
    mainEntityOfPage: post.url,
    inLanguage: settings.site.language,
  };
}

/** JSON for a <script type="application/ld+json">, with < escaped so it can never close the element. */
export function jsonForScript(data: object): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

let footerYear: number | undefined;
export function currentYear(): number {
  if (import.meta.env.DEV) return yearIn(buildTimeDate(), settings.site.timezone);
  return (footerYear ??= yearIn(buildTimeDate(), settings.site.timezone));
}

// Reader pages (Build tab, Pages; M3); the pure parts live in content/reader.ts.

export function consentNoticeHtml(): string {
  const { site, newsletter } = settings;
  return consentNoticeHtmlFrom(newsletter.consentNotice, site.title, site.contactEmail);
}

/** The subscribe box's heading and text (CP-0010), from Settings → Newsletter. */
export function subscribeWords(): { heading: string; textHtml: string } {
  return subscribeWordsFrom(settings.newsletter.subscribe, settings.site.title);
}

export function archiveGroups(posts: PostSummary[]): { year: number; posts: PostSummary[] }[] {
  return archiveGroupsIn(posts, settings.site.timezone);
}

export function frequencyLine(posts: readonly PostView[]): string {
  return frequencyLineAt(posts, buildTimeDate());
}

/** The head of a site page such as /archive/ or a result page. */
export function simpleHead(title: string, path: string, noindex = false): HeadProps {
  return {
    title: pageTitle(title),
    description: settings.site.tagline || settings.site.title,
    canonical: absolute(path),
    image: siteImage(),
    type: 'website',
    noindex,
    jsonLd: [],
  };
}

/** An image under /media/, such as the logo or an author's photo (Build tab, Images). */
export function mediaImage(path: string, alt: string): ImageRef {
  return mediaImageRef(media, path, alt);
}

/**
 * What each social card shows: /og/site.png, one card per live post without a cover, and one per
 * author at /og/authors/<key>.png (CP-0011) (Build tab, Images, fonts and social cards). A post's
 * byline is the author names and the date; an author's card has their pictures, each a path under
 * public/, null for the default, or false when switched off.
 */
export async function privateCardsJson(): Promise<Handoff['cards']> {
  const { site } = settings;
  const authors = await getAuthors();
  const day = new Intl.DateTimeFormat(site.language, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: site.timezone,
  });
  const names = (keys: readonly string[]) => {
    const list = keys.map((key) => authors.get(key)?.data.name ?? key);
    return list.length <= 1
      ? (list[0] ?? '')
      : `${list.slice(0, -1).join(', ')} and ${list.at(-1) ?? ''}`;
  };
  const posts = (await getPosts()).filter((p) => p.live && p.shell.cover === null);
  return [
    {
      name: 'site',
      siteName: site.title,
      title: site.title,
      ...(site.tagline ? { subtitle: site.tagline } : {}),
    },
    ...posts.map((post) => {
      const who = names(post.shell.authors);
      return {
        name: post.id,
        siteName: site.title,
        title: post.front.title,
        ...(post.front.subtitle === undefined ? {} : { subtitle: post.front.subtitle }),
        byline: who ? `${who} · ${day.format(post.shell.date)}` : day.format(post.shell.date),
      };
    }),
    ...[...authors.values()].map(({ key, data }) => ({
      name: `authors/${key}`,
      siteName: site.title,
      title: data.name,
      ...(data.bio === undefined ? {} : { subtitle: data.bio }),
      author: {
        initials: initialsOf(data.name, site.language),
        photo: data.showPhoto ? (data.avatar ?? null) : (false as const),
        banner: data.showBanner ? (data.banner ?? null) : (false as const),
      },
    })),
  ];
}

/** The feed's channel and its newest 50 live public posts, for astro:build:done (Build tab, Feeds). */
export async function privateFeedJson(): Promise<PrivateFeed> {
  const { site, features } = settings;
  const authors = await getAuthors();
  const logo = site.logo;
  const posts = (await livePublicPosts()).slice(0, 50);
  const items = await Promise.all(
    posts.map(async (post) => {
      const images: import('./markdown/feed.js').FeedImages = {};
      for (const placeholder of findImages(post.html)) {
        const src = placeholder.src;
        if (src in images) continue;
        const resolved = resolveImageSrc(src, post.shell.folder);
        const ref =
          resolved.kind === 'media'
            ? mediaImage(src, placeholder.alt)
            : resolved.kind === 'beside'
              ? await postImage(resolved.key, placeholder.alt)
              : null;
        if (ref === null || ref.width === 0) continue;
        const main = /(\S+) (\d+)w/.exec(
          ref.srcset.split(', ').find((e) => e.startsWith(`${ref.src} `)) ?? '',
        );
        const width = main ? Number(main[2]) : ref.width;
        images[src] = {
          url: absolute(ref.src),
          width,
          height: Math.round((ref.height * width) / ref.width),
        };
      }
      return {
        id: post.id,
        title: post.front.title,
        link: post.url,
        pubDate: isoSeconds(post.shell.date),
        modified: isoSeconds(post.shell.updated ?? post.shell.date),
        creators: post.shell.authors.map((key) => authors.get(key)?.data.name ?? key),
        categories: post.front.tags,
        description: post.shell.description,
        markdown: post.body,
        images,
      };
    }),
  );
  return {
    math: features.math,
    channel: {
      title: site.title,
      link: `${site.url}/`,
      description: site.tagline || site.title,
      language: site.language,
      generator,
      self: absolute('/feed.xml'),
      ...(logo !== undefined && /\.(png|jpe?g|gif)$/i.test(logo)
        ? { image: { url: absolute(logo), title: site.title, link: `${site.url}/` } }
        : {}),
    },
    items,
  };
}

// Email (Build tab, Email rendering; Machine files). The endpoint selects the items and gathers
// their facts; astro:build:done makes the email images, renders each email and writes the outboxes.

/** The source files of a post's cover and body images, and its embeds' facts. */
async function emailSources(post: PostView): Promise<{
  cover: string | null;
  images: Record<string, string>;
  embeds: EmailCandidate['embeds'];
}> {
  const found: Record<string, string> = {};
  for (const placeholder of findImages(post.html)) {
    const src = placeholder.src;
    if (src in found) continue;
    const resolved = resolveImageSrc(src, post.shell.folder);
    if (resolved.kind === 'media') {
      const { path } = resolved;
      if (media[path]?.raster === true || path.toLowerCase().endsWith('.gif'))
        found[src] = `public${path}`;
    } else if (resolved.kind === 'beside' && images[resolved.key] !== undefined) {
      found[src] = resolved.key.slice(1);
    }
  }
  const embeds: EmailCandidate['embeds'] = {};
  for (const segment of splitBody(post.html)) {
    if (segment.type !== 'embed' || segment.url in embeds) continue;
    const facts = await embedFacts(segment.provider, segment.url);
    embeds[segment.url] = {
      provider: segment.provider,
      title: facts?.title ?? fallbackTitle(segment.provider),
      thumbnail: facts?.thumbnail ?? null,
    };
  }
  return {
    cover: post.shell.cover === null ? null : post.shell.cover.slice(1),
    images: found,
    embeds,
  };
}

export async function privateEmailJson(): Promise<PrivateEmail> {
  const { site, design, newsletter, features } = settings;
  const posts = await getPosts();
  const authors = await getAuthors();
  const selection = selectOutbox(
    posts.map((post) => ({
      post,
      id: post.id,
      live: post.live,
      visibility: post.front.visibility,
      date: post.shell.date,
      updated: post.shell.updated,
      send: post.front.email.send,
      test: post.front.email.test,
    })),
    {
      now: buildTimeDate(),
      enabled: newsletter.enabled,
      startedAt:
        newsletter.startedAt === null ? null : resolveDateTime(newsletter.startedAt, site.timezone),
      testsReady: testsReady(newsletter),
    },
  );
  const day = new Intl.DateTimeFormat(site.language, {
    dateStyle: 'long',
    timeZone: site.timezone,
  });
  const candidate = async (post: PostView, kind: 'issue' | 'test'): Promise<EmailCandidate> => {
    const sources = await emailSources(post);
    return {
      kind,
      visibility: post.front.visibility,
      postId: post.id,
      url: post.url,
      publishedAt: isoSeconds(post.shell.date),
      subject: emailSubject(post.front, kind),
      preheader: emailPreheader(post.front, post.shell.description),
      title: post.front.title,
      subtitle: post.front.subtitle ?? null,
      authors: post.shell.authors.map((key) => authors.get(key)?.data.name ?? key),
      date: day.format(post.shell.date),
      cover:
        sources.cover === null ? null : { source: sources.cover, alt: post.front.coverAlt ?? '' },
      markdown: post.body,
      images: sources.images,
      embeds: sources.embeds,
    };
  };
  const remakeSources = new Set<string>();
  const remakeThumbnails = new Set<string>();
  for (const { post } of selection.emailed) {
    const sources = await emailSources(post);
    if (sources.cover !== null) remakeSources.add(sources.cover);
    for (const source of Object.values(sources.images)) remakeSources.add(source);
    for (const embed of Object.values(sources.embeds))
      if (embed.thumbnail !== null) remakeThumbnails.add(embed.thumbnail);
  }
  const light = design.colors.light;
  return {
    context: {
      language: site.language,
      siteTitle: site.title,
      siteUrl: site.url,
      postalAddress: site.postalAddress,
      colors: {
        text: light.text,
        muted: light.muted,
        accent: light.accent,
        border: light.border,
        background: light.background,
      },
      bodySerif: bodyIsSerif(design.fonts.body?.family ?? null),
      math: features.math,
    },
    publicItems: await Promise.all(
      selection.publicIssues.map(({ post }) => candidate(post, 'issue')),
    ),
    privateItems: await Promise.all(
      selection.private.map(({ post: { post }, kind }) => candidate(post, kind)),
    ),
    skipped: selection.skipped.map(
      ({ post: { post }, kind }) =>
        `${kind === 'test' ? 'the test of' : 'the issue'} "${post.front.title}" (${post.shell.folder})`,
    ),
    untested:
      selection.untested.length === 0
        ? null
        : {
            posts: selection.untested.map(
              ({ post }) => `"${post.front.title}" (${post.shell.folder})`,
            ),
            fill:
              newsletter.provider === 'kit'
                ? 'Kit test tag ID in Site settings → Newsletter → Kit'
                : 'Test address in Site settings → Newsletter',
          },
    remake: { sources: [...remakeSources], thumbnails: [...remakeThumbnails] },
  };
}

export { xmlEscape } from './machine/feed.js';
import { robotsText } from './machine/robots.js';

/** Every sitemap URL, in chunks of at most 45,000 (Build tab, Feeds, sitemap). */
export async function sitemapChunks(): Promise<{ loc: string; lastmod?: string }[][]> {
  const { newsletter } = settings;
  const posts = await livePublicPosts();
  const pages = (await getPages()).filter((p) => p.live);
  const authors = await getAuthors();
  const withPosts = [...authors.values()].filter((a) =>
    posts.some((p) => p.shell.authors.includes(a.key)),
  );
  const urls: { loc: string; lastmod?: string }[] = [
    { loc: absolute('/') },
    ...posts.map((p) => ({ loc: p.url, lastmod: isoSeconds(p.shell.updated ?? p.shell.date) })),
    ...pages.map((p) => ({ loc: p.url })),
    { loc: absolute('/archive/') },
    { loc: absolute('/tags/') },
    ...tagCounts(posts).map((t) => ({ loc: absolute(`/tags/${t.slug}/`) })),
    ...withPosts.map((a) => ({ loc: absolute(a.path) })),
    { loc: absolute('/privacy/') },
    ...(newsletter.enabled ? [{ loc: absolute('/subscribe/') }] : []),
  ];
  const chunks: { loc: string; lastmod?: string }[][] = [];
  for (let i = 0; i < urls.length; i += 45_000) chunks.push(urls.slice(i, i + 45_000));
  return chunks;
}

/** robots.txt with the site's content signals. */
export function robotsTxt(): string {
  return robotsText(settings.features.contentSignals, absolute('/sitemap-index.xml'));
}

/**
 * Each post that isn't live: its id and the first 40 characters of its body text, which must appear
 * nowhere in dist/ (Tooling and release tab, Tests: Draft privacy).
 */
export async function privateCheckJson(): Promise<Handoff['check']> {
  const [posts, pages] = await Promise.all([getPosts(), getPages()]);
  const drafts = posts.filter((p) => !p.live);
  return {
    drafts: drafts.map((p) => ({
      id: p.id,
      text: p.shell.excerpt.replace(/…$/, '').slice(0, 40).trim(),
    })),
    // Their /media/ files leave dist/ when nothing published names them (images/draft-media.ts).
    draftFiles: [...drafts, ...pages.filter((p) => !p.live)]
      .map((entry) => entry.filePath)
      .filter((file) => file !== ''),
  };
}

/** Author names and the live public posts, for the CMS preview (Writer and CMS tab, Preview pane). */
/** How many of the newest posts the home preview draws from: as many as Settings → Layout names. */
const HOME_PREVIEW_POSTS = 100;

export async function privatePreviewJson(): Promise<PreviewContent> {
  const authors = await getAuthors();
  const tags = await getTags();
  const live = await livePublicPosts();
  const homePosts = await Promise.all(
    live.slice(0, HOME_PREVIEW_POSTS).map(async (post) => {
      const summary = await toSummary(post, authors);
      return {
        id: summary.id,
        url: summary.url,
        title: summary.title,
        ...(summary.subtitle === undefined ? {} : { subtitle: summary.subtitle }),
        description: summary.description,
        date: isoSeconds(summary.date),
        readingMinutes: summary.readingMinutes,
        tags: [...post.front.tags],
        authors: summary.authors.map((a) => a.name),
        ...(summary.cover === undefined ? {} : { cover: summary.cover }),
      };
    }),
  );
  return {
    authors: Object.fromEntries([...authors].map(([key, author]) => [key, author.data.name])),
    tagTitles: Object.fromEntries([...tags].map(([slug, tag]) => [slug, tag.data.title])),
    homePosts,
    posts: live.map((post) => ({
      id: post.id,
      title: post.front.title,
      url: post.path,
      date: isoSeconds(post.shell.date),
      tags: [...post.front.tags],
    })),
  };
}

/** The consent notice's version: the first 8 hex characters of the SHA-256 of its text (Interfaces tab). */
export async function noticeVersion(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 8);
}

/**
 * What pages write for astro:build:done, one producer per private file (machine/handoff.ts). The
 * type ties each producer to the shape astro:build:done reads.
 */
export const handoffProducers: { [K in HandoffName]: () => Promise<Handoff[K]> } = {
  outbox: privateOutboxJson,
  redirects: privateRedirectsJson,
  email: privateEmailJson,
  cards: privateCardsJson,
  feed: privateFeedJson,
  check: privateCheckJson,
  preview: privatePreviewJson,
};

export { HANDOFF_NAMES, type HandoffName } from './machine/handoff.js';
