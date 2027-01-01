// The build's side of the CMS preview (Writer and CMS tab, Preview pane): the page frame cut from the
// built home page, and /admin/preview/data.json.
import type { BlockInfo } from '../../markdown/block-file.js';
import { decodeEntities } from '../../content/body.js';
import { consentNoticeHtmlFrom, subscribeWordsFrom } from '../../content/reader.js';
import type { ChosenLook } from '../../looks/read.js';
import type { Settings } from '../../settings/schemas.js';
import type { OverridableName } from '../../types.js';
import type { SamplePost } from '../design/data.js';
import type { HomePreviewPost } from './home.js';
import type { PreviewData, PreviewFrame } from './types.js';

function attributesOf(tag: string | undefined): Record<string, string> {
  const attributes: Record<string, string> = {};
  if (tag === undefined) return attributes;
  const inner = tag.replace(/^<[a-z]+/i, '').replace(/\/?>$/, '');
  for (const match of inner.matchAll(/([^\s=]+)(?:\s*=\s*"([^"]*)")?/g)) {
    const [, name, value] = match;
    if (name !== undefined) attributes[name] = decodeEntities(value ?? '');
  }
  return attributes;
}

const MAIN = '<main id="main" class="shell-main">';

/**
 * The page around <main> in a built page (Layout.astro): the site header and footer as the site's
 * own Header and Footer drew them, with no script, and no link marked as the current page.
 */
export function previewFrame(html: string): PreviewFrame {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
  const headStyles = [...head.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(
    (m) => m[1] ?? '',
  );
  const bodyTag = /<body\b[^>]*>/i.exec(html);
  const bodyStart = bodyTag === null ? 0 : bodyTag.index + bodyTag[0].length;
  const bodyEnd = html.lastIndexOf('</body>');
  const body = html
    .slice(bodyStart, bodyEnd === -1 ? html.length : bodyEnd)
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\saria-current="page"/g, '');
  const mainTag = /<main\b[^>]*>/i.exec(body);
  const mainEnd = body.lastIndexOf('</main>');
  if (mainTag === null || mainEnd === -1) {
    return {
      htmlAttributes: attributesOf(/<html\b[^>]*>/i.exec(html)?.[0]),
      bodyAttributes: attributesOf(bodyTag?.[0]),
      headStyles,
      skip: '',
      header: '',
      main: MAIN,
      footer: '',
    };
  }
  const before = body.slice(0, mainTag.index);
  const skip = /^\s*<a class="shell-skip"[^>]*>[\s\S]*?<\/a>/.exec(before)?.[0] ?? '';
  return {
    htmlAttributes: attributesOf(/<html\b[^>]*>/i.exec(html)?.[0]),
    bodyAttributes: attributesOf(bodyTag?.[0]),
    headStyles,
    skip: skip.trim(),
    header: before.slice(skip.length),
    main: mainTag[0],
    footer: body.slice(mainEnd + '</main>'.length),
  };
}

/**
 * What only the content collections know: author names, tag titles, the live public posts, and the
 * newest of them as the home page shows them.
 */
export type PreviewContent = Pick<PreviewData, 'authors' | 'tagTitles' | 'posts'> & {
  homePosts: HomePreviewPost[];
  /** A few posts whole, for the Design screen (CP-0023). */
  samples: SamplePost[];
};

/** /admin/preview/data.json: the site's settings, the build's content, and the page frame. */
export function previewData(input: {
  settings: Settings & { look: ChosenLook | null };
  /** The blocks the site's files add (CP-0008). */
  kinds: readonly BlockInfo[];
  hashes: Record<string, string>;
  katexCss: string;
  overridden: OverridableName[];
  content: PreviewContent;
  /** Each preset's sections, as Start from a preset writes them on Save. */
  presets: Record<string, unknown[]>;
  /** The built page the frame is cut from. */
  frameHtml: string;
}): PreviewData {
  const { site, design, features, newsletter, look } = input.settings;
  return {
    version: 1,
    language: site.language,
    timezone: site.timezone,
    siteAuthor: site.author,
    postWidth: design.postWidth,
    ...(look && { look }),
    math: features.math,
    blocks: {
      enabled: features.blocks.enabled,
      places: features.blocks.places,
      kinds: input.kinds,
      hashes: input.hashes,
    },
    frameOrigins: [...features.frameOrigins],
    katexCss: input.katexCss,
    newsletter: newsletter.enabled,
    consentNoticeHtml: consentNoticeHtmlFrom(
      newsletter.consentNotice,
      site.title,
      site.contactEmail,
    ),
    subscribe: subscribeWordsFrom(newsletter.subscribe, site.title),
    authors: input.content.authors,
    tagTitles: input.content.tagTitles,
    posts: input.content.posts,
    home: {
      title: site.title,
      tagline: site.tagline,
      homeLayout: design.homeLayout,
      posts: input.content.homePosts,
      presets: input.presets,
    },
    overridden: input.overridden,
    frame: previewFrame(input.frameHtml),
  };
}

export function previewJson(data: PreviewData): string {
  return `${JSON.stringify(data)}\n`;
}
