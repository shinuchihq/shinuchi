// The fonts of the Design screen (CP-0023; Writer and CMS tab, Design screen): a short list to try, and
// where the preview gets one the site doesn't have yet. Only the editor asks for these files, and
// only once the writer picks a font; the build puts the chosen ones on the site itself (§10.1).
import type { FontChoice } from '../../types.js';
import { subsetsFor, withOwnBold } from '../../theme/fonts.js';

/** What to load of each: the weights Fontsource has, and italics where the family draws its own. */
type Listed = readonly [family: string, weights: string, italic: boolean];

/** Free fonts (SIL Open Font License) that Fontsource serves, read from its list on 28 Dec 2026. */
export const FONT_LIST: Readonly<Record<string, readonly Listed[]>> = {
  'Serif, for reading': [
    ['Crimson Pro', '200 900', true],
    ['EB Garamond', '400 800', true],
    ['Libre Baskerville', '400 700', true],
    ['Literata', '200 900', true],
    ['Lora', '400 700', true],
    ['Merriweather', '300 900', true],
    ['Newsreader', '200 800', true],
    ['Source Serif 4', '200 900', true],
  ],
  'Sans, for reading': [
    ['Atkinson Hyperlegible', '400, 700', true],
    ['DM Sans', '100 900', true],
    ['Figtree', '300 900', true],
    ['Inter', '100 900', true],
    ['Lexend', '100 900', false],
    ['Manrope', '200 800', false],
    ['Source Sans 3', '200 900', true],
    ['Work Sans', '100 900', true],
  ],
  'With more character': [
    ['Archivo', '100 900', true],
    ['Bricolage Grotesque', '200 800', false],
    ['Caveat', '400 700', false],
    ['DM Serif Display', '400', true],
    ['Fraunces', '100 900', true],
    ['Oswald', '200 700', false],
    ['Playfair Display', '400 900', true],
    ['Space Grotesk', '300 700', false],
  ],
  Typewriter: [
    ['Courier Prime', '400, 700', true],
    ['IBM Plex Mono', '400, 700', true],
    ['JetBrains Mono', '100 800', true],
    ['Space Mono', '400, 700', true],
  ],
};

export const listWeights = (text: string): string[] => text.split(',').map((w) => w.trim());

/** A listed font as design.json holds it. Headlines leave italics out, which no look sets them in. */
export function listedFont(family: string, use: 'body' | 'heading'): FontChoice | null {
  const found = Object.values(FONT_LIST)
    .flat()
    .find(([name]) => name === family);
  if (found === undefined) return null;
  const [, weights, italic] = found;
  return {
    family,
    provider: 'fontsource',
    weights: listWeights(weights),
    styles: italic && use === 'body' ? ['normal', 'italic'] : ['normal'],
  };
}

/** Whether a choice is one of the list's, so the screen shows its name and nothing to fill in. */
export const isListed = (choice: FontChoice): boolean =>
  choice.provider === 'fontsource' &&
  (['body', 'heading'] as const).some(
    (use) => JSON.stringify(listedFont(choice.family, use)) === JSON.stringify(choice),
  );

/** Where the browser takes each subset's letters from. Google's own ranges, which Fontsource uses. */
const RANGES: Record<string, string> = {
  latin:
    'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  'latin-ext':
    'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  cyrillic: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  greek: 'U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF',
  devanagari:
    'U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF',
};

/** The one host the editor's policy lets a font come from (csp/config.ts). */
export const FONT_FILES = 'https://cdn.jsdelivr.net/fontsource/fonts/';

export interface FontFile {
  family: string;
  url: string;
  weight: string;
  style: string;
  range: string;
}

/**
 * The files of a font on Fontsource, which has Google's too. Those the text needs first come first:
 * they say whether the font is there at all.
 */
export function fontFiles(choice: FontChoice, language: string): FontFile[] {
  const id = choice.family
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return subsetsFor(language).flatMap((subset) =>
    choice.styles.flatMap((style) =>
      choice.weights.map((weight) => {
        const file = weight.includes(' ')
          ? `${id}:vf@latest/${subset}-wght-${style}.woff2`
          : `${id}@latest/${subset}-${weight}-${style}.woff2`;
        return {
          family: choice.family,
          url: `${FONT_FILES}${file}`,
          weight,
          style,
          range: RANGES[subset] ?? 'U+0-10FFFF',
        };
      }),
    ),
  );
}

/** What the preview calls a headline font, which one family can be beside the text's (withOwnBold). */
export const headlineFamily = (family: string): string => `${family} for headlines`;

/** The files of a headline font, declared as the build declares them. */
export const headlineFiles = (choice: FontChoice, language: string): FontFile[] =>
  withOwnBold(fontFiles(choice, language)).map((file) => ({
    ...file,
    family: headlineFamily(file.family),
  }));

const quoted = (family: string): string => `'${family.replace(/[\\']/g, '\\$&')}'`;

export const fontFaces = (files: readonly FontFile[]): string =>
  files
    .map(
      ({ family, url, weight, style, range }) =>
        `@font-face { font-family: ${quoted(family)}; src: url('${url}') format('woff2'); font-weight: ${weight}; font-style: ${style}; font-display: swap; unicode-range: ${range}; }`,
    )
    .join('\n');
