// Social cards (Build tab, Images, fonts and social cards): Satori draws a 1,200 by 630 SVG, then
// Sharp encodes it as a palette PNG. `/og/<id>.png` for each live post without a cover,
// `/og/authors/<key>.png` for each author (CP-0011), and `/og/site.png` for every other page. Cards
// are cached by their content, pictures included, so an unchanged card is never drawn twice.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import sharp from 'sharp';
import type { Palette } from '../types.js';
import { filePath } from '../images/image-src.js';
import { eachLimit, IMAGE_CONCURRENCY } from '../images/each-limit.js';

const fontsDir = fileURLToPath(new URL('../../fonts/', import.meta.url));

export interface CardInput {
  /** `site` for /og/site.png, else the post id. */
  name: string;
  siteName: string;
  title: string;
  subtitle?: string;
  /** Author names and the date, such as "Ada Writer · 2 Nov 2026"; none on the site card. */
  byline?: string;
  /**
   * An author's card (CP-0011): the title is their name and the subtitle their bio. Each picture is
   * a path under public/, null for the default drawn from the palette, or false when switched off.
   */
  author?: { initials: string; photo: string | null | false; banner: string | null | false };
}

/** An author card's pictures, as data URLs Satori can draw. */
interface CardPictures {
  photo?: string;
  banner?: string;
}

export interface CardFont {
  name: string;
  data: Buffer;
  weight: 400 | 700;
  style: 'normal';
}

/** Noto Sans and Noto Sans Devanagari, always loaded after the writer's own family as fallbacks. */
export function bundledFonts(): CardFont[] {
  const load = (file: string) => readFileSync(join(fontsDir, file));
  return ([400, 700] as const).flatMap((weight) => [
    {
      name: 'Noto Sans',
      data: load(`noto-sans-latin-${String(weight)}-normal.woff`),
      weight,
      style: 'normal' as const,
    },
    {
      name: 'Noto Sans Ext',
      data: load(`noto-sans-latin-ext-${String(weight)}-normal.woff`),
      weight,
      style: 'normal' as const,
    },
    {
      name: 'Noto Sans Devanagari',
      data: load(`noto-sans-devanagari-devanagari-${String(weight)}-normal.woff`),
      weight,
      style: 'normal' as const,
    },
  ]);
}

/**
 * The writer's body family as TTF from Fontsource, weights 400 and 700, cached under node_modules.
 * Satori can't read WOFF2, and Fontsource no longer has every family as WOFF.
 * Returns null, for a warning and the Noto fallback, when it can't be fetched.
 */
export async function writerFont(family: string, cacheDir: string): Promise<CardFont[] | null> {
  const id = family.toLowerCase().replace(/\s+/g, '-');
  mkdirSync(cacheDir, { recursive: true });
  try {
    return await Promise.all(
      ([400, 700] as const).map(async (weight) => {
        const cached = join(cacheDir, `${id}-${String(weight)}.ttf`);
        if (!existsSync(cached)) {
          const response = await fetch(
            `https://cdn.jsdelivr.net/fontsource/fonts/${id}@latest/latin-${String(weight)}-normal.ttf`,
            { signal: AbortSignal.timeout(10_000) },
          );
          if (!response.ok) throw new Error(`Fontsource answered ${String(response.status)}`);
          writeFileSync(cached, Buffer.from(await response.arrayBuffer()));
        }
        return { name: family, data: readFileSync(cached), weight, style: 'normal' as const };
      }),
    );
  } catch {
    return null;
  }
}

type Node = {
  type: string;
  props: {
    style: Record<string, string | number>;
    children?: (Node | string)[] | string;
    src?: string;
    width?: number;
    height?: number;
  };
};
const box = (style: Node['props']['style'], children?: Node['props']['children']): Node => ({
  type: 'div',
  props: { style: { display: 'flex', ...style }, ...(children === undefined ? {} : { children }) },
});

function cardTree(card: CardInput, colors: Palette, family: string): Node {
  return box(
    {
      width: 1200,
      height: 630,
      flexDirection: 'column',
      backgroundColor: colors.background,
      fontFamily: family,
    },
    [
      box({ width: '100%', height: 16, backgroundColor: colors.accent }),
      box({ flexDirection: 'column', flexGrow: 1, padding: '56px 72px 64px' }, [
        box(
          {
            fontSize: 28,
            color: colors.muted,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          },
          card.siteName,
        ),
        box(
          {
            marginTop: 28,
            fontSize: 64,
            fontWeight: 700,
            lineHeight: 1.1,
            color: colors.text,
            lineClamp: 3,
            display: 'block',
          },
          card.title,
        ),
        ...(card.subtitle
          ? [
              box(
                {
                  marginTop: 24,
                  fontSize: 32,
                  lineHeight: 1.3,
                  color: colors.muted,
                  lineClamp: 2,
                  display: 'block',
                },
                card.subtitle,
              ),
            ]
          : []),
        box({ flexGrow: 1 }),
        ...(card.byline ? [box({ fontSize: 26, color: colors.muted }, card.byline)] : []),
      ]),
    ],
  );
}

/** One hex colour mixed into another, as CSS's color-mix in sRGB, which Satori lacks. */
function mixHex(color: string, into: string, share: number): string {
  const channels = (hex: string) =>
    [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) || 0);
  const a = channels(color);
  const b = channels(into);
  return `#${a
    .map((v, i) =>
      Math.round(v * share + (b[i] ?? 0) * (1 - share))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * An author's card (CP-0011), in the author page's arrangement: the banner across the top, the round
 * photo overlapping its lower edge, then the name, the bio's opening and the site's name. Without
 * pictures it keeps the accent stripe of the other cards.
 */
function authorCardTree(
  card: CardInput,
  colors: Palette,
  family: string,
  pictures: CardPictures,
): Node {
  const author = card.author ?? { initials: '', photo: false, banner: false };
  const hasBanner = author.banner !== false;
  const banner = !hasBanner
    ? box({ width: '100%', height: 16, backgroundColor: colors.accent })
    : pictures.banner === undefined
      ? box({
          width: '100%',
          height: 270,
          backgroundImage: `linear-gradient(135deg, ${mixHex(colors.accent, colors.background, 0.32)}, ${mixHex(colors.accent, colors.background, 0.12)})`,
        })
      : {
          type: 'img',
          props: {
            src: pictures.banner,
            width: 1200,
            height: 270,
            style: { width: 1200, height: 270, objectFit: 'cover' },
          },
        };
  const ring = 8;
  const size = 180;
  const photo =
    author.photo === false
      ? []
      : [
          box(
            {
              width: size,
              height: size,
              marginTop: hasBanner ? -size / 2 : 48,
              borderRadius: size,
              border: `${String(ring)}px solid ${colors.background}`,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            },
            pictures.photo === undefined
              ? [box({ color: colors.background, fontSize: 68, fontWeight: 700 }, author.initials)]
              : [
                  {
                    type: 'img',
                    props: {
                      src: pictures.photo,
                      width: size - 2 * ring,
                      height: size - 2 * ring,
                      style: {
                        width: size - 2 * ring,
                        height: size - 2 * ring,
                        objectFit: 'cover',
                        borderRadius: size,
                      },
                    },
                  },
                ],
          ),
        ];
  return box(
    {
      width: 1200,
      height: 630,
      flexDirection: 'column',
      backgroundColor: colors.background,
      fontFamily: family,
    },
    [
      banner,
      box({ flexDirection: 'column', flexGrow: 1, padding: '0 72px 52px' }, [
        ...photo,
        box(
          {
            marginTop: author.photo === false ? 48 : 20,
            fontSize: 60,
            fontWeight: 700,
            lineHeight: 1.1,
            color: colors.text,
            lineClamp: 1,
            display: 'block',
          },
          card.title,
        ),
        ...(card.subtitle
          ? [
              box(
                {
                  marginTop: 14,
                  fontSize: 28,
                  lineHeight: 1.35,
                  color: colors.muted,
                  lineClamp: 2,
                  display: 'block',
                },
                card.subtitle,
              ),
            ]
          : []),
        box({ flexGrow: 1 }),
        box({ fontSize: 26, color: colors.muted }, card.siteName),
      ]),
    ],
  );
}

export async function renderCard(
  card: CardInput,
  colors: Palette,
  fonts: CardFont[],
  pictures: CardPictures = {},
): Promise<Buffer> {
  const families = [...new Set(fonts.map((f) => f.name))].join(', ');
  const tree =
    card.author === undefined
      ? cardTree(card, colors, families)
      : authorCardTree(card, colors, families, pictures);
  const svg = await satori(tree, {
    width: 1200,
    height: 630,
    fonts,
  });
  // Choosing the palette is most of a card's cost. Flat colours look the same at the lowest effort;
  // photos don't, so an author's pictures keep Sharp's default of 7.
  const effort = pictures.photo === undefined && pictures.banner === undefined ? 1 : 7;
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true, effort }).toBuffer();
}

/**
 * An author card's picture as a PNG data URL at the size the card draws it, with the hash of the
 * file's bytes for the cache key; undefined for the default, or when the file is missing or
 * unreadable.
 */
async function picture(
  publicDir: string,
  path: string | null | false,
  size: { width: number; height: number },
): Promise<{ url: string; hash: string } | undefined> {
  if (typeof path !== 'string') return undefined;
  const file = join(publicDir, filePath(path).replace(/^\/+/, ''));
  if (!existsSync(file)) return undefined;
  const bytes = readFileSync(file);
  let png: Buffer;
  try {
    png = await sharp(bytes)
      .resize({ ...size, fit: 'cover' })
      .png()
      .toBuffer();
  } catch {
    return undefined; // Unreadable, as for a missing file: the card draws the default.
  }
  return {
    url: `data:image/png;base64,${png.toString('base64')}`,
    hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
  };
}

/** Writes every card into dist/og/, reusing cached ones. Returns how many it drew afresh. */
export async function writeCards(options: {
  cards: CardInput[];
  colors: Palette;
  fonts: CardFont[];
  dist: string;
  cacheDir: string;
  version: string;
  /** The site's public/ folder, where author pictures live under /media/ (CP-0011). */
  publicDir?: string;
}): Promise<number> {
  const out = join(options.dist, 'og');
  mkdirSync(out, { recursive: true });
  mkdirSync(options.cacheDir, { recursive: true });
  const fontKey = options.fonts
    .map((f) => `${f.name}:${String(f.weight)}:${String(f.data.length)}`)
    .join(',');
  let drawn = 0;
  // Cards that share a key are drawn once, even when two lanes reach the key together.
  const drawing = new Map<string, Promise<void>>();
  await eachLimit(options.cards, IMAGE_CONCURRENCY, async (card) => {
    const publicDir = options.publicDir ?? '';
    const photo = await picture(publicDir, card.author?.photo ?? false, {
      width: 164,
      height: 164,
    });
    const banner = await picture(publicDir, card.author?.banner ?? false, {
      width: 1200,
      height: 270,
    });
    const key = createHash('sha256')
      .update(
        JSON.stringify([options.version, card, options.colors, fontKey, photo?.hash, banner?.hash]),
      )
      .digest('hex')
      .slice(0, 32);
    const cached = join(options.cacheDir, `${key}.png`);
    let draw = drawing.get(key);
    if (draw === undefined) {
      draw = existsSync(cached)
        ? Promise.resolve()
        : (async () => {
            const pictures = {
              ...(photo === undefined ? {} : { photo: photo.url }),
              ...(banner === undefined ? {} : { banner: banner.url }),
            };
            writeFileSync(cached, await renderCard(card, options.colors, options.fonts, pictures));
            drawn += 1;
          })();
      drawing.set(key, draw);
    }
    await draw;
    const target = join(out, `${card.name}.png`);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(cached, target);
  });
  return drawn;
}
