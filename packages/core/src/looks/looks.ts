// The design engine's data (CP-0023; Theme and visuals tab, The design engine). A look is a complete
// design written as choices. This file holds the choices, their limits, what a missing one means
// and the four starting points. No Node imports: the editor's Design screen runs it too.
import type { FontChoice, Palette } from '../types.js';

/** The choices of each part, the first being what an unknown word becomes. */
export const PARTS = {
  header: ['simple', 'banner', 'rail', 'strip'],
  headline: ['centered', 'bold', 'caption', 'label'],
  posts: ['rows', 'cards', 'grid', 'beside', 'spreads'],
  archive: ['list', 'years', 'contact', 'numbered'],
  text: ['initial', 'pullquote', 'pictures', 'ruled'],
  gallery: ['rows', 'tiles'],
  type: ['system', 'book', 'press', 'grotesk', 'mono'],
} as const;
export type PartName = keyof typeof PARTS;

/** The openings a cover's shape, or a post's own `composition`, can ask for. */
export const OPENINGS = ['book', 'panorama', 'split', 'portrait'] as const;
export type Opening = (typeof OPENINGS)[number];

/** Whether a header that draws a small mark beside the site's name does, on a site without a logo. */
export const MARKS = ['shown', 'hidden'] as const;

export type Mode = 'adaptive' | 'fixed';

export type LookParts = { [K in PartName]: (typeof PARTS)[K][number] };

export interface Look extends LookParts {
  mark: (typeof MARKS)[number];
  /** The writer's own fonts, which replace the pair's. */
  fonts: { body: FontChoice | null; heading: FontChoice | null };
  colors: { light: Palette; dark: Palette };
  /** Characters in a line of text. */
  measure: number;
  /** Rounded corners, in pixels. */
  radius: number;
  size: {
    /** The headline on a phone and on a large screen, in rem. It grows evenly between them. */
    headline: { min: number; max: number };
    /** The text of a post on a large screen, in pixels; every other size follows it. */
    text: number;
    /** The widest layout, in rem. */
    width: number;
    /** Between picture and title, in rem. */
    gap: number;
  };
  covers: {
    wide: Opening;
    square: Opening;
    tall: Opening;
    /** Every post's opening while the mode is fixed. */
    fixed: Opening;
    first: 'picture' | 'title';
    /** The most of a phone's height a tall cover takes, in per cent. */
    phone: number;
  };
  count: {
    /** Posts beside the lead, before the list goes on below it. */
    beside: number;
    /** Pictures in one row of a gallery. */
    row: number;
  };
}

/** [least, most, what the message calls it]; whole numbers unless the last item says otherwise. */
export const LIMITS = {
  measure: [50, 90, 'a whole number from 50 to 90'],
  radius: [0, 16, 'a whole number from 0 to 16'],
  'size.headline.min': [1.8, 3, 'a number from 1.8 to 3', true],
  'size.headline.max': [3, 7, 'a number from 3 to 7', true],
  'size.text': [16, 24, 'a whole number from 16 to 24'],
  'size.width': [54, 100, 'a number from 54 to 100', true],
  'size.gap': [0.5, 4, 'a number from 0.5 to 4', true],
  'covers.phone': [30, 40, 'a whole number from 30 to 40'],
  'count.beside': [1, 4, 'a whole number from 1 to 4'],
  'count.row': [2, 5, 'a whole number from 2 to 5'],
} as const satisfies Record<string, readonly [number, number, string, true?]>;
export type LimitName = keyof typeof LIMITS;

const palette = (
  background: string,
  text: string,
  muted: string,
  accent: string,
  border: string,
): Palette => ({ background, text, muted, accent, border });

const SHARED = {
  mark: 'shown',
  fonts: { body: null, heading: null },
  measure: 62,
  radius: 0,
} as const;

/** The looks that ship with Shinuchi. Their values may change in a minor version; their names stay. */
export const STARTING_POINTS = {
  Literary: {
    ...SHARED,
    header: 'simple',
    headline: 'centered',
    posts: 'rows',
    archive: 'list',
    text: 'initial',
    gallery: 'tiles',
    type: 'system',
    colors: {
      light: palette('#faf6ec', '#27231e', '#655d50', '#983421', '#988d75'),
      dark: palette('#211e1a', '#fbf3e2', '#cec2ad', '#ffac93', '#837664'),
    },
    size: { headline: { min: 2.2, max: 5.5 }, text: 20, width: 68, gap: 1.75 },
    covers: {
      wide: 'panorama',
      square: 'portrait',
      tall: 'portrait',
      fixed: 'book',
      first: 'title',
      phone: 40,
    },
    count: { beside: 3, row: 3 },
  },
  Editorial: {
    ...SHARED,
    header: 'banner',
    headline: 'bold',
    posts: 'cards',
    archive: 'years',
    text: 'pullquote',
    gallery: 'tiles',
    type: 'system',
    colors: {
      light: palette('#fbfaf6', '#191916', '#55534e', '#c72f19', '#948f87'),
      dark: palette('#191918', '#fffdf7', '#c9c6bb', '#ff9279', '#817e75'),
    },
    size: { headline: { min: 2.2, max: 5.6 }, text: 20, width: 84, gap: 2.2 },
    covers: {
      wide: 'split',
      square: 'portrait',
      tall: 'portrait',
      fixed: 'book',
      first: 'picture',
      phone: 40,
    },
    count: { beside: 3, row: 3 },
  },
  Photographic: {
    ...SHARED,
    header: 'rail',
    headline: 'caption',
    posts: 'grid',
    archive: 'contact',
    text: 'pictures',
    gallery: 'rows',
    type: 'system',
    colors: {
      light: palette('#f5f5f2', '#111415', '#545855', '#346220', '#889084'),
      dark: palette('#101313', '#f4f5f1', '#b4bcb8', '#d8fc72', '#5d635e'),
    },
    size: { headline: { min: 2.2, max: 3.2 }, text: 20, width: 100, gap: 1.3 },
    covers: {
      wide: 'panorama',
      square: 'portrait',
      tall: 'portrait',
      fixed: 'book',
      first: 'picture',
      phone: 40,
    },
    count: { beside: 3, row: 3 },
  },
  Fieldbook: {
    ...SHARED,
    header: 'strip',
    headline: 'label',
    posts: 'beside',
    archive: 'numbered',
    text: 'ruled',
    gallery: 'tiles',
    type: 'system',
    colors: {
      light: palette('#eff2e6', '#183b73', '#404f63', '#a72d11', '#7c8d95'),
      dark: palette('#11263b', '#e3effd', '#bdcad9', '#ffa07e', '#647990'),
    },
    size: { headline: { min: 2, max: 3.4 }, text: 20, width: 82, gap: 1.8 },
    covers: {
      wide: 'panorama',
      square: 'split',
      tall: 'portrait',
      fixed: 'book',
      first: 'title',
      phone: 40,
    },
    count: { beside: 3, row: 3 },
  },
} as const satisfies Record<string, Look>;
export type StartingPoint = keyof typeof STARTING_POINTS;
export const STARTING_NAMES = Object.keys(STARTING_POINTS) as StartingPoint[];

export const isStartingPoint = (name: string): name is StartingPoint =>
  Object.hasOwn(STARTING_POINTS, name);

/**
 * What a key missing from a saved look means. Part of the frozen settings (§7.5), so it holds its
 * own values: a change to a starting point can't change a look made from it.
 */
export const MISSING: Look = {
  header: 'simple',
  headline: 'bold',
  posts: 'cards',
  archive: 'list',
  text: 'pullquote',
  gallery: 'tiles',
  type: 'system',
  mark: 'shown',
  fonts: { body: null, heading: null },
  colors: {
    light: palette('#fbfaf6', '#191916', '#55534e', '#c72f19', '#948f87'),
    dark: palette('#191918', '#fffdf7', '#c9c6bb', '#ff9279', '#817e75'),
  },
  measure: 62,
  radius: 0,
  size: { headline: { min: 2.2, max: 5.5 }, text: 20, width: 80, gap: 2 },
  covers: {
    wide: 'panorama',
    square: 'portrait',
    tall: 'portrait',
    fixed: 'book',
    first: 'title',
    phone: 40,
  },
  count: { beside: 3, row: 3 },
};

/** A name a writer may give a look: letters, digits, spaces, hyphens and underscores, up to 64. */
export const isLookName = (name: string): boolean =>
  /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,63}$/u.test(name) &&
  name === name.trim() &&
  name.toLowerCase() !== 'default' &&
  !isStartingPoint(name) &&
  !Object.hasOwn(Object.prototype, name);
