// Post covers and body images (Build tab, Images, fonts and social cards): getImage() at 480, 960
// and 1,440 px, none wider than the original, and the original width alone when it is under 480;
// WebP at quality 80; GIF and SVG copied unchanged. ImageRef.src is the 960 px variant, or the
// largest made; srcset lists every variant; width and height are those of the largest.
import type { ImageMetadata } from 'astro';
import { getImage } from 'astro:assets';
import { images } from 'virtual:shell/post-images';
import { media } from 'virtual:shell/media';
import type { ImageRef } from '../types.js';
import { replaceBodyImages, type ResolvedImage } from './body-images.js';
import { resolveImageSrc } from './image-src.js';
import { mediaImageRef } from './media-ref.js';
import { widthsFor } from './widths.js';

export { imgTag, SIZES } from './img-tag.js';
export type { ResolvedImage } from './body-images.js';

async function imageRef(
  meta: ImageMetadata,
  alt: string,
  widths?: readonly number[],
): Promise<ImageRef> {
  if (meta.format === 'gif' || meta.format === 'svg') {
    return { src: meta.src, srcset: '', width: meta.width, height: meta.height, alt };
  }
  const variants = await Promise.all(
    widthsFor(meta.width, widths).map(async (width) => {
      const image = await getImage({ src: meta, width, format: 'webp', quality: 80 });
      return {
        width,
        src: image.src,
        height: Number(image.attributes.height ?? Math.round((meta.height * width) / meta.width)),
      };
    }),
  );
  const largest = variants[variants.length - 1] ?? {
    width: meta.width,
    src: meta.src,
    height: meta.height,
  };
  const main = variants.find((v) => v.width === 960) ?? largest;
  return {
    src: main.src,
    srcset: variants.map((v) => `${v.src} ${String(v.width)}w`).join(', '),
    width: largest.width,
    height: largest.height,
    alt,
  };
}

/** An image beside a post, by its key in virtual:shell/post-images (images/image-src.ts). */
export async function postImage(
  key: string,
  alt: string,
  widths?: readonly number[],
): Promise<ImageRef | null> {
  const load = images[key];
  if (load === undefined) return null;
  return imageRef(await load(), alt, widths);
}

/**
 * Resolves every image placeholder in a body (Build tab, Body rendering, step 1) to its variants.
 * `folder` is null for a page.
 */
export function resolveBodyImages(
  html: string,
  folder: string | null,
  sizes: string,
): Promise<{ html: string; figures: Map<string, ResolvedImage> }> {
  return replaceBodyImages(html, (src, alt) => resolveOne(src, alt, folder), sizes);
}

/** A body image with its variants, or null when it is a link or can't be found. */
export async function bodyImage(src: string, folder: string | null): Promise<ImageRef | null> {
  const resolved = await resolveOne(src, '', folder);
  return resolved.kind === 'image' ? resolved.ref : null;
}

/** A body image's main variant (or the original), as a site path; null when it can't be found. */
export async function bodyImageSrc(src: string, folder: string | null): Promise<string | null> {
  const resolved = await resolveOne(src, '', folder);
  return resolved.kind === 'image' ? resolved.ref.src : null;
}

async function resolveOne(src: string, alt: string, folder: string | null): Promise<ResolvedImage> {
  const resolved = resolveImageSrc(src, folder);
  // A /media/ image takes its variants and size from the media index, as the logo and the feed do;
  // one the index lacks is served as uploaded.
  if (resolved.kind === 'media') return { kind: 'image', ref: mediaImageRef(media, src, alt) };
  // A missing or invalid image already stopped the build in the loader; a link is dev's guard.
  const ref = resolved.kind === 'beside' ? await postImage(resolved.key, alt) : null;
  return ref === null ? { kind: 'link', href: src, alt } : { kind: 'image', ref };
}
