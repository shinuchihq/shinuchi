// /media/ images (Build tab, Images, fonts and social cards): one scan of public/media/ per build is
// the index that pages read and the list of variants that astro:build:done writes, so the two can't
// disagree. An unreadable file is left out of both, and every other image still gets its variants.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { mediaLibrary } from '../src/images/media.js';
import { mediaImageRef, type MediaEntry } from '../src/images/media-ref.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function site(): string {
  const root = mkdtempSync(join(tmpdir(), 'shinuchi-media-'));
  roots.push(root);
  mkdirSync(join(root, 'public/media/nested'), { recursive: true });
  return root;
}

const raster = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } });

/** The variant files the pages link to, by file name. */
function linked(index: Record<string, MediaEntry>): string[] {
  return Object.keys(index)
    .flatMap((path) => {
      const { srcset } = mediaImageRef(index, path, '');
      return srcset === '' ? [] : srcset.split(', ').map((e) => basename(e.split(' ')[0] ?? ''));
    })
    .sort();
}

describe('/media/ variants', () => {
  it('writes exactly the variants the pages link to, then reuses them', async () => {
    const root = site();
    writeFileSync(join(root, 'public/media/good.png'), await raster(300, 200).png().toBuffer());
    writeFileSync(
      join(root, 'public/media/nested/wide photo.JPG'),
      await raster(1600, 900).jpeg().toBuffer(),
    );
    writeFileSync(join(root, 'public/media/anim.gif'), await raster(40, 40).gif().toBuffer());
    writeFileSync(
      join(root, 'public/media/icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"/>',
    );
    writeFileSync(join(root, 'public/media/notes.txt'), 'not an image');

    const library = mediaLibrary(root, { cacheDir: join(root, 'cache') });
    const index = await library.index();
    expect(Object.keys(index).sort()).toEqual([
      '/media/anim.gif',
      '/media/good.png',
      '/media/icon.svg',
      '/media/nested/wide photo.JPG',
    ]);
    // One scan per build: the pages and astro:build:done see the same index.
    expect(await library.index()).toBe(index);

    const dist = join(root, 'dist');
    expect(await library.writeVariants(dist)).toBe(5); // 192 for good.png; 192 to 1,440 for the JPEG
    expect(readdirSync(join(dist, '_astro/media')).sort()).toEqual(linked(index));

    // A later build reuses the encoded files from the cache.
    const again = join(root, 'dist-again');
    expect(await mediaLibrary(root, { cacheDir: join(root, 'cache') }).writeVariants(again)).toBe(
      0,
    );
    expect(readdirSync(join(again, '_astro/media')).sort()).toEqual(linked(index));
  });

  it('skips an unreadable image and writes the others', async () => {
    const root = site();
    writeFileSync(join(root, 'public/media/good.png'), await raster(300, 200).png().toBuffer());
    writeFileSync(join(root, 'public/media/photo.png'), 'a HEIC renamed, or cut short');
    const library = mediaLibrary(root, { cacheDir: join(root, 'cache') });
    const index = await library.index();
    expect(Object.keys(index)).toEqual(['/media/good.png']);
    const dist = join(root, 'dist');
    expect(await library.writeVariants(dist)).toBe(1);
    expect(readdirSync(join(dist, '_astro/media'))).toEqual(linked(index));
  });

  it('writes nothing for a site without public/media/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'shinuchi-media-'));
    roots.push(root);
    const library = mediaLibrary(root, { cacheDir: join(root, 'cache') });
    expect(await library.index()).toEqual({});
    expect(await library.writeVariants(join(root, 'dist'))).toBe(0);
  });
});

describe('/media/ references', () => {
  const index = {
    '/media/team photo.jpg': { hash: 'abc', width: 1200, height: 800, raster: true },
    '/media/100%.jpg': { hash: 'def', width: 500, height: 500, raster: true },
  };

  it('find an image written percent-encoded, or with a query or fragment', () => {
    for (const src of [
      '/media/team photo.jpg',
      '/media/team%20photo.jpg',
      '/media/team%20photo.jpg?v=2',
      '/media/team photo.jpg#top',
    ])
      expect(mediaImageRef(index, src, 'Team')).toMatchObject({ width: 960, height: 640 });
  });

  it('take a broken escape as the file name it spells', () => {
    expect(mediaImageRef(index, '/media/100%.jpg', 'x')).toMatchObject({ width: 480 });
    // No such file: served as written.
    expect(mediaImageRef(index, '/media/100%zz.jpg', 'x')).toMatchObject({ width: 0, srcset: '' });
  });
});
