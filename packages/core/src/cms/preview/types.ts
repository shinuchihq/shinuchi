// The CMS preview's data (Writer and CMS tab, Preview pane). The build writes PreviewData to
// /admin/preview/data.json; the preview reads it once and draws each post or page from it, the
// entry being edited, and the body the Markdown step returned.
import type { ChosenLook } from '../../looks/read.js';
import type { EventFact } from '../../markdown/event.js';
import type { OverridableName } from '../../types.js';
import type { HomePreviewData } from './home.js';

export type PreviewKind = 'posts' | 'pages' | 'home';

/** A live public post, for the previous and next links. */
export interface PreviewPost {
  id: string;
  title: string;
  /** The page path, such as /why-i-left/. */
  url: string;
  /** ISO 8601 in UTC. */
  date: string;
  /** Its tags, for the layout choices in Settings → Layout (CP-0009). */
  tags: string[];
}

/**
 * The page around a post or page, cut from the built home page so a theme's or a fork's Header and
 * Footer show exactly as published.
 */
export interface PreviewFrame {
  htmlAttributes: Record<string, string>;
  bodyAttributes: Record<string, string>;
  /** The text of the <style> elements in the page's head, such as the web fonts' @font-face rules. */
  headStyles: string[];
  /** The skip link. */
  skip: string;
  /** The HTML between the skip link and <main>: the site header. */
  header: string;
  /** The opening <main> tag. */
  main: string;
  /** The HTML after </main>: the site footer. */
  footer: string;
}

export interface PreviewData {
  version: 1;
  language: string;
  timezone: string;
  /** site.author: the author of a post that names none. */
  siteAuthor: string;
  postWidth: 'narrow' | 'wide';
  /** The site's look (CP-0023), left out without one. */
  look?: ChosenLook;
  math: boolean;
  /** Post blocks: the switch and the saved places (CP-0007). */
  blocks?: {
    enabled: boolean;
    places?: import('../../markdown/place.js').Place[];
    /** The blocks the site's files add (CP-0008). */
    kinds?: readonly import('../../markdown/block-file.js').BlockInfo[];
    /** SHA-256 of each one's file: which version the live site has. */
    hashes?: Record<string, string>;
  };
  frameOrigins: string[];
  /** KaTeX's stylesheet, which the preview adds when a body has math. */
  katexCss: string;
  /** newsletter.enabled: whether public posts end with the subscribe form. */
  newsletter: boolean;
  consentNoticeHtml: string;
  /** The subscribe box's heading and its text as HTML (CP-0010). */
  subscribe: { heading: string; textHtml: string };
  /** Author names by key. */
  authors: Record<string, string>;
  /** The titles of tags with an entry, by slug (CP-0009). */
  tagTitles: Record<string, string>;
  /** Live public posts, newest first. */
  posts: PreviewPost[];
  /** Settings → Layout's preview of the home page (CP-0009). */
  home: HomePreviewData;
  /** The post-page components that a theme or src/overrides/ replaces; the preview draws core's. */
  overridden: OverridableName[];
  frame: PreviewFrame;
}

/** What the Markdown step returns for a body, as the build's loader sees it. */
export interface BodyResult {
  html: string;
  readingMinutes: number;
  hasMath: boolean;
  /** The blocks of the site's files it uses, whose CSS the preview adds (CP-0008). */
  blocks?: string[];
  warnings: string[];
  /** Its events, whose dates a look sets beside them. */
  events?: EventFact[];
  /** The HTML file of each simulation, as written (CP-0007). */
  simulations?: string[];
  /** It holds a block with code of its own, which never runs here (CP-0008). */
  sealed?: boolean;
}

/** A line the preview shows above the page. */
export interface PreviewNote {
  /** An error stops the site from updating; a warning describes a change publishing makes. */
  level: 'error' | 'warning' | 'info';
  message: string;
}
