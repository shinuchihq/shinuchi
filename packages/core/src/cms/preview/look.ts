// The home page and the archive of a look (CP-0023), as LookHome.astro, LookLead.astro,
// LookPosts.astro, LookList.astro and ArchiveList.astro write them, for Settings → Layout's preview
// and the Design screen. scripts/check-looks.mjs compares them with the built pages.
import { yearIn } from '../../content/reader.js';
import { imgTag } from '../../images/img-tag.js';
import { firstImage } from '../../layout/home.js';
import type { ResolvedSection } from '../../layout/resolve.js';
import { isRtl } from '../../looks/flow.js';
import { homeRows, inPairs } from '../../looks/home.js';
import type { Look } from '../../looks/looks.js';
import {
  listSizes,
  openerBox,
  openingFor,
  shaped,
  spreadShare,
  thumbnailSizes,
} from '../../looks/opening.js';
import type { ChosenLook } from '../../looks/read.js';
import type { HomePreviewPost } from './home.js';
import { escapeHtml } from './page.js';
import { formatDate, headingHtml, sectionHtml } from './sections.js';
import type { PreviewData } from './types.js';

type Sections = readonly ResolvedSection<HomePreviewPost>[];

const dir = (text: string): string => (isRtl(text) ? ' dir="rtl"' : '');

/** PostCard.astro with `pictureSizes`: the one card every list of a look has. */
function cardHtml(
  post: HomePreviewPost,
  level: 2 | 3,
  eager: boolean,
  sizes: string,
  preview: PreviewData,
): string {
  const h = `h${String(level)}`;
  const picture = post.cover === undefined ? '' : imgTag(shaped(post.cover), sizes, eager);
  const description = post.description
    ? `<p class="shell-card-description"${dir(post.description)}>${escapeHtml(post.description)}</p>`
    : '';
  return `<article class="shell-card shell-card-look">${picture}<${h} class="shell-card-title"${dir(post.title)}><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></${h}>${description}<p class="shell-card-meta"><time datetime="${post.date}">${formatDate(post.date, preview, 'long')}</time><span class="shell-reading-time"> · ${String(post.readingMinutes)} min read</span></p></article>`;
}

/** LookList.astro */
function listHtml(
  posts: readonly HomePreviewPost[],
  look: Look,
  level: 2 | 3,
  eagerAt: number | undefined,
  preview: PreviewData,
): string {
  const { sizes } = listSizes(look.posts);
  const card = (post: HomePreviewPost, n: number) => {
    const eager = n === eagerAt;
    return cardHtml(post, level, eager, eager ? sizes : `auto, ${sizes}`, preview);
  };
  const cards =
    look.posts === 'spreads'
      ? inPairs(posts).map((pair, g) => {
          const left = spreadShare(
            pair.map(({ title, cover }) => ({ title, picture: cover !== undefined })),
          );
          const style =
            left === undefined
              ? ''
              : ` style="--_left:${String(left)}fr;--_right:${String(100 - left)}fr"`;
          return `<div class="shell-spread"${style}>${pair.map((post, n) => card(post, 2 * g + n)).join('')}</div>`;
        })
      : posts.map(card);
  return `<div class="shell-list shell-list-cards">${cards.join('')}</div>`;
}

/** LookPosts.astro */
function postsHtml(
  section: Extract<Sections[number], { type: 'posts' }>,
  look: Look,
  at: { id: string; beside: boolean; eagerAt: number | undefined },
  preview: PreviewData,
): string {
  const { heading, posts, more } = section;
  const split = at.beside ? look.count.beside : posts.length;
  const rest = posts.slice(split);
  const level = heading ? 3 : 2;
  const all = more
    ? `<p class="shell-all-posts"><a href="${escapeHtml(more.href)}">${escapeHtml(more.label)}</a></p>`
    : '';
  const label = heading ? `aria-labelledby="${at.id}"` : 'aria-label="Latest posts"';
  const first = `<section class="shell-section shell-section-posts shell-home-posts" ${label}>${heading ? headingHtml(heading, at.id) : ''}${listHtml(posts.slice(0, split), look, level, at.eagerAt, preview)}${rest.length === 0 ? all : ''}</section>`;
  if (rest.length === 0) return first;
  return `${first}<section class="shell-continued" aria-label="${heading ? `${escapeHtml(heading)}, continued` : 'More posts'}">${listHtml(rest, look, level, at.eagerAt === undefined ? undefined : at.eagerAt - split, preview)}${all}</section>`;
}

/** LookLead.astro, in its section. */
function leadHtml(
  section: Extract<Sections[number], { type: 'featured' }>,
  chosen: ChosenLook,
  at: { id: string; beside: boolean; eagerAt: number | undefined },
  preview: PreviewData,
): string {
  const { post, label } = section;
  const box = openerBox(
    chosen.look,
    openingFor(chosen, post.cover, post.composition),
    post.title,
    at.beside ? 'beside' : 'lead',
  );
  const picture =
    post.cover === undefined ? '' : imgTag(shaped(post.cover), box.sizes, at.eagerAt !== undefined);
  const under = post.subtitle || post.description;
  const names =
    post.authors.length > 0 ? `<span> · ${escapeHtml(post.authors.join(', '))}</span>` : '';
  const words = `<div class="shell-lead-text"><p class="shell-lead-label" id="${at.id}">${escapeHtml(label)}</p><h2 class="shell-lead-title"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></h2>${under ? `<p class="shell-lead-subtitle">${escapeHtml(under)}</p>` : ''}<p class="shell-lead-meta"><time datetime="${post.date}">${formatDate(post.date, preview, 'long')}</time>${names}</p></div>`;
  return `<section class="shell-section shell-section-featured" aria-labelledby="${at.id}"><article class="shell-lead ${box.className}" style="${box.style}"${dir(post.title)}>${box.pictureFirst ? picture + words : words + picture}</article></section>`;
}

/** The header of a look's home page (Header.astro): the title is the page's h1. */
function homeHeaderHtml(header: string, tagline: string): string {
  return header.replace(
    /<a class="shell-site-title"[\s\S]*?<\/a>/,
    (link) =>
      `<h1 class="shell-home-title">${link}</h1>${tagline ? `<p class="shell-home-tagline">${escapeHtml(tagline)}</p>` : ''}`,
  );
}

/** index.astro and LookHome.astro: the page's <main> content, and the site's header above it. */
export function lookHomeHtml(
  sections: Sections,
  chosen: ChosenLook,
  preview: PreviewData,
): { main: string; header: string } {
  const { home, frame } = preview;
  const titled = !preview.overridden.includes('Header');
  const hasIntro = sections.some(({ type }) => type === 'intro');
  const first = firstImage(
    sections,
    (post) => post.cover !== undefined,
    () => true,
  );
  const place = (index: number, beside: boolean) => ({
    id: id(index),
    beside,
    eagerAt: index === first?.section ? first.post : undefined,
  });
  const id = (index: number) => `shell-section-${String(index)}`;
  const parts = homeRows(sections, chosen.look).map((row) => {
    const { index } = row;
    const at = place(index, row.type === 'beside');
    if (row.type === 'beside')
      return `<div class="shell-beside">${leadHtml(row.lead, chosen, at, preview)}${postsHtml(row.posts, chosen.look, place(index + 1, true), preview)}</div>`;
    const { section } = row;
    if (section.type === 'featured') return leadHtml(section, chosen, at, preview);
    if (section.type === 'posts') return postsHtml(section, chosen.look, at, preview);
    if (section.type === 'intro' && titled && !section.note) return '';
    return sectionHtml(section, at.id, preview, !titled);
  });
  const hidden =
    titled || hasIntro ? '' : `<h1 class="shell-home-title sr-only">${escapeHtml(home.title)}</h1>`;
  return {
    main: `<div class="shell-wide">${hidden}${parts.join('')}</div>`,
    header: titled ? homeHeaderHtml(frame.header, hasIntro ? home.tagline : '') : frame.header,
  };
}

/**
 * archive.astro and ArchiveList.astro, over the posts the preview has: the page's <main> content, in
 * a look or in the original design.
 */
export function archiveHtml(look: Look | undefined, preview: PreviewData): string {
  const groups: { year: number; posts: HomePreviewPost[] }[] = [];
  for (const post of preview.home.posts) {
    const year = yearIn(new Date(post.date), preview.timezone);
    const last = groups.at(-1);
    if (last?.year === year) last.posts.push(post);
    else groups.push({ year, posts: [post] });
  }
  const pictures = look?.archive === 'contact';
  const years =
    look !== undefined && groups.length > 1 && !preview.overridden.includes('ArchiveList')
      ? `<nav class="shell-years" aria-label="Years">${groups.map(({ year }) => `<a href="#year-${String(year)}">${String(year)}</a>`).join('')}</nav>`
      : '';
  const item = (post: HomePreviewPost) => {
    const picture =
      pictures && post.cover !== undefined
        ? imgTag(shaped({ ...post.cover, alt: '' }), `auto, ${thumbnailSizes(post.cover)}`)
        : '';
    return `<li>${picture}<time datetime="${post.date}">${formatDate(post.date, preview, 'short')}</time><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></li>`;
  };
  const list = groups
    .map(
      ({ year, posts }) =>
        `<section aria-labelledby="year-${String(year)}"><h2 id="year-${String(year)}">${String(year)} <span class="shell-count">${String(posts.length)} ${posts.length === 1 ? 'post' : 'posts'}</span></h2><ul class="shell-archive-list">${posts.map(item).join('')}</ul></section>`,
    )
    .join('');
  return `<div class="${look === undefined ? 'shell-column' : 'shell-wide'}"><h1 class="shell-page-title">Archive</h1>${years}${groups.length > 0 ? `<div class="shell-archive">${list}</div>` : '<p>No posts yet.</p>'}</div>`;
}
