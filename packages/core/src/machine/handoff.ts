// The build handoff (Build tab, Machine files; D21). Some of what astro:build:done needs only the
// page render can make, because only it can read the content collections: the private outbox, the
// redirects, the emails, the social cards, the feed, the draft check and the CMS preview's posts.
// Pages write each as /_shell/_private/<name>.json; astro:build:done reads them all back with
// takeHandoff() and removes the folder before anything can upload it. Each file's name and shape
// are declared here once, and internal.ts's producers are typed against them.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CardInput } from '../cards/card.js';
import type { PreviewContent } from '../cms/preview/data.js';
import type { PrivateEmail } from '../email/outbox.js';
import type { FeedImages } from '../markdown/feed.js';
import type { FeedChannel, FeedItem } from './feed.js';
import type { PrivateOutbox } from './files.js';
import type { RedirectRule } from './redirects.js';

export interface PrivateFeed {
  math: boolean;
  channel: FeedChannel;
  items: (Omit<FeedItem, 'html'> & {
    markdown: string;
    images: FeedImages;
    /** The ids of its recipes that have a print page (CP-0007). */
    recipes: string[];
    /** The ids of its events that have a calendar file (CP-0007). */
    events?: string[];
  })[];
}

/** What each private file holds. */
export interface Handoff {
  outbox: PrivateOutbox;
  redirects: { rules: RedirectRule[]; livePaths: string[] };
  email: PrivateEmail;
  cards: CardInput[];
  feed: PrivateFeed;
  /** Drafts' text for the privacy check, and the source files of every post and page not live. */
  check: {
    /** Each live page with a block script, and the entry scripts it loads (CP-0007). */
    blockScripts?: Record<string, string[]>;
    drafts: { id: string; text: string }[];
    draftFiles: string[];
    /** The sealed frames of live posts and pages, and the pages that open one (CP-0007). */
    frames?: { hash: string; file: string; settings?: string }[];
    framePages?: string[];
  };
  preview: PreviewContent;
  /**
   * The blocks modules draw for email and feeds, by blockKey (CP-0008). Pages write only the keys, in
   * order; takeHandoff reads the HTML each names from blocks/<n>/index.html.
   */
  blocks: { key: string; html?: string }[];
}

export type HandoffName = keyof Handoff;

/** One entry per Handoff key, so a key added there and not here fails to type-check. */
const NAMES: Record<HandoffName, true> = {
  outbox: true,
  redirects: true,
  email: true,
  cards: true,
  feed: true,
  check: true,
  preview: true,
  blocks: true,
};

export const HANDOFF_NAMES = Object.keys(NAMES) as HandoffName[];

/** Where pages write the files, under dist/. */
export const HANDOFF_DIR = '_shell/_private';

/** The files the build can't go on without; the rest have an empty default. */
const REQUIRED: readonly HandoffName[] = ['outbox', 'redirects', 'email', 'feed'];

/**
 * Reads every private file from dist/, then removes the folder whatever it held, even when a file
 * can't be read. A required file that is missing or isn't valid JSON is named in `missing`, which
 * only a bug in Shinuchi can cause.
 */
export function takeHandoff(
  dist: string,
): { missing: []; handoff: Handoff } | { missing: HandoffName[] } {
  const dir = join(dist, HANDOFF_DIR);
  const read = (name: HandoffName): unknown => {
    const file = join(dir, `${name}.json`);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as unknown;
    } catch {
      return null;
    }
  };
  let found: { [K in HandoffName]: Handoff[K] | null };
  try {
    found = Object.fromEntries(HANDOFF_NAMES.map((name) => [name, read(name)])) as typeof found;
    found.blocks = (found.blocks ?? []).flatMap(({ key }, n) => {
      const file = join(dir, 'blocks', String(n), 'index.html');
      const html = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
      return html === '' ? [] : [{ key, html }];
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const missing = REQUIRED.filter((name) => found[name] === null);
  if (missing.length > 0) return { missing };
  return {
    missing: [],
    handoff: {
      outbox: found.outbox as PrivateOutbox,
      redirects: found.redirects as Handoff['redirects'],
      email: found.email as PrivateEmail,
      cards: found.cards ?? [],
      feed: found.feed as PrivateFeed,
      check: { drafts: [], draftFiles: [], ...found.check },
      preview: found.preview ?? {
        authors: {},
        tagTitles: {},
        posts: [],
        homePosts: [],
        samples: [],
      },
      blocks: found.blocks,
    },
  };
}
