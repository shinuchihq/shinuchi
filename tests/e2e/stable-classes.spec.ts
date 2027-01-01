// The stable class names on the built example's pages (CP-0005; Interfaces tab, Stable class names).
// A writer's custom.css and shared designs select these, so each page type must still carry its
// classes. The few that need settings the example doesn't use are checked in core's unit test
// (packages/core/test/stable-classes.test.ts).
import { readFileSync } from 'node:fs';
import { expect, test } from './test.js';

// The list's own file, read as text: it belongs to core's TypeScript project, not this one.
const STABLE_CLASS_LIST = [
  ...readFileSync('packages/core/src/theme/stable-classes.ts', 'utf8').matchAll(
    /'(shell-[a-z-]+)'/g,
  ),
].map((m) => m[1] ?? '');

const ON_PAGES: Record<string, string[]> = {
  '/': [
    'shell-header',
    'shell-site-title',
    'shell-nav',
    'shell-main',
    'shell-footer',
    'shell-column',
    'shell-wide',
    'shell-home-title',
    'shell-home-tagline',
    'shell-home-posts',
    'shell-list',
    'shell-list-list',
    'shell-card',
    'shell-card-title',
    'shell-card-meta',
    'shell-card-description',
    'shell-reading-time',
    'shell-section',
    'shell-section-intro',
    'shell-section-posts',
  ],
  '/reference-post/': [
    'shell-post-header',
    'shell-post-title',
    'shell-post-subtitle',
    'shell-byline',
    'shell-post-cover',
    'shell-post-body',
    'shell-prose',
    'shell-post-footer',
    'shell-tags',
    'shell-post-nav',
    'shell-figure',
    'shell-callout',
    'shell-callout-title',
    'shell-table',
    'shell-block-contents',
  ],
  '/colophon/': ['shell-block-explorer'],
  '/field-notes/': [
    'shell-embed',
    'shell-block',
    'shell-block-chart',
    'shell-block-details',
    'shell-block-button',
    'shell-block-menu',
    'shell-block-gallery',
    'shell-block-stepper',
    'shell-block-event',
    'shell-block-place',
  ],
  '/unlisted-note/': ['shell-block-compare', 'shell-block-recipe', 'shell-block-simulation'],
  '/about/': ['shell-page-title', 'shell-page-body'],
  '/archive/': ['shell-archive', 'shell-archive-list'],
  '/tags/': ['shell-tag-index'],
  '/authors/ada/': ['shell-author', 'shell-author-bio', 'shell-author-links'],
};

// The example has the newsletter off, uses the list layout with no layout.json, and has no tag with
// over 50 posts. scripts/check-layouts.mjs builds the other home sections. It has no look either,
// which is what the last four need (CP-0023).
const UNIT_TEST_ONLY = [
  'shell-button',
  'shell-subscribe',
  'shell-consent',
  'shell-list-cards',
  'shell-list-minimal',
  'shell-more-posts',
  'shell-section-featured',
  'shell-section-subscribe',
  'shell-section-tags',
  'shell-section-text',
  'shell-opener',
  'shell-noted',
  'shell-notes',
  'shell-plates',
];

test('the pages below and the unit test cover every stable class', () => {
  const covered = new Set([...Object.values(ON_PAGES).flat(), ...UNIT_TEST_ONLY]);
  expect([...covered].sort()).toEqual([...STABLE_CLASS_LIST].sort());
});

for (const [path, names] of Object.entries(ON_PAGES)) {
  test(`${path} carries its stable classes`, async ({ page }) => {
    await page.goto(path);
    const missing: string[] = [];
    for (const name of names) {
      if ((await page.locator(`.${name}`).count()) === 0) missing.push(name);
    }
    expect(missing).toEqual([]);
  });
}
