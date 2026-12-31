// Body image placeholders to <img> tags (Build tab, Body rendering, step 1). Pure: the build resolves
// each image to its variants and the CMS preview to the file in the editor, then both run this
// (Writer and CMS tab, Preview pane).
import { findImages } from '../content/body.js';
import type { ImageRef } from '../types.js';
import { escapeAttribute, imgTag } from './img-tag.js';

export type ResolvedImage =
  { kind: 'image'; ref: ImageRef } | { kind: 'link'; href: string; alt: string };

/**
 * Returns the HTML with each inline `shell-img` replaced by an <img> (or a link, for an image on
 * another site), and the resolved figures by their placeholder text.
 */
export async function replaceBodyImages(
  html: string,
  resolve: (src: string, alt: string) => ResolvedImage | Promise<ResolvedImage>,
  sizes: string,
): Promise<{ html: string; figures: Map<string, ResolvedImage> }> {
  const resolved = new Map<string, ResolvedImage>();
  const classes = new Map<string, string>();
  for (const image of findImages(html)) {
    if (resolved.has(image.raw)) continue;
    classes.set(image.raw, image.className);
    resolved.set(image.raw, await resolve(image.src, image.alt));
  }
  let out = html;
  const figures = new Map<string, ResolvedImage>();
  for (const [raw, value] of resolved) {
    if (raw.startsWith('<shell-figure')) {
      figures.set(raw, value);
      continue;
    }
    const replacement =
      value.kind === 'image'
        ? imgTag(value.ref, sizes, false, classes.get(raw))
        : `<a href="${escapeAttribute(value.href)}">Image: ${escapeAttribute(value.alt)}</a>`;
    out = out.split(raw).join(replacement);
  }
  return { html: out, figures };
}
