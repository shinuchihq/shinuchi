// What the Design screen changes in src/settings/design.json (CP-0023; Writer and CMS tab, Design
// screen). Pure, so its tests need no browser. A save writes the keys the writer changed and leaves
// every other as it was, including keys this version doesn't know.
import {
  isLookName,
  isStartingPoint,
  OPENINGS,
  PARTS,
  STARTING_NAMES,
  STARTING_POINTS,
  type Look,
  type Mode,
  type StartingPoint,
} from '../../looks/looks.js';
import { NO_LOOK } from '../../looks/read.js';
import type { ThemeDefaults } from '../../types.js';

type Values = Record<string, unknown>;
const isValues = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const without = (values: Values, ...keys: string[]): Values =>
  Object.fromEntries(Object.entries(values).filter(([key]) => !keys.includes(key)));
const editionOf = (values: Values): Values => (isValues(values.edition) ? values.edition : {});

/** design.json as written. A site may have no such file, which means every default. */
export function readDesignFile(source: string | undefined): Values {
  if (source === undefined || source.trim() === '') return {};
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    value = null;
  }
  if (!isValues(value))
    throw new Error(
      'src/settings/design.json isn’t readable, so it can’t be changed here. Fix it on GitHub, then reload this page.',
    );
  return value;
}

export const designFile = (values: Values): string => `${JSON.stringify(values, null, 2)}\n`;

/** The saved looks as the file holds them, unread. */
export const savedLooks = (values: Values): Values => {
  const { looks } = editionOf(values);
  return isValues(looks) ? looks : {};
};

/** Chooses a look, saving one first if `save` is given. */
export function withLook(
  values: Values,
  choice: { name: string; mode: Mode; save?: Look },
): Values {
  const looks = {
    ...savedLooks(values),
    ...(choice.save === undefined ? {} : { [choice.name]: choice.save }),
  };
  const edition: Values = {
    ...without(editionOf(values), 'mode', 'looks'),
    look: choice.name,
    // Only a look reads the mode, and `adaptive` is what no mode means.
    ...(choice.mode === 'fixed' ? { mode: 'fixed' } : {}),
    ...(Object.keys(looks).length === 0 ? {} : { looks }),
  };
  const others = without(values, 'edition');
  // A site back on the original design, with nothing of the engine to keep, has the file it had.
  return choice.name === NO_LOOK && Object.keys(edition).length === 1
    ? others
    : { ...others, edition };
}

export function withoutLook(values: Values, name: string): Values {
  const looks = without(savedLooks(values), name);
  const edition = {
    ...without(editionOf(values), 'looks'),
    ...(Object.keys(looks).length === 0 ? {} : { looks }),
  };
  return { ...values, edition };
}

/** Why a look can't have this name, or null. */
export function nameProblem(name: string, taken: readonly string[]): string | null {
  if (name === '') return 'Give the look a name.';
  if (isStartingPoint(name) || name.toLowerCase() === NO_LOOK)
    return `${name} is the name of a look that comes with Shinuchi. Choose another.`;
  if (!isLookName(name)) return 'Use letters, digits, spaces and hyphens, up to 64.';
  // A file on some computers can't tell two names apart by their capitals, and neither can a reader.
  if (taken.some((other) => other.toLowerCase() === name.toLowerCase()))
    return `You already have a look named ${name}. Choose it to change it, or use another name.`;
  return null;
}

/** The original design's settings the screen changes, by where they stand in design.json. */
export type OriginalKey =
  | `colors.${'light' | 'dark'}.${'background' | 'text' | 'muted' | 'accent' | 'border'}`
  | `fonts.${'body' | 'heading'}`
  | 'scale'
  | 'measure'
  | 'radius'
  | 'homeLayout'
  | 'postWidth';

const at = (values: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((v, k) => (isValues(v) ? v[k] : undefined), values);
const same = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string'
    ? a.toLowerCase() === b.toLowerCase() // #7A1F5C and #7a1f5c are one colour
    : JSON.stringify(a) === JSON.stringify(b);

function put(values: Values, [key = '', ...rest]: string[], value: unknown): Values {
  const inside =
    rest.length === 0 ? value : put(isValues(values[key]) ? values[key] : {}, rest, value);
  const others = without(values, key);
  const gone = inside === undefined || (isValues(inside) && Object.keys(inside).length === 0);
  if (gone) return others;
  return { ...values, [key]: inside };
}

/** What a missing key means: the theme's own, or Shinuchi's. */
export type Defaults = ThemeDefaults & { homeLayout: string; postWidth: string };

/** Sets one key, or takes it out when it says no more than the default does. */
export const withOriginal = (
  values: Values,
  key: OriginalKey,
  value: unknown,
  defaults: Defaults,
): Values => put(values, key.split('.'), same(value, at(defaults, key)) ? undefined : value);

export const originalOf = (values: Values, key: OriginalKey, defaults: Defaults): unknown =>
  at(values, key) ?? at(defaults, key);

const THEME_KEYS: readonly OriginalKey[] = [
  ...(['light', 'dark'] as const).flatMap((mode) =>
    (['background', 'text', 'muted', 'accent', 'border'] as const).map(
      (role) => `colors.${mode}.${role}` as const,
    ),
  ),
  'fonts.body',
  'fonts.heading',
  'scale',
  'measure',
  'radius',
];

/**
 * Chooses a theme (CP-0001). A value equal to what the theme before it set says nothing of the
 * writer's, so it goes, and the new theme's shows.
 */
export function withTheme(values: Values, name: string, before: Defaults): Values {
  const kept = THEME_KEYS.reduce((v, key) => {
    const own = at(v, key);
    return own === undefined ? v : withOriginal(v, key, own, before);
  }, values);
  const rest = without(kept, 'theme');
  return name === NO_LOOK ? rest : { ...rest, theme: name };
}

// ---- Mix ----

const pick = <T>(items: readonly T[], random: () => number): T =>
  items[Math.min(items.length - 1, Math.floor(random() * items.length))] as T;

/**
 * A look drawn at random. Headline sizes come from the starting point the headline was drawn for, the
 * width from its header's, and the colours stay together, so every mix is one that reads well. It
 * never brings a web font, which would slow the site down without the writer asking.
 */
export function mixedLook(random: () => number = Math.random): Look {
  const from = (part: 'header' | 'headline', choice: string): Look =>
    STARTING_POINTS[
      STARTING_NAMES.find((name) => STARTING_POINTS[name][part] === choice) as StartingPoint
    ];
  const header = pick(PARTS.header, random);
  const headline = pick(PARTS.headline, random);
  const arranged: Look = STARTING_POINTS[pick(STARTING_NAMES, random)];
  const coloured: Look = STARTING_POINTS[pick(STARTING_NAMES, random)];
  return {
    ...arranged,
    header,
    headline,
    posts: pick(PARTS.posts, random),
    archive: pick(PARTS.archive, random),
    text: pick(PARTS.text, random),
    gallery: pick(PARTS.gallery, random),
    type: 'system',
    colors: coloured.colors,
    size: {
      ...arranged.size,
      headline: from('headline', headline).size.headline,
      width: from('header', header).size.width,
    },
    covers: {
      ...arranged.covers,
      wide: pick(['panorama', 'split'], random),
      square: pick(['portrait', 'split'], random),
      tall: pick(['portrait', 'split'], random),
      fixed: pick(OPENINGS, random),
      first: pick(['picture', 'title'], random),
    },
  };
}
