// The post and page markup of the CMS preview (Writer and CMS tab, Preview pane). Each *Html function
// mirrors one of core's components (Interfaces tab, Overridable components) and writes what Astro
// writes for it, and renderPreview puts them together as entry.astro does. tests/e2e/preview.spec.ts
// compares the result with the built pages, so the two can't drift apart unnoticed.
import { findImages, splitBody } from '../../content/body.js';
import { isoSeconds, resolveDateTime } from '../../content/dates.js';
import { tagName } from '../../content/slugs.js';
import { IMAGE_MESSAGES } from '../../content/image-messages.js';
import { replaceBodyImages, type ResolvedImage } from '../../images/body-images.js';
import { normalizeRelative, resolveImageSrc } from '../../images/image-src.js';
import { imgTag, SIZES } from '../../images/img-tag.js';
import { settle } from '../../markdown/settle.js';
import { FRAME_MESSAGES, resolveFrameSrc } from '../../markdown/simulation.js';
import { lookBody } from '../../looks/body.js';
import { groupFigures, photoRows, type FigureSegment } from '../../looks/flow.js';
import type { Look } from '../../looks/looks.js';
import { openerBox, openingFor, shaped } from '../../looks/opening.js';
import type { ImageRef, OverridableName } from '../../types.js';
import type { BodyResult, PreviewData, PreviewKind, PreviewNote, PreviewPost } from './types.js';

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  "'": '&#39;',
  '"': '&quot;',
};

/** Astro's escaping of text and attribute values. */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>'"]/g, (c) => ENTITIES[c] ?? c);

export interface AuthorLink {
  name: string;
  url: string;
}

/** Byline.astro */
export function bylineHtml(byline: {
  authors: AuthorLink[];
  date: Date;
  updated: Date | null;
  readingMinutes: number;
  timezone: string;
  language: string;
}): string {
  const { authors, date, updated, readingMinutes, timezone, language } = byline;
  const format = (d: Date) =>
    escapeHtml(
      new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: timezone,
      }).format(d),
    );
  const joiner = (index: number) =>
    index === 0 ? '' : index === authors.length - 1 ? ' and ' : ', ';
  // Each dot in a span that never wraps, joined to the item before it, as Byline.astro writes it.
  const dot = '<span class="shell-byline-dot"> ·</span> ';
  const by =
    authors.length > 0
      ? `<span>By ${authors
          .map((a, i) => `${joiner(i)}<a href="${escapeHtml(a.url)}">${escapeHtml(a.name)}</a>`)
          .join('')}${dot}</span>`
      : '';
  const changed =
    updated === null
      ? ''
      : `<span>${dot}<span class="shell-byline-part">Updated <time datetime="${isoSeconds(updated)}">${format(updated)}</time></span></span>`;
  return `<p class="shell-byline">${by}<time datetime="${isoSeconds(date)}">${format(date)}</time>${changed}<span class="shell-reading-time">${dot}<span class="shell-byline-part">${String(readingMinutes)} min read</span></span></p>`;
}

/** PostHeader.astro, with the label naming the post's first tag when it has one. */
export function postHeaderHtml(
  title: string,
  subtitle: string,
  byline: string,
  lead?: { url: string; name: string },
): string {
  const kicker =
    lead === undefined
      ? ''
      : `<p class="shell-post-kicker"><a href="${escapeHtml(lead.url)}">${escapeHtml(lead.name)}</a></p>`;
  const sub = subtitle === '' ? '' : `<p class="shell-post-subtitle">${escapeHtml(subtitle)}</p>`;
  return `<header class="shell-post-header">${kicker}<h1 class="shell-post-title">${escapeHtml(title)}</h1>${sub}${byline}</header>`;
}

/** Figure.astro */
export function figureHtml(
  image: ImageRef,
  options: { caption?: string; eager: boolean; sizes: string; className?: string },
): string {
  const { caption, eager, sizes, className } = options;
  const cls = className === undefined ? 'shell-figure' : `shell-figure ${className}`;
  const figcaption =
    caption === undefined || caption === ''
      ? ''
      : `<figcaption>${escapeHtml(caption)}</figcaption>`;
  return `<figure class="${cls}">${imgTag(image, sizes, eager)}${figcaption}</figure>`;
}

/** EmbedCard.astro */
export function embedCardHtml(card: {
  provider: 'youtube' | 'vimeo';
  url: string;
  title: string;
  thumbnail?: ImageRef;
}): string {
  const picture = card.thumbnail === undefined ? '' : imgTag(card.thumbnail, SIZES.narrow);
  const name = card.provider === 'youtube' ? 'YouTube' : 'Vimeo';
  return `<a class="shell-embed" href="${escapeHtml(card.url)}">${picture}<span class="shell-embed-title">${escapeHtml(card.title)}</span><span class="shell-embed-provider">Watch on ${name}</span></a>`;
}

const CALLOUT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'];

/** Callout.astro, with ProseBody's choice of kind. */
export function calloutHtml(kind: string, title: string, html: string): string {
  const k = CALLOUT_KINDS.includes(kind) ? kind : 'note';
  return `<div class="shell-callout shell-callout-${k}" role="note"><p class="shell-callout-title">${escapeHtml(title)}</p>${html}</div>`;
}

/** TagList.astro */
export function tagListHtml(
  tags: readonly string[],
  titles: Readonly<Record<string, string>> = {},
): string {
  if (tags.length === 0) return '';
  const items = tags
    .map(
      (slug) =>
        `<li><a href="${escapeHtml(`/tags/${slug}/`)}">${escapeHtml(tagName(slug, titles[slug]))}</a></li>`,
    )
    .join('');
  return `<ul class="shell-tags" aria-label="Tags">${items}</ul>`;
}

/** SubscribeForm.astro, inline, with the newsletter on, and the writer's words when given (CP-0010). */
export function subscribeFormHtml(
  source: string,
  consentNoticeHtml: string,
  words?: { heading: string; textHtml: string },
): string {
  const labelled = words === undefined ? '' : ' aria-labelledby="shell-subscribe-inline"';
  const opening =
    words === undefined
      ? ''
      : `<h2 class="shell-subscribe-heading" id="shell-subscribe-inline">${escapeHtml(words.heading)}</h2>${words.textHtml === '' ? '' : `<p class="shell-subscribe-text">${words.textHtml}</p>`}`;
  return `<form class="shell-subscribe shell-subscribe-inline" method="post" action="/api/subscribe"${labelled}>${opening}<div class="shell-subscribe-row"><label for="shell-email-inline">Email address</label><input id="shell-email-inline" type="email" name="email" autocomplete="email" required maxlength="254"><button class="shell-button" type="submit">Subscribe</button></div><input type="hidden" name="source" value="${escapeHtml(source)}"><div class="shell-honeypot" aria-hidden="true"><label>Leave this empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div><div class="shell-consent">${consentNoticeHtml}</div></form>`;
}

/** PostFooter.astro */
export function postFooterHtml(footer: {
  tags: readonly string[];
  /** Tag titles by slug, for tags with an entry (CP-0009). */
  tagTitles?: Readonly<Record<string, string>>;
  subscribe: string;
  previous: PreviewPost | undefined;
  next: PreviewPost | undefined;
}): string {
  const { previous, next } = footer;
  const link = (post: PreviewPost, rel: 'prev' | 'next') =>
    `<a class="shell-post-nav-${rel === 'prev' ? 'previous' : 'next'}" href="${escapeHtml(post.url)}" rel="${rel}"><span>${rel === 'prev' ? 'Previous' : 'Next'}</span>${escapeHtml(post.title)}</a>`;
  const nav =
    previous === undefined && next === undefined
      ? ''
      : `<nav class="shell-post-nav" aria-label="More posts">${previous ? link(previous, 'prev') : ''}${next ? link(next, 'next') : ''}</nav>`;
  return `<footer class="shell-post-footer">${tagListHtml(footer.tags, footer.tagTitles)}${footer.subscribe}${nav}</footer>`;
}

/** A line inside the page that the published page doesn't have, styled apart by preview.css. */
export const noteHtml = (text: string): string =>
  `<p class="shell-preview-note">${escapeHtml(text)}</p>`;

/** The size of the picture at an address the editor gave, or zeros when it isn't known. */
export type Measure = (url: string) => Promise<{ width: number; height: number }>;
const NO_SIZE = { width: 0, height: 0 };
const unmeasured: Measure = () => Promise.resolve(NO_SIZE);

/** ProseBody.astro: images resolved, then the body split at its figures, embeds and callouts. */
export async function proseHtml(
  html: string,
  options: {
    sizes: string;
    resolve: (src: string, alt: string) => ResolvedImage;
    look?: Look | undefined;
    measure?: Measure | undefined;
  },
): Promise<string> {
  const { look, measure = unmeasured } = options;
  const resolved = await replaceBodyImages(html, options.resolve, options.sizes);
  const sizeOf = async (segment: FigureSegment) => {
    const image = resolved.figures.get(segment.image.raw);
    return image?.kind === 'image' ? measure(image.ref.src) : NO_SIZE;
  };
  const figure = async (segment: FigureSegment): Promise<string> => {
    const image = resolved.figures.get(segment.image.raw);
    if (image === undefined || image.kind === 'link') {
      return `<p><a href="${escapeHtml(segment.image.src)}">Image: ${escapeHtml(segment.image.alt)}</a></p>`;
    }
    const ref = look === undefined ? image.ref : shaped(image.ref, await sizeOf(segment));
    return figureHtml(ref, {
      ...(segment.image.caption === null ? {} : { caption: segment.image.caption }),
      eager: false,
      sizes: options.sizes,
    });
  };
  /** Neighbouring pictures under a look: rows of equal height, or tiles. */
  const plates = async (figures: FigureSegment[]): Promise<string> => {
    if (look?.gallery !== 'rows') return (await Promise.all(figures.map(figure))).join('');
    const items = await Promise.all(
      figures.map(async (item) => ({ item, ...(await sizeOf(item)) })),
    );
    const rows = photoRows(items, look.count.row).map(async (row) => {
      if ('alone' in row) return figure(row.alone);
      const cells = row.figures.map(
        async ({ item, ratio }) =>
          `<div style="--_ratio:${String(ratio)}">${await figure(item)}</div>`,
      );
      return `<div class="shell-strip" style="--_span:${String(row.span)}rem">${(await Promise.all(cells)).join('')}</div>`;
    });
    return (await Promise.all(rows)).join('');
  };
  const split = splitBody(resolved.html);
  const segments = look === undefined ? split : groupFigures(split);
  const parts = segments.map(async (segment) => {
    if (segment.type === 'html') return segment.html;
    if (segment.type === 'figure') return figure(segment);
    if (segment.type === 'plates')
      return `<div class="shell-plates">${await plates(segment.figures)}</div>`;
    if (segment.type === 'embed') {
      const name = segment.provider === 'youtube' ? 'YouTube' : 'Vimeo';
      return (
        embedCardHtml({ provider: segment.provider, url: segment.url, title: `Video on ${name}` }) +
        noteHtml(`The video's title and picture appear on the published page.`)
      );
    }
    return calloutHtml(segment.kind, segment.title, segment.html);
  });
  return `<div class="shell-prose">${(await Promise.all(parts)).join('')}</div>`;
}

/**
 * An <iframe> left in a body comes from an allowed origin and shows on the published page, but
 * /admin's policy loads no outside frame, so the preview says where it goes instead.
 */
export function withoutFrames(html: string): string {
  return html.replace(/<iframe\b[^>]*>(?:<\/iframe>)?/gi, (tag) => {
    const src = /\ssrc="([^"]*)"/i.exec(tag)?.[1] ?? '';
    let host = src;
    try {
      host = new URL(src.replace(/&amp;/g, '&')).host;
    } catch {
      // Not a web address: the cleaner already turned such frames into links.
    }
    return noteHtml(`A frame from ${host} shows here on the published page.`);
  });
}

const PART_NAMES: Partial<Record<OverridableName, string>> = {
  PostHeader: 'the post header',
  Byline: 'the byline',
  Figure: 'images',
  EmbedCard: 'video cards',
  Callout: 'callouts',
  TagList: 'the tags',
  SubscribeForm: 'the subscribe form',
  PostFooter: 'the end of the post',
};
const PAGE_PARTS: readonly OverridableName[] = ['Figure', 'EmbedCard', 'Callout'];

export interface PreviewInput {
  kind: PreviewKind;
  /** The entry's fields as the editor holds them, with lists as arrays. */
  data: Record<string, unknown>;
  /** The entry's folder name, or '' for a new entry. */
  slug: string;
  body: BodyResult;
  /** The address of the editor's file for an image path, or undefined when it has none. */
  asset: (path: string) => string | undefined;
  /** Needed only under a look, which arranges pictures by their shape. */
  measure?: Measure;
  preview: PreviewData;
  now: Date;
}

export interface PreviewOutput {
  /** The <article> element, as the published page has it. */
  article: string;
  /** Everything inside <body>: the site header, the article and the footer. */
  page: string;
  hasMath: boolean;
  blocks: string[];
  notes: PreviewNote[];
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];

/** A post or page as entry.astro builds it, from what the editor holds now. */
export async function renderPreview(input: PreviewInput): Promise<PreviewOutput> {
  const { kind, data, body, asset, preview, measure = unmeasured } = input;
  const { look } = preview;
  const notes: PreviewNote[] = [];
  const isPost = kind === 'posts';
  const width = isPost ? preview.postWidth : data.layout === 'wide' ? 'wide' : 'narrow';
  const sizes = width === 'wide' ? SIZES.wide : SIZES.narrow;
  const title = text(data.title);

  // The loader's image checks, with the editor's files in place of the repository's. A new post
  // has no folder yet; any name gives the same answers for its own images.
  const folder = isPost ? input.slug || 'new-post' : null;
  for (const image of findImages(body.html)) {
    if (image.alt.trim() === '') notes.push({ level: 'warning', message: IMAGE_MESSAGES.noAlt() });
    // An upload has a temporary address until the save names its file, so only its file is checked.
    const unsaved = image.src.startsWith('blob:');
    const resolved = unsaved ? null : resolveImageSrc(image.src, folder);
    if (resolved?.kind === 'external') {
      notes.push({ level: 'warning', message: IMAGE_MESSAGES.external(image.src) });
    } else if (resolved?.kind === 'invalid') {
      notes.push({ level: 'error', message: resolved.message });
    } else if (asset(image.src) === undefined) {
      notes.push({ level: 'error', message: IMAGE_MESSAGES.missing(image.src) });
    }
  }
  for (const message of body.warnings) notes.push({ level: 'warning', message });
  // A simulation's file, by the build's rules (content/frames.ts). It never runs here: /admin holds
  // the writer's sign-in, so only the published page's sealed frame opens it.
  for (const src of body.simulations ?? []) {
    const resolved = src.startsWith('blob:') ? null : resolveFrameSrc(src, folder);
    if (resolved !== null && 'problem' in resolved)
      notes.push({ level: 'warning', message: resolved.problem });
    else if (asset(src) === undefined)
      notes.push({ level: 'warning', message: FRAME_MESSAGES.missing(src) });
  }
  if ((body.simulations ?? []).length > 0)
    notes.push({
      level: 'info',
      message: 'A simulation starts only on the published page. The preview shows its picture.',
    });

  if (body.sealed === true)
    notes.push({
      level: 'info',
      message:
        'A block with its own code starts only on the published page. The preview shows its picture.',
    });

  const resolve = (src: string, alt: string): ResolvedImage =>
    resolveImageSrc(src, folder).kind === 'external'
      ? { kind: 'link', href: src, alt }
      : { kind: 'image', ref: { src: asset(src) ?? src, srcset: '', width: 0, height: 0, alt } };
  // Settled as the build settles it (settle.ts): an event that has ended is marked, and dates
  // that have passed are gone.
  const settled = settle(body.html, input.now);
  const flowed =
    look === undefined
      ? { html: settled, margin: false, rtl: false }
      : lookBody(settled, {
          look: look.look,
          events: body.events ?? [],
          language: preview.language,
          translation: data.translation,
        });
  const prose = withoutFrames(
    await proseHtml(flowed.html, { sizes, resolve, look: look?.look, measure }),
  );
  const opening = `<article class="${width === 'wide' || (isPost && look) ? 'shell-wide' : 'shell-column'}"${flowed.rtl ? ' dir="rtl"' : ''}>`;

  let article: string;
  if (isPost) {
    const tz = preview.timezone;
    const date = resolveDateTime(text(data.date), tz) ?? input.now;
    const updated = text(data.updated) === '' ? null : resolveDateTime(text(data.updated), tz);
    const keys = strings(data.authors);
    const authors = (keys.length > 0 ? keys : [preview.siteAuthor]).map((key) => ({
      name: preview.authors[key] ?? key,
      url: `/authors/${key}/`,
    }));
    const byline = bylineHtml({
      authors,
      date,
      updated,
      readingMinutes: body.readingMinutes,
      timezone: tz,
      language: preview.language,
    });

    let cover = '';
    let shape: { width: number; height: number } | undefined;
    const coverPath = text(data.cover);
    if (coverPath !== '') {
      const src = asset(coverPath);
      if (src === undefined) {
        notes.push({
          level: 'error',
          message: `cover: the image ./${normalizeRelative(coverPath)} is missing. Upload it again or remove it`,
        });
      } else {
        if (text(data.coverAlt).trim() === '') {
          notes.push({
            level: 'error',
            message: 'coverAlt: required when cover is set. Describe the image in a sentence',
          });
        }
        const ref = { src, srcset: '', width: 0, height: 0, alt: text(data.coverAlt) };
        if (look) shape = await measure(src);
        cover = figureHtml(look ? shaped(ref, shape) : ref, {
          eager: true,
          sizes,
          className: 'shell-post-cover',
        });
      }
    }

    const id = text(data.id);
    const tags = strings(data.tags);
    const isPublic = data.visibility !== 'unlisted';
    let previous: PreviewPost | undefined;
    let next: PreviewPost | undefined;
    if (isPublic) {
      // getPosts' order: newest first, then by id, with this post where its date puts it.
      const self: PreviewPost = { id, title, url: '', date: date.toISOString(), tags };
      const list = [...preview.posts.filter((p) => p.id !== id), self].sort(
        (a, b) =>
          Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      );
      const index = list.indexOf(self);
      previous = list[index + 1];
      next = index > 0 ? list[index - 1] : undefined;
    }
    const slug = text(data.slug) || input.slug;
    const subscribe =
      preview.newsletter && isPublic
        ? subscribeFormHtml(`/${slug}/`, preview.consentNoticeHtml, preview.subscribe)
        : '';

    const first = tags[0];
    const lead =
      first === undefined
        ? undefined
        : { url: `/tags/${first}/`, name: tagName(first, preview.tagTitles[first]) };
    const header = postHeaderHtml(title, text(data.subtitle), byline, lead);
    let top = header + cover;
    if (look) {
      const box = openerBox(look.look, openingFor(look, shape, data.composition), title);
      top = `<div class="${box.className}" style="${box.style}">${box.pictureFirst ? cover + header : top}</div>`;
    }
    article = `${opening}${top}<div class="shell-post-body${flowed.margin ? ' shell-with-notes' : ''}">${prose}</div>${postFooterHtml({ tags, tagTitles: preview.tagTitles, subscribe, previous, next })}</article>`;
  } else {
    article = `${opening}<h1 class="shell-page-title">${escapeHtml(title)}</h1><div class="shell-page-body">${prose}</div></article>`;
  }

  const parts = (isPost ? Object.keys(PART_NAMES) : PAGE_PARTS) as OverridableName[];
  const own = preview.overridden.filter((name) => parts.includes(name));
  if (own.length > 0) {
    notes.push({
      level: 'info',
      message: `This site draws ${own.map((name) => PART_NAMES[name] ?? name).join(', ')} in its own way; the preview shows the standard design for those parts.`,
    });
  }

  const { frame } = preview;
  const bare = !isPost && data.layout === 'bare';
  const page = bare
    ? `${frame.skip}${frame.main}${article}</main>`
    : `${frame.skip}${frame.header}${frame.main}${article}</main>${frame.footer}`;
  return { article, page, hasMath: body.hasMath, blocks: body.blocks ?? [], notes };
}
