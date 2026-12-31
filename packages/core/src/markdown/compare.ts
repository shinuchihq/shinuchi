// CP-0007, phase 3: the compare block. Two labelled images, drawn as two figures in source order,
// which is what readers without JavaScript, paper, email and feeds get. On the web with Post blocks
// on, /_shell/blocks/compare.js (cms/browser/start-compare.ts) lays the second over the first and
// adds a native range that moves the divider. Browser-safe: the preview worker uses it too.
import {
  blockSettings,
  el,
  figure,
  isRecord,
  line,
  link,
  list,
  paragraph,
  path,
  webFigure,
  type Channel,
  type Node,
  type Picture,
} from './block-kinds.js';

export interface CompareBlock {
  kind: 'compare';
  /** The first image, left of the divider, then the second; each picture's caption is its label. */
  images: [Picture, Picture];
}

export function readCompare(source: string): CompareBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  const rows = list(raw.images, 2, 2);
  if (rows === null) return null;
  const images: Picture[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return null;
    const image = path(row.image);
    const alt = line(row.alt, 300, true);
    const caption = line(row.label, 40, true);
    if (image === null || alt === null || caption === null) return null;
    images.push({ image, alt, caption });
  }
  const [first, second] = images as [Picture, Picture];
  return { kind: 'compare', images: [first, second] };
}

export const COMPARE_UNAVAILABLE = {
  notice: 'This comparison is unavailable.',
  warning:
    'This comparison could not be drawn. Give it exactly two images, each with a description and a label of up to 40 characters.',
};

/** The words of the link to the web that interactive blocks add to email and feeds (CP-0007). */
export const INTERACTIVE_LINK = 'Open the interactive version on the web';

export interface CompareContext {
  channel: Channel;
  line: number | null;
  /** The post's address, for the link in email and feeds; null when the post isn't live. */
  postUrl: string | null;
}

export function drawCompare(block: CompareBlock, context: CompareContext): Node[] {
  const { channel, line: at } = context;
  if (channel !== 'web') {
    return [
      ...block.images.map((p) => figure(p, at)),
      ...(context.postUrl === null ? [] : [paragraph(link(context.postUrl, INTERACTIVE_LINK))]),
    ];
  }
  return [
    el(
      'div',
      { className: ['shell-block', 'shell-block-compare'] },
      block.images.map((p) => webFigure(p, at)),
    ),
  ];
}
