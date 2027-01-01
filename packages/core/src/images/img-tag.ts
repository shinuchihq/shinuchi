// The <img> tag and the sizes values (Build tab, Images, fonts and social cards). Pure, so the CMS
// preview draws images with the same code as the build (Writer and CMS tab, Preview pane).
import type { ImageRef } from '../types.js';

export const SIZES = {
  narrow: '(min-width: 50rem) 45rem, calc(100vw - 2rem)',
  wide: '(min-width: 60rem) 56rem, calc(100vw - 2rem)',
  /** A card: one across on a phone, two on a tablet, and two or three in the wide column. */
  card: '(min-width: 57rem) 22rem, (min-width: 38rem) calc(50vw - 1.75rem), calc(100vw - 2rem)',
  /** The featured post's image beside its text (CP-0009). */
  featuredSide:
    '(min-width: 60rem) 34rem, (min-width: 40rem) calc(60vw - 2rem), calc(100vw - 2rem)',
  /** A compact card's small square image (CP-0009). */
  thumb: '6rem',
} as const;

export const escapeAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A picture with its shape for the CSS of a look, which sets how high it may be (CP-0023). */
export type ShapedImage = ImageRef & { style?: string };

export function imgTag(ref: ShapedImage, sizes: string, eager = false, className = ''): string {
  // How many cards stand in a row depends on the theme's fonts and measure, which a sizes value
  // can't read. A lazy image is laid out before it is fetched, so browsers that know `auto` use its
  // real width, and the others skip the keyword and take the rest of the list.
  const listed = sizes === SIZES.card && !eager ? `auto, ${sizes}` : sizes;
  const attributes = [
    `src="${escapeAttribute(ref.src)}"`,
    ...(ref.srcset === ''
      ? []
      : [`srcset="${escapeAttribute(ref.srcset)}"`, `sizes="${escapeAttribute(listed)}"`]),
    // An image without a measured size, such as a /media/ file the build couldn't read, gets none.
    ...(ref.width > 0 ? [`width="${String(ref.width)}"`, `height="${String(ref.height)}"`] : []),
    `alt="${escapeAttribute(ref.alt)}"`,
    eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"',
    'decoding="async"',
    ...(ref.style === undefined ? [] : [`style="${escapeAttribute(ref.style)}"`]),
    ...(className === '' ? [] : [`class="${escapeAttribute(className)}"`]),
  ];
  return `<img ${attributes.join(' ')}>`;
}
