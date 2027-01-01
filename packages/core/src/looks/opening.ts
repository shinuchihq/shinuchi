// The top of a post under a look (CP-0023, The openings): which arrangement its title and cover
// take, and how large a headline beside a picture may be. Only the cover's shape, the look and the
// post's own `composition` decide, never its words, length, tags or date, so fixing a typo can't
// rearrange a page. Pure, so the build and the editor's previews share it.
import type { ShapedImage } from '../images/img-tag.js';
import type { ImageRef } from '../types.js';
import type { Look, Mode, Opening } from './looks.js';
import { OPENINGS } from './looks.js';

export type Shape = 'wide' | 'square' | 'tall' | 'none';

/** Wide from 6:5, tall from 5:6, square between; a cover whose size isn't known counts as wide. */
export function shapeOf(cover: { width: number; height: number } | undefined): Shape {
  if (cover === undefined) return 'none';
  const { width, height } = cover;
  if (!(width > 0 && height > 0) || 5 * width >= 6 * height) return 'wide';
  return 6 * width <= 5 * height ? 'tall' : 'square';
}

/**
 * The picture with its width over its height as `--_shape`. A look limits how high a picture stands,
 * and with its shape known its box is no wider than what shows, so its corners can be round.
 */
export const shaped = (
  picture: ImageRef,
  { width, height }: { width: number; height: number } = picture,
): ShapedImage =>
  width > 0 && height > 0
    ? { ...picture, style: `--_shape:${String(Number((width / height).toFixed(3)))}` }
    : picture;

export interface Placed {
  shape: Shape;
  /** `title` when there is no cover to place. */
  opening: Opening | 'title';
}

export const isOpening = (value: unknown): value is Opening => OPENINGS.includes(value as Opening);

/** `composition` is the post's own front matter; anything but an opening's name is ignored. */
export function openingFor(
  { look, mode }: { look: Look; mode: Mode },
  cover: { width: number; height: number } | undefined,
  composition?: unknown,
): Placed {
  const shape = shapeOf(cover);
  if (shape === 'none') return { shape, opening: 'title' };
  if (mode === 'fixed') return { shape, opening: look.covers.fixed };
  return { shape, opening: isOpening(composition) ? composition : look.covers[shape] };
}

export const isBeside = (opening: Placed['opening']): boolean =>
  opening === 'split' || opening === 'portrait';

// ---- Headlines beside a picture ----

const LENGTH = 56;
const STEP = 1.028;
/** Scripts that break between characters never need a whole word kept on one line. */
const BREAKS_ANYWHERE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** About how wide a character is, in ems of a bold headline. */
function advance(c: string): number {
  if (/[ijl.,:;!'’|]/.test(c)) return 0.29;
  if (/[Ifrt]/.test(c)) return 0.37;
  if (/[mwMW]/.test(c)) return 0.92;
  if (/[a-z\d]/.test(c)) return 0.59;
  if (/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(c)) return 0.5;
  return /\p{M}/u.test(c) ? 0 : /\p{Ll}/u.test(c) ? 0.65 : 0.75;
}

/**
 * How much a short title may grow, and the width of its longest word in ems. One more character
 * changes the size by 2.8%, so a corrected typo never makes a headline jump.
 */
export function titleFit(title: string): { grow: number; word: number } {
  const text = title.normalize();
  const words = text.split(/\s+|(?<=[-–—])/u).filter((word) => !BREAKS_ANYWHERE.test(word));
  const widest = Math.max(
    1,
    ...words.map((word) => Array.from(word).reduce((sum, c) => sum + advance(c), 0)),
  );
  return {
    grow: Number(Math.max(1, STEP ** (LENGTH - Array.from(text).length)).toFixed(3)),
    word: Number(widest.toFixed(2)),
  };
}

// ---- The box ----

export interface OpenerBox {
  className: string;
  style: string;
  pictureFirst: boolean;
  /** The picture's `sizes`. */
  sizes: string;
}

/**
 * The box around a title and its cover: on the post, and on the home page's lead. `beside` is the
 * lead of a home page whose post list sits next to it: its picture always takes its column's width.
 */
export function openerBox(
  look: Look,
  placed: Placed,
  title: string,
  where: 'post' | 'lead' | 'beside' = 'post',
): OpenerBox {
  const opening = where === 'beside' && placed.opening !== 'title' ? 'panorama' : placed.opening;
  const { grow, word } = titleFit(title);
  return {
    className: [
      'shell-opener',
      `shell-opener-${opening}`,
      ...(placed.shape === 'tall' ? ['shell-opener-tall'] : []),
    ].join(' '),
    style: `--_grow:${String(grow)};--_word:${String(word)}`,
    pictureFirst: look.covers.first === 'picture',
    sizes: openerSizes(look, opening, where),
  };
}

/** The width of the opening's picture, for `sizes`: it follows the look's CSS exactly. */
export function openerSizes(
  { header, headline, size, covers }: Look,
  opening: Placed['opening'],
  where: 'post' | 'lead' | 'beside' = 'post',
): string {
  const { width: frame, gap } = size;
  const slot = (wide: boolean, rail: boolean, beside: boolean): string => {
    let width = wide ? `min(${String(frame)}rem,92vw)` : 'min(92vw,100vw - 2rem)';
    if (rail)
      width = `min(${String(frame)}rem,min(100vw,${String(Math.max(110, frame + 24))}rem) - clamp(2rem,8vw,10rem) - 14rem)`;
    if (beside) width = `((${width} - 3rem) * 1.6 / 2.6)`;
    if (opening === 'book') width = `min(48rem,${width})`;
    if (wide && isBeside(opening)) {
      if (headline === 'label' && opening === 'portrait' && where === 'post')
        width = `min(65rem,${width})`;
      const share =
        opening === 'portrait' ? '/ 2' : covers.first === 'picture' ? '* 1.55 / 2.55' : '/ 2.55';
      width = `(${width} - ${String(gap)}rem) ${share}`;
    }
    return `calc(${width})`;
  };
  const rail = header === 'rail';
  const beside = where === 'beside';
  return [
    ...(rail ? [`(min-width:64rem) ${slot(true, true, beside)}`] : []),
    ...(beside ? [`(min-width:58rem) ${slot(true, false, true)}`] : []),
    `(min-width:50rem) ${slot(true, false, false)}`,
    slot(false, false, false),
  ].join(', ');
}

// ---- The home page's list ----

/** `sizes` of a picture in the post list, and whether the list shows it small (192 px). */
export function listSizes(posts: Look['posts']): { sizes: string; small: boolean } {
  switch (posts) {
    case 'rows':
      return { sizes: '(max-width: 48rem) 4rem, 6rem', small: true };
    case 'beside':
      return { sizes: '5rem', small: true };
    case 'spreads':
      return { sizes: '(min-width: 60rem) 20rem, 30vw', small: false };
    case 'cards':
    case 'grid':
      return { sizes: '(min-width: 50rem) 26rem, calc(100vw - 2rem)', small: false };
  }
}

/**
 * Stories in uneven pairs: each pair's share of the line, in per cent for the first. A picture and a
 * longer title ask for more room. The order never changes.
 */
export function spreadShare(
  pair: readonly { title: string; picture: boolean }[],
): number | undefined {
  const [first, second] = pair.map(
    ({ title, picture }) => (picture ? 1.35 : 0.85) + Math.min(1, Array.from(title).length / 100),
  );
  if (first === undefined || second === undefined) return undefined;
  return Math.max(36, Math.min(64, Math.round((100 * first) / (first + second))));
}

/** The width of an archive thumbnail, for `sizes`: at most 12 rem high and one column wide. */
export const thumbnailSizes = ({ width, height }: { width: number; height: number }): string =>
  width > 0 && height > 0
    ? `${String(Math.min(20, Math.ceil((12 * width) / height)))}rem`
    : '20rem';

/** The width of a picture in a group, by the share of its row it takes. */
export const plateSizes = (share: number): string =>
  `(min-width: 48rem) ${String(Math.ceil(58 * share))}rem, calc(100vw - 2rem)`;
