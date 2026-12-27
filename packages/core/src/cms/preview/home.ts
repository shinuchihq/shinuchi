// The home page in the CMS preview (CP-0009, phase 3; Writer and CMS tab, Preview pane): Settings →
// Layout's sections drawn as index.astro draws them, from the posts the last build published. Each
// *Html function mirrors one component and writes what Astro writes for it; scripts/check-layouts.mjs
// compares the result with each preset's built home page, so the two can't drift apart unnoticed.
import { imgTag, SIZES } from '../../images/img-tag.js';
import {
  FEATURED_STYLES,
  HOME_POST_CAP,
  homeShape,
  legacySections,
  noteHtml,
  POSTS_STYLES,
  postsAskedFor,
} from '../../layout/home.js';
import { resolveHome } from '../../layout/resolve.js';
import type { HomeSection } from '../../settings/schemas.js';
import type { ImageRef } from '../../types.js';
import { tagName } from '../../content/slugs.js';
import { escapeHtml, subscribeFormHtml } from './page.js';
import type { PreviewData, PreviewNote } from './types.js';

/** A live public post as the home page shows it: PostSummary, with names in place of authors. */
export interface HomePreviewPost {
  id: string;
  url: string;
  title: string;
  subtitle?: string;
  description: string;
  /** ISO 8601 in UTC. */
  date: string;
  readingMinutes: number;
  tags: string[];
  /** The authors' names. */
  authors: string[];
  cover?: ImageRef;
}

/** What the home preview needs beyond the post preview's data. */
export interface HomePreviewData {
  title: string;
  tagline: string;
  homeLayout: 'list' | 'cards' | 'minimal';
  /** The newest live public posts, as many as Settings → Layout offers by name. */
  posts: HomePreviewPost[];
  /** Each preset's sections, as Start from a preset writes them on Save (presets.ts). */
  presets: Record<string, unknown[]>;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;

/**
 * A section with the defaults layoutSchema fills, for what the editor holds before a save. The
 * editor's own fields keep values within the schema's rules; test/preview-home.test.ts checks these
 * defaults against the schema's.
 */
export function withDefaults(raw: Record<string, unknown>): HomeSection | null {
  switch (raw.type) {
    case 'intro':
      return { type: 'intro', note: str(raw.note) };
    case 'text':
      return { type: 'text', note: str(raw.note) };
    case 'subscribe':
      return { type: 'subscribe', heading: str(raw.heading), text: str(raw.text) };
    case 'featured':
      return {
        type: 'featured',
        post: str(raw.post, 'latest') || 'latest',
        style: oneOf(raw.style, FEATURED_STYLES, 'side'),
      };
    case 'posts':
      return {
        type: 'posts',
        from: str(raw.from, 'latest') || 'latest',
        style: oneOf(raw.style, POSTS_STYLES, 'list'),
        count:
          typeof raw.count === 'number' && Number.isInteger(raw.count) && raw.count >= 1
            ? Math.min(raw.count, HOME_POST_CAP)
            : 10,
        heading: str(raw.heading),
        more: typeof raw.more === 'boolean' ? raw.more : true,
      };
    case 'tags':
      return {
        type: 'tags',
        heading: str(raw.heading),
        tags: Array.isArray(raw.tags)
          ? raw.tags.filter((t): t is string => typeof t === 'string')
          : [],
      };
    default:
      return null;
  }
}

function formatDate(iso: string, preview: PreviewData, style: 'long' | 'short'): string {
  const options: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: preview.timezone }
      : { day: 'numeric', month: 'short', timeZone: preview.timezone };
  return escapeHtml(new Intl.DateTimeFormat(preview.language, options).format(new Date(iso)));
}

/** PostCard.astro */
function postCardHtml(
  post: HomePreviewPost,
  card: {
    layout: 'list' | 'cards' | 'minimal';
    compact: boolean;
    headingLevel: 2 | 3;
    eager: boolean;
  },
  preview: PreviewData,
): string {
  const style = card.compact ? 'compact' : card.layout;
  const h = `h${String(card.headingLevel)}`;
  const image =
    post.cover === undefined
      ? ''
      : style === 'cards'
        ? imgTag(post.cover, SIZES.card, card.eager)
        : style === 'compact'
          ? imgTag(post.cover, SIZES.thumb, card.eager)
          : '';
  const time = `<time datetime="${post.date}">${formatDate(post.date, preview, style === 'minimal' ? 'short' : 'long')}</time>`;
  const reading =
    style === 'list'
      ? `<span class="shell-reading-time"> · ${String(post.readingMinutes)} min read</span>`
      : '';
  const description =
    style === 'list' || style === 'cards'
      ? `<p class="shell-card-description">${escapeHtml(post.description)}</p>`
      : '';
  return `<article class="shell-card shell-card-${style}">${image}<${h} class="shell-card-title"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></${h}><p class="shell-card-meta">${time}${reading}</p>${description}</article>`;
}

/** FeaturedPost.astro */
function featuredHtml(
  post: HomePreviewPost,
  featured: {
    style: 'side' | 'stacked' | 'overlay';
    label: string;
    labelId: string;
    eager: boolean;
  },
  preview: PreviewData,
): string {
  const { style, label, labelId, eager } = featured;
  const classes = [
    'shell-featured',
    `shell-featured-${style}`,
    post.cover ? 'shell-featured-cover' : 'shell-featured-text-only',
  ].join(' ');
  const image =
    post.cover === undefined
      ? ''
      : imgTag(post.cover, style === 'side' ? SIZES.featuredSide : SIZES.wide, eager);
  const dek = post.subtitle
    ? `<p class="shell-featured-subtitle">${escapeHtml(post.subtitle)}</p>`
    : post.description
      ? `<p class="shell-featured-description">${escapeHtml(post.description)}</p>`
      : '';
  const names =
    post.authors.length > 0 ? `<span> · ${escapeHtml(post.authors.join(', '))}</span>` : '';
  return `<article class="${classes}">${image}<div class="shell-featured-text"><p class="shell-featured-label" id="${labelId}">${escapeHtml(label)}</p><h2 class="shell-featured-title"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></h2>${dek}<p class="shell-featured-meta"><time datetime="${post.date}">${formatDate(post.date, preview, 'long')}</time>${names}</p></div></article>`;
}

/** A warning from resolveHome, named by its section's place on the page rather than its file path. */
const sectionMessage = (warning: string) =>
  warning.replace(
    /^src\/settings\/layout\.json → home\.(\d+)\.\w+: /,
    (_, n: string) => `section ${String(Number(n) + 1)}: `,
  );

export interface HomePreviewOutput {
  /** The page's <main> content, as index.astro writes it. */
  main: string;
  page: string;
  notes: PreviewNote[];
}

/**
 * index.astro, for the sections the editor holds now. While Start from a preset holds a choice, the
 * preview draws that preset, because Save replaces the sections with it (applyLayoutPreset in
 * status.ts): Sveltia has no event that would replace them in the form any sooner.
 */
export function renderHomePreview(
  data: Record<string, unknown>,
  preview: PreviewData,
): HomePreviewOutput {
  const home = preview.home;
  const out: PreviewNote[] = [];
  const preset =
    typeof data.preset === 'string' && Object.hasOwn(home.presets, data.preset)
      ? data.preset
      : null;
  if (preset !== null) {
    out.push({
      level: 'info',
      message: `previewing the ${preset.charAt(0).toUpperCase()}${preset.slice(1)} preset. Save to use it; it replaces the sections below`,
    });
  }
  const raw =
    preset !== null
      ? (home.presets[preset] ?? [])
      : Array.isArray(data.home)
        ? (data.home as unknown[])
        : [];
  const sections: HomeSection[] = [];
  raw.forEach((item, index) => {
    const section =
      typeof item === 'object' && item !== null
        ? withDefaults(item as Record<string, unknown>)
        : null;
    if (section === null) {
      out.push({
        level: 'error',
        message: `section ${String(index + 1)}: expected a type: intro, featured, posts, subscribe, tags or text`,
      });
    } else {
      sections.push(section);
    }
  });
  const asked = postsAskedFor(sections);
  if (asked > HOME_POST_CAP) {
    out.push({
      level: 'error',
      message: `the sections show ${String(asked)} posts in all; at most ${String(HOME_POST_CAP)}, so the home page stays within its size budget. Lower a count, or remove a section`,
    });
  }
  if (sections.length === 0) {
    out.push({
      level: 'info',
      message:
        'with no sections, the home page follows Design → Home page, as shown. Add a section or choose a preset to change it',
    });
  }
  out.push({
    level: 'info',
    message: 'the posts shown are the ones published at the last rebuild',
  });

  const titleOf = (slug: string) => tagName(slug, preview.tagTitles[slug]);
  const resolved = resolveHome(
    sections.length > 0 ? sections : legacySections(home.homeLayout),
    home.posts,
    titleOf,
  );
  for (const warning of resolved.warnings)
    out.push({ level: 'warning', message: sectionMessage(warning) });

  const { firstImage, wide, hasIntro } = homeShape(
    resolved.sections,
    (post) => post.cover !== undefined,
  );
  const parts: string[] = [];
  if (!hasIntro) parts.push(`<h1 class="shell-home-title sr-only">${escapeHtml(home.title)}</h1>`);
  resolved.sections.forEach((section, index) => {
    const id = `shell-section-${String(index)}`;
    const heading = (text: string) =>
      `<h2 class="shell-section-heading" id="${id}">${escapeHtml(text)}</h2>`;
    switch (section.type) {
      case 'intro':
        parts.push(
          `<div class="shell-section shell-section-intro"><h1 class="shell-home-title">${escapeHtml(home.title)}</h1>${home.tagline ? `<p class="shell-home-tagline">${escapeHtml(home.tagline)}</p>` : ''}${section.note ? `<div class="shell-section-note">${noteHtml(section.note)}</div>` : ''}</div>`,
        );
        return;
      case 'text':
        parts.push(
          `<div class="shell-section shell-section-text"><div class="shell-section-note">${noteHtml(section.note)}</div></div>`,
        );
        return;
      case 'subscribe': {
        if (!preview.newsletter) return;
        const label = section.heading ? `aria-labelledby="${id}"` : 'aria-label="Subscribe"';
        const form = subscribeFormHtml(
          '/',
          preview.consentNoticeHtml,
          section.heading || section.text ? undefined : preview.subscribe,
        );
        parts.push(
          `<section class="shell-section shell-section-subscribe" ${label}>${section.heading ? heading(section.heading) : ''}${section.text ? `<p class="shell-section-lead">${escapeHtml(section.text)}</p>` : ''}${form}</section>`,
        );
        return;
      }
      case 'featured':
        parts.push(
          `<section class="shell-section shell-section-featured" aria-labelledby="${id}">${featuredHtml(section.post, { style: section.style, label: section.label, labelId: id, eager: index === firstImage?.section }, preview)}</section>`,
        );
        return;
      case 'posts': {
        const level = section.heading ? 3 : 2;
        const layout = section.style === 'compact' ? 'list' : section.style;
        const label = section.heading ? `aria-labelledby="${id}"` : 'aria-label="Latest posts"';
        const cards = section.posts
          .map((post, n) =>
            postCardHtml(
              post,
              {
                layout,
                compact: section.style === 'compact',
                headingLevel: level,
                eager: index === firstImage?.section && n === firstImage.post,
              },
              preview,
            ),
          )
          .join('');
        const more = section.more
          ? `<p class="shell-all-posts"><a href="${escapeHtml(section.more.href)}">${escapeHtml(section.more.label)}</a></p>`
          : '';
        parts.push(
          `<section class="shell-section shell-section-posts shell-home-posts" ${label}>${section.heading ? heading(section.heading) : ''}<div class="shell-list shell-list-${section.style}">${cards}</div>${more}</section>`,
        );
        return;
      }
      case 'tags': {
        const items = section.tags
          .map(
            (tag) =>
              `<li><a href="/tags/${escapeHtml(tag.slug)}/">${escapeHtml(tag.title)}</a> <span class="shell-count">${String(tag.count)} ${tag.count === 1 ? 'post' : 'posts'}</span></li>`,
          )
          .join('');
        parts.push(
          `<section class="shell-section shell-section-tags" aria-labelledby="${id}">${heading(section.heading)}<ul class="shell-tag-index">${items}</ul></section>`,
        );
        return;
      }
    }
  });
  const main = `<div class="${wide ? 'shell-wide' : 'shell-column'}">${parts.join('')}</div>`;
  const { frame } = preview;
  return {
    main,
    page: `${frame.skip}${frame.header}${frame.main}${main}</main>${frame.footer}`,
    notes: out,
  };
}
