// The build's side of the Design screen (CP-0023; Writer and CMS tab, Design screen): what
// /admin/design/data.json holds beside the CMS preview's own data, so the screen can draw the site in
// any look without a build.
import type { EventFact } from '../../markdown/event.js';
import { topRules } from '../../looks/unused.js';
import type { Settings } from '../../settings/schemas.js';
import type { ImageRef, ThemeDefaults } from '../../types.js';

/** A live post as the screen draws it: its body as the Markdown step left it, its pictures ready. */
export interface SamplePost {
  slug: string;
  /** Its front matter, as far as a page shows it. */
  data: Record<string, unknown>;
  html: string;
  readingMinutes: number;
  hasMath: boolean;
  blocks: string[];
  events: EventFact[];
  /** Each picture by its path in the post. */
  images: Record<string, Pick<ImageRef, 'src' | 'width' | 'height'>>;
}

/** The site's stylesheet around the two parts a look changes: the tokens and the look's own CSS. */
export interface CssAround {
  /** Core's rules. */
  before: string;
  /** What the site adds: the CSS of its own components, its theme's, and custom.css. */
  after: string;
  /** custom.css alone, on a site with a theme: a look, and any other theme, leaves that one's out. */
  own?: string;
}

export interface DesignData {
  version: 1;
  /** src/settings/design.json as this build read it, for a reader who isn't signed in. */
  file: string;
  /** The fonts the site loads now, which are the only web fonts the screen can show. */
  live: Settings['design']['fonts'];
  /** The theme the live site uses. */
  theme: string;
  /** src/settings/layout.json's sections. */
  home: Settings['layout']['home'];
  /** What each theme a writer can choose starts from, by name; `default` is Shinuchi's own. */
  themes: Record<string, ThemeDefaults>;
  /** The theme the site's code fixes, which wins over a look too. */
  pinned: string | null;
  css: CssAround;
  /** The stylesheet of every part of a look, by its name in styles/. */
  parts: Record<string, string>;
  samples: SamplePost[];
}

const TOKENS = /^\s*:root\s*\{(?=[^]*--shell-font-mono:)(?=[^]*--shell-measure:)/;
const DARK_TOKENS =
  /^\s*@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{\s*--shell-color-/;

/**
 * Cuts a built stylesheet at the tokens, which every page loads between core's CSS and the site's own
 * (Layout.astro). Without them there is nothing to take out, and all of it stands before.
 */
export function cssAround(css: string): CssAround {
  const rules = topRules(css);
  const at = rules.findIndex((rule) => TOKENS.test(rule));
  if (at === -1) return { before: css, after: '' };
  const rest = at + (DARK_TOKENS.test(rules[at + 1] ?? '') ? 2 : 1);
  const kept = (some: string[]) =>
    some.filter((rule) => !/^\s*@layer\s+shell-look\s*\{/.test(rule)).join('');
  return { before: kept(rules.slice(0, at)), after: kept(rules.slice(rest)) };
}
