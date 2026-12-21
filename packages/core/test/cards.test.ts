// Social cards (Build tab, Images, fonts and social cards).
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { bundledFonts, renderCard, writeCards } from '../src/cards/card.js';
import { DEFAULT_PALETTES } from '../src/settings/schemas.js';

const fonts = bundledFonts();

describe('social cards', () => {
  it('draws a 1,200 by 630 PNG, a long title clamped and Devanagari included', async () => {
    const png = await renderCard(
      {
        name: 'x',
        siteName: 'मेरी साइट',
        title: 'एक बहुत लंबा शीर्षक '.repeat(12),
        subtitle: 'A subtitle',
        byline: 'Ada · 2 Nov 2026',
      },
      DEFAULT_PALETTES.light,
      fonts,
    );
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1200, 630, 'png']);
    expect(png.length).toBeLessThan(80_000);
  });

  it('draws each card once, then reuses it from the cache', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'shinuchi-cards-'));
    const cacheDir = join(dist, 'cache');
    const options = {
      cards: [
        { name: 'site', siteName: 'S', title: 'S' },
        { name: 'abc', siteName: 'S', title: 'A post', byline: 'Ada · 2 Nov 2026' },
      ],
      colors: DEFAULT_PALETTES.light,
      fonts,
      dist,
      cacheDir,
      version: 'test',
    };
    expect(await writeCards(options)).toBe(2);
    expect(await writeCards(options)).toBe(0);
    expect(readdirSync(join(dist, 'og')).sort()).toEqual(['abc.png', 'site.png']);
  });

  it("draws an author's card into og/authors/, with their pictures or the defaults (CP-0011)", async () => {
    const dist = mkdtempSync(join(tmpdir(), 'shinuchi-cards-'));
    const publicDir = join(dist, 'public');
    mkdirSync(join(publicDir, 'media'), { recursive: true });
    const photo = join(publicDir, 'media/ada.png');
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#336699' } })
      .png()
      .toFile(photo);
    const author = (photoPath: string | null | false, banner: string | null | false) => ({
      initials: 'AW',
      photo: photoPath,
      banner,
    });
    const options = {
      cards: [
        {
          name: 'authors/ada',
          siteName: 'S',
          title: 'Ada Writer',
          author: author('/media/ada.png', null),
        },
        {
          name: 'authors/ben',
          siteName: 'S',
          title: 'Ben',
          subtitle: 'A bio',
          author: author(null, false),
        },
        { name: 'authors/guest', siteName: 'S', title: 'Guest', author: author(false, false) },
      ],
      colors: DEFAULT_PALETTES.light,
      fonts,
      dist,
      cacheDir: join(dist, 'cache'),
      version: 'test',
      publicDir,
    };
    expect(await writeCards(options)).toBe(3);
    expect(readdirSync(join(dist, 'og/authors')).sort()).toEqual([
      'ada.png',
      'ben.png',
      'guest.png',
    ]);
    const meta = await sharp(join(dist, 'og/authors/ada.png')).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 630]);
    // A new photo under the same name is a new card.
    expect(await writeCards(options)).toBe(0);
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#993366' } })
      .png()
      .toFile(photo);
    expect(await writeCards(options)).toBe(1);
  });

  it('draws an author card with the default picture when the photo is unreadable', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'shinuchi-cards-'));
    const publicDir = join(dist, 'public');
    mkdirSync(join(publicDir, 'media'), { recursive: true });
    writeFileSync(join(publicDir, 'media/broken.png'), 'not an image');
    const options = {
      cards: [
        {
          name: 'authors/ada',
          siteName: 'S',
          title: 'Ada',
          author: { initials: 'A', photo: '/media/broken.png', banner: '/media/broken.png' },
        },
      ],
      colors: DEFAULT_PALETTES.light,
      fonts,
      dist,
      cacheDir: join(dist, 'cache'),
      version: 'test',
      publicDir,
    };
    expect(await writeCards(options)).toBe(1);
    expect(readdirSync(join(dist, 'og/authors'))).toEqual(['ada.png']);
  });
});
