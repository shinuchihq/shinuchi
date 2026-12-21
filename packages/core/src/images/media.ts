// /media/ images: the logo, author photos and images in pages (Build tab, Images, fonts and social
// cards). WebP at quality 80 in 192, 480, 960 and 1,440 px, none wider than the original, named
// `/_astro/media/<h>-<width>.webp`, where <h> is the first 16 hex characters of the SHA-256 of the
// source file. Names come from the source bytes, so a page computes its tags while it renders and
// astro:build:done writes the files; GIF and SVG are served as they are.
//
// One scan per build: the index the pages read (virtual:shell/media) is the list the variants are
// written from, so a page never links to a variant that wasn't made, nor the reverse.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import sharp from 'sharp';
import { eachLimit, IMAGE_CONCURRENCY } from './each-limit.js';
import { IMAGE_EXTENSIONS, RASTER_EXTENSIONS } from './image-src.js';
import { mediaVariantName, mediaWidths, type MediaEntry } from './media-ref.js';

export type { MediaEntry };

export interface MediaLibrary {
  /**
   * Every readable image under public/media/, by URL path: the same object for the whole build. In
   * astro dev each call scans again, so an upload shows without a restart.
   */
  index(): Promise<Record<string, MediaEntry>>;
  /**
   * Writes the variants of every raster image in the index into dist/, reusing earlier output from
   * images/ in the build cache. Returns how many files it encoded afresh.
   */
  writeVariants(dist: string): Promise<number>;
}

const has = (list: readonly string[], file: string) => list.includes(extname(file).toLowerCase());

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

export function mediaLibrary(
  root: string,
  { dev = false, cacheDir }: { dev?: boolean; cacheDir: string },
): MediaLibrary {
  const source = join(root, 'public/media');
  let scan: Promise<Record<string, MediaEntry>> | undefined;

  async function scanMedia(): Promise<Record<string, MediaEntry>> {
    if (!existsSync(source)) return {};
    const index: Record<string, MediaEntry> = {};
    for (const file of walk(source).filter((f) => has(IMAGE_EXTENSIONS, f))) {
      const bytes = readFileSync(file);
      try {
        const { width, height } = await sharp(bytes).metadata();
        index[
          `/media/${file
            .slice(source.length + 1)
            .split(sep)
            .join('/')}`
        ] = {
          hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
          width,
          height,
          raster: has(RASTER_EXTENSIONS, file),
        };
      } catch {
        // An unreadable file is left out; a page that uses it falls back to the plain file.
      }
    }
    return index;
  }

  return {
    index: () => (dev ? scanMedia() : (scan ??= scanMedia())),
    async writeVariants(dist) {
      const index = await (scan ??= scanMedia());
      const cache = join(cacheDir, 'images');
      const out = join(dist, '_astro/media');
      let encoded = 0;
      // Variant names come from the source's hash, so copies of one file are encoded once.
      const raster = [
        ...new Map(
          Object.entries(index)
            .filter(([, entry]) => entry.raster)
            .map((item) => [item[1].hash, item] as const),
        ).values(),
      ];
      if (raster.length > 0) {
        mkdirSync(cache, { recursive: true });
        mkdirSync(out, { recursive: true });
      }
      // One step per image, so its bytes are read once for all its widths.
      await eachLimit(raster, IMAGE_CONCURRENCY, async ([path, entry]) => {
        let bytes: Buffer | undefined;
        for (const w of mediaWidths(entry.width)) {
          const name = mediaVariantName(entry.hash, w);
          const cached = join(cache, name);
          if (!existsSync(cached)) {
            bytes ??= readFileSync(join(source, ...path.slice('/media/'.length).split('/')));
            await sharp(bytes).resize({ width: w }).webp({ quality: 80 }).toFile(cached);
            encoded += 1;
          }
          copyFileSync(cached, join(out, name));
        }
      });
      return encoded;
    },
  };
}
