// Reading the placeholders that the remark stage leaves in a body's HTML (Build tab, Body
// rendering). The HTML is split at its top-level placeholders: each shell-figure, shell-embed and
// shell-callout becomes a segment that ProseBody renders through a component; a shell-img anywhere
// else becomes an <img>. The placeholders are written by core's own plugins and serialised by
// hast-util-to-html, which always double-quotes attribute values.

export interface ImagePlaceholder {
  /** The whole placeholder element as it appears in the HTML. */
  raw: string;
  kind: 'img' | 'figure';
  src: string;
  alt: string;
  title: string | null;
  caption: string | null;
  /** The classes a block's template gives the picture (CP-0008), or an empty string. */
  className: string;
  /** Line in the Markdown body, or null. */
  line: number | null;
}

export type BodySegment =
  | { type: 'html'; html: string }
  | { type: 'figure'; image: ImagePlaceholder }
  | {
      type: 'embed';
      provider: 'youtube' | 'vimeo';
      videoId: string;
      url: string;
      line: number | null;
    }
  | { type: 'callout'; kind: string; title: string; html: string };

const IMAGE = /<shell-(img|figure)((?:\s+[a-z-]+="[^"]*")*)\s*><\/shell-\1>/g;
const TOP_LEVEL =
  /<shell-figure((?:\s+[a-z-]+="[^"]*")*)\s*><\/shell-figure>|<shell-embed((?:\s+[a-z-]+="[^"]*")*)\s*><\/shell-embed>|<shell-callout((?:\s+[a-z-]+="[^"]*")*)\s*>([\s\S]*?)<\/shell-callout>/g;

function parseAttributes(text: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of text.matchAll(/([a-z-]+)="([^"]*)"/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) attributes[name] = decodeEntities(value);
  }
  return attributes;
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    const code = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : _;
  });
}

const lineOf = (value: string | undefined): number | null =>
  value !== undefined && /^\d+$/.test(value) ? Number(value) : null;

function toImage(raw: string, kind: 'img' | 'figure', attributeText: string): ImagePlaceholder {
  const a = parseAttributes(attributeText);
  return {
    raw,
    kind,
    src: a.src ?? '',
    alt: a.alt ?? '',
    title: a.title ?? null,
    caption: a['data-caption'] ?? null,
    className: a['data-class'] ?? '',
    line: lineOf(a['data-line']),
  };
}

export type ModuleSegment =
  { type: 'html'; html: string } | { type: 'block'; index: number; fallback: string };

const MODULE_BLOCK = /<shell-block data-use="(\d+)">([\s\S]*?)<\/shell-block>/g;

/** HTML split at the blocks modules draw (CP-0008); each holds its own plain list as a fallback. */
export function splitModuleBlocks(html: string): ModuleSegment[] {
  const segments: ModuleSegment[] = [];
  let last = 0;
  for (const match of html.matchAll(MODULE_BLOCK)) {
    if (match.index > last) segments.push({ type: 'html', html: html.slice(last, match.index) });
    segments.push({ type: 'block', index: Number(match[1]), fallback: match[2] ?? '' });
    last = match.index + match[0].length;
  }
  if (last < html.length) segments.push({ type: 'html', html: html.slice(last) });
  return segments;
}

/** Every image placeholder, figures included, in document order. */
export function findImages(html: string): ImagePlaceholder[] {
  return Array.from(html.matchAll(IMAGE), (m) =>
    toImage(m[0], m[1] === 'figure' ? 'figure' : 'img', m[2] ?? ''),
  );
}

/** The body split at its top-level figures, embeds and callouts. */
export function splitBody(html: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let last = 0;
  for (const match of html.matchAll(TOP_LEVEL)) {
    const index = match.index;
    if (index > last) segments.push({ type: 'html', html: html.slice(last, index) });
    last = index + match[0].length;
    if (match[1] !== undefined) {
      segments.push({ type: 'figure', image: toImage(match[0], 'figure', match[1]) });
    } else if (match[2] !== undefined) {
      const a = parseAttributes(match[2]);
      segments.push({
        type: 'embed',
        provider: a['data-provider'] === 'vimeo' ? 'vimeo' : 'youtube',
        videoId: a['data-video-id'] ?? '',
        url: a['data-url'] ?? '',
        line: lineOf(a['data-line']),
      });
    } else {
      const a = parseAttributes(match[3] ?? '');
      segments.push({
        type: 'callout',
        kind: a['data-kind'] ?? 'note',
        title: a['data-title'] ?? 'Note',
        html: match[4] ?? '',
      });
    }
  }
  if (last < html.length) segments.push({ type: 'html', html: html.slice(last) });
  return segments.filter((s) => s.type !== 'html' || s.html.trim() !== '');
}
