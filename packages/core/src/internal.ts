// Helpers for core's own .astro files (Build tab, Package layout). Not a public interface: it may
// change in any release, and ESLint bans importing it outside core.
import { isoSeconds, resolveDateTime } from './content/dates.js';
import { listPages } from './content/paging.js';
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
  type PageView,
  type TagView,
  publicPostIndex,
} from './content/query.js';
import { buildManifest, type BuildJson, type PrivateOutbox } from './machine/files.js';
import { computeRedirects, type RedirectRule } from './machine/redirects.js';
import {
  assets,
  cacheDir,
  generator,
  moduleOrigins,
  modulesOn,
  overridden,
  publicDir,
} from 'virtual:shell/settings';
import { media } from 'virtual:shell/media';
import { mediaImageRef } from './images/media-ref.js';
import {
  archiveGroupsIn,
  consentNoticeHtmlFrom,
  frequencyLine as frequencyLineAt,
  initialsOf,
  inlineMarkdown,
  readingNotes,
  subscribeWordsFrom,
  tagCounts,
  yearIn,
} from './content/reader.js';

export { initialsOf, inlineMarkdown, tagCounts, tagName };
export { publicPostIndex };
export { listPages, listPageTitle, onListPage, type ListPage } from './content/paging.js';
export { homeSections } from './layout/presets.js';
export { firstImage, homeShape, noteHtml } from './layout/home.js';
export { mainSubset } from './theme/fonts.js';
export { resolveHome } from './layout/resolve.js';
export type { ResolvedSection } from './layout/resolve.js';
import type { ResolvedSection } from './layout/resolve.js';
/** The sections HomeSection.astro draws. */
export type HomeSectionView = Exclude<
  ResolvedSection<unknown>,
  { type: 'featured' } | { type: 'posts' }
>;
export { overridden };
// The design engine (CP-0023).
export { homeRows, inPairs } from './looks/home.js';
export { lookBody } from './looks/body.js';
export { groupFigures, isRtl, photoRows, type FigureSegment } from './looks/flow.js';
export {
  listSizes,
  openerBox,
  openingFor,
  shaped,
  plateSizes,
  spreadShare,
  thumbnailSizes,
} from './looks/opening.js';
import { OPENINGS } from './looks/looks.js';
import { isOpening, shapeOf } from './looks/opening.js';
export type { Look } from './looks/looks.js';
export type { ChosenLook } from './looks/read.js';
import type { SiteSettings } from './plan.js';
import {
  estimateFiles,
  pictureWidths,
  ROOM_FOR_WIDTHS,
  type PictureUse,
} from './looks/pictures.js';
import { getImage } from 'astro:assets';
import { images } from 'virtual:shell/post-images';
import { resolveImageSrc } from './images/image-src.js';
import { bodyImage, bodyImageSrc, postImage, SIZES } from './images/variants.js';
import { cardId, isoDuration, printPath } from './markdown/recipe.js';
import { addressLines, blockSite, DAYS, type Place, type Span } from './markdown/place.js';
import { calendarPath, eventCardId } from './markdown/event.js';
import { icsFile } from './markdown/ics.js';
import { settle } from './markdown/settle.js';
export { withFrames } from './markdown/simulation.js';
import { nextRebuild } from './content/schedule.js';
import type { PrintableRecipe, PublishedEvent } from './content/loader.js';
import { findImages, splitBody } from './content/body.js';
import type { AuthorRef, ImageRef, NavItem, PostSummary, TagRef } from './types.js';
import type { SamplePost } from './cms/design/data.js';
import { hasGroup } from './cms/design/examples.js';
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
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Handoff, HandoffName, PrivateFeed } from './machine/handoff.js';

export { getAuthors, getPages, getPosts, getTags, settings, moduleOrigins, assets, isoSeconds };
export type { AuthorView, PageView, PostView, TagView } from './content/query.js';
export { splitBody, splitModuleBlocks } from './content/body.js';
import { blockKey, type ModuleUse } from './markdown/remark-blocks.js';
import { recordWarnings } from './warnings.js';
export type { ModuleUse };
export { imgTag, resolveBodyImages, SIZES, type ResolvedImage } from './images/variants.js';
export type RuntimeSettings = SiteSettings;

/** The script that opens a simulation's frame (CP-0007). */
export const SIMULATION_SCRIPT = '/_shell/blocks/simulation.js';

/** A module's component failed (CP-0008): the plain list shows, and the build says why. */
export function blockFailed(name: string, where: string, error: unknown, email = false): void {
  const why = error instanceof Error ? error.message : String(error);
  recordWarnings(`block ${name} ${where}${email ? ' email' : ''}`, [
    `${where}: the block ${name} shows as a plain list${email ? ' in emails and feeds' : ''}, because its module failed: ${why}`,
  ]);
}

const usePlace = (entry: PostView | PageView, use: ModuleUse): string =>
  `${entry.filePath}${use.line === null ? '' : `, line ${String(entry.shell.bodyLine - 1 + use.line)}`}`;

/** A post's or page's module blocks with the place each has in its file, for warnings. */
export const placedModuleBlocks = (
  entry: PostView | PageView,
): { use: ModuleUse; where: string }[] =>
  entry.shell.moduleBlocks.map((use) => ({ use, where: usePlace(entry, use) }));

/** Warns about a post's `composition` that names no opening: the post follows its cover (CP-0023). */
export function checkComposition({ id, filePath, front }: PostView): void {
  const { composition } = front;
  recordWarnings(
    `composition ${id}`,
    composition === undefined || isOpening(composition)
      ? []
      : [
          `${filePath}: composition: ${JSON.stringify(composition)} isn't an opening, so the post follows its cover. Choose ${OPENINGS.join(', ')}, or remove the line`,
        ],
  );
}

/** The scripts of the module blocks a page holds, each once. */
export const moduleScripts = (uses: readonly ModuleUse[]): string[] => [
  ...new Set(uses.flatMap(({ name }) => assets.blockScripts[name] ?? [])),
];

/** Every module block of the posts, once for each set of values: emails and feeds hold them. */
export async function moduleBlockPages(): Promise<{ use: ModuleUse; where: string }[]> {
  const pages = new Map<string, { use: ModuleUse; where: string }>();
  for (const post of await getPosts())
    for (const placed of placedModuleBlocks(post)) {
      const key = blockKey(placed.use);
      if (!pages.has(key)) pages.set(key, placed);
    }
  return [...pages.values()];
}

/** The recipe scaling script (CP-0007). */
export const RECIPE_SCRIPT = '/_shell/blocks/recipe.js';

/** What /privacy/ says about reading this site, as it is now: its settings and its live content. */
export async function privacyReading(): Promise<string[]> {
  const live = [...(await getPosts()), ...(await getPages())].filter((entry) => entry.live);
  return readingNotes(
    settings.features.blocks.enabled,
    live.some((entry) => entry.shell.simulations.some(({ frame }) => frame !== null)),
  );
}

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

/**
 * Whether a look's two extra picture widths fit in the files a deployment may have (CP-0023, Lighter
 * pages). Decided once, before any picture is made, so choosing a look never stops a site building.
 */
let lighter: Promise<boolean> | undefined;
const lighterPictures = (): Promise<boolean> =>
  (lighter ??= (async () => {
    const posts = await getPosts();
    const files = estimateFiles({
      pages: posts.length + (await getPages()).length,
      pictures: new Set(
        posts.flatMap((post) => [
          ...(post.shell.cover === null ? [] : [post.shell.cover]),
          ...findImages(post.html).map(({ src }) => `${post.shell.folder}/${src}`),
        ]),
      ).size,
      covers: posts.filter((post) => post.shell.cover !== null).length,
      tags: tagCounts(posts).length,
      others: existsSync(publicDir) ? readdirSync(publicDir, { recursive: true }).length : 0,
    });
    const fits = files <= ROOM_FOR_WIDTHS;
    recordWarnings(
      'look pictures',
      fits
        ? []
        : [
            `The look ${settings.look?.name ?? ''} leaves out its two smaller picture sizes, because with them the site would come close to the 18,000 files it may have. Its pages load a little slower; nothing else changes`,
          ],
    );
    return fits;
  })());

/** `use` is where a look shows the cover; without a look every cover has the same widths. */
export async function toSummary(
  post: PostView,
  authors: Map<string, AuthorView>,
  use: PictureUse = 'page',
): Promise<PostSummary> {
  const widths = settings.look === null ? undefined : pictureWidths(use, await lighterPictures());
  const cover =
    post.shell.cover === null
      ? null
      : await postImage(post.shell.cover, post.front.coverAlt ?? '', widths);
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
  const [posts, pages] = await Promise.all([getPosts(), getPages()]);
  const next = nextRebuild(posts, pages, buildTimeDate());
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

/**
 * Recipe JSON-LD beside the post's BlogPosting (CP-0007, §11): from the values the writer gave, so
 * it never changes as readers scale, with ISO 8601 durations and an absolute image address. No
 * nutrition or rating is claimed, since the writer gives none.
 */
export async function recipeJsonLd(
  post: PostView,
  authors: Map<string, AuthorView>,
): Promise<object[]> {
  return Promise.all(
    post.shell.recipes.map(async (recipe) => {
      const image =
        recipe.image === '' ? null : await bodyImageSrc(recipe.image, post.shell.folder);
      const { prepMinutes: prep, cookMinutes: cook } = recipe;
      return {
        '@context': 'https://schema.org',
        '@type': 'Recipe',
        name: recipe.name,
        ...(image === null ? {} : { image: [absolute(image)] }),
        author: post.shell.authors.map((key) => ({
          '@type': 'Person',
          name: authors.get(key)?.data.name ?? key,
        })),
        datePublished: isoSeconds(post.shell.date),
        description: post.shell.description,
        recipeYield: String(recipe.servings),
        ...(prep === null ? {} : { prepTime: isoDuration(prep) }),
        ...(cook === null ? {} : { cookTime: isoDuration(cook) }),
        ...(prep === null || cook === null ? {} : { totalTime: isoDuration(prep + cook) }),
        recipeIngredient: recipe.ingredients,
        recipeInstructions: recipe.steps.map((text) => ({ '@type': 'HowToStep', text })),
        url: `${post.url}#${cardId(recipe.id)}`,
      };
    }),
  );
}

/** A print link, as remarkBlocks draws it (markdown/recipe.ts). Ids are [a-z0-9-] only. */
const printLink = (id: string) =>
  new RegExp(`<p class="shell-recipe-print"><a href="${printPath(id)}">[^<]*</a></p>`);

/**
 * The body without the print links of recipes that have no print page: one in a draft, or one
 * whose id another live entry used first (loader.ts). The stored HTML keeps them, as its cache is
 * per file and this depends on the whole site.
 */
export function withPrintLinks(html: string, recipes: readonly PrintableRecipe[]): string {
  let out = html;
  for (const recipe of recipes) if (!recipe.printable) out = out.replace(printLink(recipe.id), '');
  return out;
}

export interface PrintPage {
  recipe: PrintableRecipe;
  /** The post or page the recipe is in. */
  title: string;
  url: string;
  folder: string | null;
  /** The recipe's card, as drawn in its post, without its print link. */
  card: string;
}

/** Every recipe print page, /_shell/print/<id>/ (CP-0007, §8.1). */
export async function printPages(): Promise<PrintPage[]> {
  const [posts, pages] = await Promise.all([getPosts(), getPages()]);
  const entries = [
    ...posts.map((p) => ({
      live: p.live,
      shell: p.shell,
      title: p.front.title,
      url: p.url,
      html: p.html,
      folder: p.shell.folder,
    })),
    ...pages.map((p) => ({
      live: p.live,
      shell: p.shell,
      title: p.front.title,
      url: p.url,
      html: p.html,
      folder: null,
    })),
  ];
  return entries.flatMap((entry) =>
    entry.live
      ? entry.shell.recipes.flatMap((recipe) => {
          if (!recipe.printable) return [];
          const card = new RegExp(
            `<section [^>]*id="${cardId(recipe.id)}"[^>]*>[\\s\\S]*?</section>`,
          ).exec(entry.html)?.[0];
          if (card === undefined) return [];
          return [
            {
              recipe,
              title: entry.title,
              url: entry.url,
              folder: entry.folder,
              card: card.replace(printLink(recipe.id), ''),
            },
          ];
        })
      : [],
  );
}

/**
 * Event JSON-LD beside the post's BlogPosting (CP-0007, §11), for each event at a physical place
 * that hasn't ended. The address is the writer's text, as Google's Event guide lets a PostalAddress
 * hold (developers.google.com/search/docs/appearance/structured-data/event). A free-form price is
 * not turned into an Offer, as its currency can't be known; a tickets link is.
 */
export function eventJsonLd(post: PostView): object[] {
  const now = buildTimeDate().getTime();
  return post.shell.events
    .filter((event) => event.place !== null && Date.parse(event.end) > now)
    .map((event) => ({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: event.title,
      startDate: isoSeconds(new Date(event.start)),
      endDate: isoSeconds(new Date(event.end)),
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      eventStatus: 'https://schema.org/EventScheduled',
      location: {
        '@type': 'Place',
        name: event.place?.name || event.place?.address,
        address: { '@type': 'PostalAddress', streetAddress: event.place?.address },
      },
      ...(event.description.length === 0 ? {} : { description: event.description.join('\n\n') }),
      ...(event.tickets === '' ? {} : { offers: { '@type': 'Offer', url: event.tickets } }),
      url: `${post.url}#${eventCardId(event.id)}`,
    }));
}

const SCHEMA_DAYS = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;

/** Google's forms: 24:00 as 23:59, and a closed day as 00:00 to 00:00 (its LocalBusiness guide). */
const hoursSpec = (spans: readonly Span[]): { opens: string; closes: string }[] =>
  spans.length === 0
    ? [{ opens: '00:00', closes: '00:00' }]
    : spans.map((s) => ({ opens: s.opens, closes: s.closes === '24:00' ? '23:59' : s.closes }));

/**
 * The home page's LocalBusiness JSON-LD, one per saved place, while Post blocks are on (CP-0007,
 * §11), from the validated settings only. Weekly hours, hours past midnight in one span, and each
 * coming dated change as hours valid on that day, as Google's LocalBusiness guide describes
 * (developers.google.com/search/docs/appearance/structured-data/local-business).
 */
export function localBusinessJsonLd(): object[] {
  const { blocks } = settings.features;
  if (!blocks.enabled) return [];
  const now = buildTimeDate().getTime();
  return blocks.places.map((place: Place) => {
    const zone = place.timezone || settings.site.timezone;
    const weekly = DAYS.flatMap((day) =>
      hoursSpec(place.hours[day]).map((h) => ({ dayOfWeek: SCHEMA_DAYS[day], ...h })),
    );
    const dated = place.exceptions
      .filter((e) => (resolveDateTime(`${e.date}T23:59`, zone)?.getTime() ?? 0) >= now)
      .flatMap((e) =>
        hoursSpec(e.hours).map((h) => ({ ...h, validFrom: e.date, validThrough: e.date })),
      );
    return {
      '@context': 'https://schema.org',
      '@type': 'LocalBusiness',
      name: place.name,
      url: `${settings.site.url}/`,
      address: { '@type': 'PostalAddress', streetAddress: addressLines(place.address).join(', ') },
      ...(place.phone === '' ? {} : { telephone: place.phone }),
      ...(place.email === '' ? {} : { email: place.email }),
      openingHoursSpecification: [...weekly, ...dated].map((h) => ({
        '@type': 'OpeningHoursSpecification',
        ...h,
      })),
    };
  });
}

/** The calendar links of an event that has no calendar file, as remarkBlocks draws them. */
const calendarLinks = (id: string) =>
  new RegExp(
    `<a href="${calendarPath(id).replace(/\./g, '\\.')}">[^<]*</a> · <a href="https://calendar\\.google\\.com/[^"]*">[^<]*</a>(?: · )?`,
  );
const EMPTY_ACTIONS = /<p class="shell-event-actions" data-shell-until="[^"]*"><\/p>/g;

/**
 * The body without the calendar links of events that have no calendar file: one in a draft, or
 * one whose id another live entry used first (loader.ts). As with print links, the stored HTML
 * keeps them, as its cache is per file and this depends on the whole site.
 */
export function withCalendarLinks(html: string, events: readonly PublishedEvent[]): string {
  let out = html;
  for (const event of events) if (!event.published) out = out.replace(calendarLinks(event.id), '');
  return out.replace(EMPTY_ACTIONS, '');
}

/** A body as this build shows it: past events marked, passed dates and links gone (settle.ts). */
export function settleHtml(html: string): string {
  return settle(html, buildTimeDate());
}

/** Every calendar file, /_shell/events/<id>.ics, from live posts and pages (CP-0007, §8.1). */
export async function calendarFiles(): Promise<{ id: string; body: string }[]> {
  const [posts, pages] = await Promise.all([getPosts(), getPages()]);
  const host = new URL(settings.site.url).host;
  const entries = [
    ...posts.map((p) => ({ entry: p, stamp: p.shell.updated ?? p.shell.date })),
    ...pages.map((p) => ({ entry: p, stamp: null })),
  ];
  return entries.flatMap(({ entry, stamp }) =>
    entry.live
      ? entry.shell.events
          .filter((event) => event.published)
          .map((event) => ({
            id: event.id,
            body: icsFile(event, {
              host,
              // A page has no date of its own; its event's start stands in, so the file stays put.
              stamp: (stamp ?? new Date(event.start)).toISOString(),
              url: `${entry.url}#${eventCardId(event.id)}`,
            }),
          }))
      : [],
  );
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
        recipes: post.shell.recipes.filter((r) => r.printable).map((r) => r.id),
        events: post.shell.events.filter((e) => e.published).map((e) => e.id),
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
      live: post.live,
      recipes: post.shell.recipes.filter((r) => r.printable).map((r) => r.id),
      events: post.shell.events.filter((e) => e.published).map((e) => e.id),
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
    charts: posts.flatMap((post) => (post.live ? post.shell.charts : [])),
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
      site: blockSite(settings),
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
  const index = await publicPostIndex();
  const withPosts = [...authors.values()].filter((a) => index.authorPosts(a.key).length > 0);
  const pagesOf = (path: string, count: number) =>
    listPages(path, count).map((page) => ({ loc: absolute(page.path) }));
  const urls: { loc: string; lastmod?: string }[] = [
    { loc: absolute('/') },
    ...posts.map((p) => ({ loc: p.url, lastmod: isoSeconds(p.shell.updated ?? p.shell.date) })),
    ...pages.map((p) => ({ loc: p.url })),
    { loc: absolute('/archive/') },
    { loc: absolute('/tags/') },
    ...tagCounts(posts).flatMap((t) => pagesOf(`/tags/${t.slug}/`, t.count)),
    ...withPosts.flatMap((a) => pagesOf(a.path, index.authorPosts(a.key).length)),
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
  const framed = [...posts, ...pages].flatMap((p) =>
    p.live
      ? p.shell.simulations.flatMap(({ frame }) =>
          frame === null ? [] : [{ page: p.path, frame }],
        )
      : [],
  );
  return {
    // Sealed frames are copied after the pages, once (content/frames.ts).
    frames: framed.map(({ frame }) => frame),
    framePages: [...new Set(framed.map(({ page }) => page))],
    blockScripts: Object.fromEntries(
      [...posts, ...pages].flatMap((p): [string, string[]][] => {
        if (!p.live) return [];
        const scripts = [
          ...(p.shell.charts.some((block) => 'mode' in block) ? ['/_shell/blocks/start.js'] : []),
          ...(p.shell.hasCode ? ['/_shell/blocks/copy.js'] : []),
          ...(p.shell.hasCompare ? ['/_shell/blocks/compare.js'] : []),
          ...(p.shell.recipes.length > 0 ? [RECIPE_SCRIPT] : []),
          ...(p.shell.simulations.some((s) => s.frame !== null) ? [SIMULATION_SCRIPT] : []),
          ...moduleScripts(p.shell.moduleBlocks),
        ];
        // Each recipe's print page loads the scaling script too.
        const prints = p.shell.recipes
          .filter((recipe) => recipe.printable)
          .map((recipe): [string, string[]] => [printPath(recipe.id), [RECIPE_SCRIPT]]);
        const own: [string, string[]][] = scripts.length === 0 ? [] : [[p.path, scripts]];
        return [...own, ...prints];
      }),
    ),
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

/**
 * The posts the Design screen draws whole (CP-0023): the newest with each shape of cover, which is what
 * a look arranges a post by, and the newest with pictures side by side. One a module draws a block in is passed over, since
 * only the build can run the module.
 */
async function samplePosts(live: readonly PostView[], covers: ReadonlyMap<string, ImageRef>) {
  const chosen = new Map<string, PostView>();
  for (const post of live) {
    if (post.shell.moduleBlocks.length > 0) continue;
    const shape = shapeOf(covers.get(post.id));
    if (!chosen.has(shape)) chosen.set(shape, post);
    if (!chosen.has('group') && hasGroup(post.html)) chosen.set('group', post);
  }
  return Promise.all(
    [...new Set(chosen.values())].map(async ({ id, front, shell, html }): Promise<SamplePost> => {
      const images: SamplePost['images'] = {};
      const cover = covers.get(id);
      if (cover && front.cover) images[front.cover] = cover;
      for (const { src } of findImages(html)) {
        const image = await bodyImage(src, shell.folder);
        if (image) images[src] = image;
      }
      return {
        slug: shell.slug,
        data: {
          id,
          title: front.title,
          subtitle: front.subtitle,
          date: isoSeconds(shell.date),
          updated: shell.updated === null ? undefined : isoSeconds(shell.updated),
          authors: shell.authors,
          tags: front.tags,
          visibility: front.visibility,
          cover: front.cover,
          coverAlt: front.coverAlt,
          composition: front.composition,
          translation: front.translation,
        },
        html,
        readingMinutes: shell.readingMinutes,
        hasMath: shell.hasMath,
        blocks: shell.blocks,
        events: shell.events,
        images: Object.fromEntries(
          Object.entries(images).map(([path, { src, width, height }]) => [
            path,
            { src, width, height },
          ]),
        ),
      };
    }),
  );
}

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
        ...(post.front.composition === undefined ? {} : { composition: post.front.composition }),
      };
    }),
  );
  return {
    authors: Object.fromEntries([...authors].map(([key, author]) => [key, author.data.name])),
    tagTitles: Object.fromEntries([...tags].map(([slug, tag]) => [slug, tag.data.title])),
    homePosts,
    samples: await samplePosts(
      live.slice(0, HOME_PREVIEW_POSTS),
      new Map(homePosts.flatMap(({ id, cover }) => (cover ? [[id, cover]] : []))),
    ),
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
  blocks: async () => (await moduleBlockPages()).map(({ use }) => ({ key: blockKey(use) })),
};

export { HANDOFF_NAMES, type HandoffName } from './machine/handoff.js';
