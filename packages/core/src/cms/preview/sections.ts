// The home sections that aren't lists of posts, as HomeSection.astro writes them, and what the
// original home page and a look's share in the CMS preview (CP-0009, CP-0023).
import { noteHtml } from '../../layout/home.js';
import type { ResolvedSection } from '../../layout/resolve.js';
import { escapeHtml, subscribeFormHtml } from './page.js';
import type { PreviewData } from './types.js';

export function formatDate(iso: string, preview: PreviewData, style: 'long' | 'short'): string {
  const options: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: preview.timezone }
      : { day: 'numeric', month: 'short', timeZone: preview.timezone };
  return escapeHtml(new Intl.DateTimeFormat(preview.language, options).format(new Date(iso)));
}

export const headingHtml = (text: string, id: string): string =>
  `<h2 class="shell-section-heading" id="${id}">${escapeHtml(text)}</h2>`;

/** HomeSection.astro. `titled` is false when the header already holds the site's title. */
export function sectionHtml(
  section: Exclude<ResolvedSection<unknown>, { type: 'featured' | 'posts' }>,
  id: string,
  preview: PreviewData,
  titled = true,
): string {
  const { home } = preview;
  switch (section.type) {
    case 'intro': {
      const title = titled
        ? `<h1 class="shell-home-title">${escapeHtml(home.title)}</h1>${home.tagline ? `<p class="shell-home-tagline">${escapeHtml(home.tagline)}</p>` : ''}`
        : '';
      return `<div class="shell-section shell-section-intro">${title}${section.note ? `<div class="shell-section-note">${noteHtml(section.note)}</div>` : ''}</div>`;
    }
    case 'text':
      return `<div class="shell-section shell-section-text"><div class="shell-section-note">${noteHtml(section.note)}</div></div>`;
    case 'subscribe': {
      if (!preview.newsletter) return '';
      const label = section.heading ? `aria-labelledby="${id}"` : 'aria-label="Subscribe"';
      const form = subscribeFormHtml(
        '/',
        preview.consentNoticeHtml,
        section.heading || section.text ? undefined : preview.subscribe,
      );
      return `<section class="shell-section shell-section-subscribe" ${label}>${section.heading ? headingHtml(section.heading, id) : ''}${section.text ? `<p class="shell-section-lead">${escapeHtml(section.text)}</p>` : ''}${form}</section>`;
    }
    case 'tags': {
      const items = section.tags
        .map(
          (tag) =>
            `<li><a href="/tags/${escapeHtml(tag.slug)}/">${escapeHtml(tag.title)}</a> <span class="shell-count">${String(tag.count)} ${tag.count === 1 ? 'post' : 'posts'}</span></li>`,
        )
        .join('');
      return `<section class="shell-section shell-section-tags" aria-labelledby="${id}">${headingHtml(section.heading, id)}<ul class="shell-tag-index">${items}</ul></section>`;
    }
  }
}
