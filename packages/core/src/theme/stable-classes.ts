// The stable class names (CP-0005; §10.2; Interfaces tab, Stable class names). Each keeps its name
// and the element it marks through every 1.x release, so CSS that selects it survives upgrades
// (§16.4). A rename or removal waits for a major version. Every other shell- class is internal.
// Inside .shell-prose, the dialect's own elements (h2 to h4, p, a, lists, blockquote, figure, img,
// table, pre, code) are stable too.
export const STABLE_CLASSES = {
  everyPage: [
    'shell-header',
    'shell-site-title',
    'shell-nav',
    'shell-main',
    'shell-footer',
    'shell-column',
    'shell-wide',
    'shell-button',
  ],
  home: [
    'shell-home-title',
    'shell-home-tagline',
    'shell-home-posts',
    'shell-list',
    'shell-list-list',
    'shell-list-cards',
    'shell-list-minimal',
    'shell-card',
    'shell-card-title',
    'shell-card-meta',
    'shell-card-description',
    // CP-0009: each home section's outer element.
    'shell-section',
    'shell-section-intro',
    'shell-section-featured',
    'shell-section-posts',
    'shell-section-subscribe',
    'shell-section-tags',
    'shell-section-text',
  ],
  post: [
    'shell-post-header',
    'shell-post-title',
    'shell-post-subtitle',
    'shell-byline',
    'shell-reading-time',
    'shell-post-cover',
    'shell-post-body',
    'shell-prose',
    'shell-post-footer',
    'shell-tags',
    'shell-post-nav',
    'shell-more-posts',
  ],
  page: ['shell-page-title', 'shell-page-body'],
  insidePosts: [
    'shell-figure',
    'shell-callout',
    'shell-callout-title',
    'shell-embed',
    'shell-table',
  ],
  lists: [
    'shell-archive',
    'shell-archive-list',
    'shell-tag-index',
    'shell-author',
    'shell-author-bio',
    'shell-author-links',
  ],
  subscribe: ['shell-subscribe', 'shell-consent'],
} as const;

export const STABLE_CLASS_LIST: readonly string[] = Object.values(STABLE_CLASSES).flat();
