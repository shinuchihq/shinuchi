// The tags of /media/ images, from the media index that core builds on its own side (images/media.ts).
// No Sharp here: this runs inside the site's prerender bundle.
import type { ImageRef } from '../types.js';
import { filePath } from './image-src.js';

const MEDIA_WIDTHS = [192, 480, 960, 1440] as const;

export interface MediaEntry {
  hash: string;
  width: number;
  height: number;
  raster: boolean;
}

export function mediaWidths(original: number): number[] {
  const widths = MEDIA_WIDTHS.filter((w) => w <= original);
  return widths.length > 0 ? widths : [original];
}

/** A variant's file name in /_astro/media/. */
export const mediaVariantName = (hash: string, width: number) => `${hash}-${String(width)}.webp`;

const mediaVariantPath = (hash: string, width: number) =>
  `/_astro/media/${mediaVariantName(hash, width)}`;

/** The ImageRef of an image under /media/, from the build's media index. */
export function mediaImageRef(
  index: Record<string, MediaEntry>,
  path: string,
  alt: string,
): ImageRef {
  // The index keys decoded file paths; a body may write the same file percent-encoded.
  const entry = index[filePath(path)];
  if (entry === undefined) return { src: path, srcset: '', width: 0, height: 0, alt };
  if (!entry.raster)
    return { src: path, srcset: '', width: entry.width, height: entry.height, alt };
  const widths = mediaWidths(entry.width);
  const largest = widths.at(-1) ?? entry.width;
  const main = widths.includes(960) ? 960 : largest;
  return {
    src: mediaVariantPath(entry.hash, main),
    srcset: widths.map((w) => `${mediaVariantPath(entry.hash, w)} ${String(w)}w`).join(', '),
    width: largest,
    height: Math.round((entry.height * largest) / entry.width),
    alt,
  };
}
