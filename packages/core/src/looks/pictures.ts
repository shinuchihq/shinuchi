// The picture widths a look adds, and whether the site has room for them (CP-0023, Lighter pages).
import type { Look } from './looks.js';
import { listSizes } from './opening.js';

/** Where a cover shows: its post or a lead, a list of posts, or the archive's thumbnails. */
export type PictureUse = 'page' | 'thumbnail' | Look['posts'];

/** `lighter` is false on a site too big for the two extra widths, 192 and 720 px. */
export function pictureWidths(use: PictureUse, lighter: boolean): number[] {
  if (use === 'thumbnail') return lighter ? [192, 480, 960] : [480, 960];
  if (use !== 'page' && listSizes(use).small) return lighter ? [192, 480] : [480];
  return use === 'page' && lighter ? [480, 720, 960, 1440] : [480, 960, 1440];
}

/** An estimate past this leaves the extra widths out; a deployment stops at 18,000 (§10.4). */
export const ROOM_FOR_WIDTHS = 17_000;

export interface SiteSize {
  pages: number;
  /** Different pictures in posts, covers included. */
  pictures: number;
  covers: number;
  tags: number;
  /** Files in public/. */
  others: number;
}

/**
 * About how many files a build under a look makes, on the high side: the editor's and the machine
 * files; a page and a social card for each entry; three widths, the original and an email's copy of
 * each picture; the two extra widths of each cover; and a page for each tag.
 */
export const estimateFiles = ({ pages, pictures, covers, tags, others }: SiteSize): number =>
  1200 + 2 * pages + 5 * pictures + 2 * covers + 2 * tags + others;
