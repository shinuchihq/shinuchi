// Which font subsets a site's language needs (Theme and visuals tab, Fonts; §10.4). The build asks
// Astro's fonts for these, and the page preloads the one its text mostly uses. Also how a headline
// font without a bold of its own is declared.

/** The script a language's text mostly uses, beyond Latin. */
const SCRIPTS: Record<string, string> = {
  hi: 'devanagari',
  mr: 'devanagari',
  ne: 'devanagari',
  sa: 'devanagari',
  ru: 'cyrillic',
  uk: 'cyrillic',
  bg: 'cyrillic',
  sr: 'cyrillic',
  el: 'greek',
};

/** The subset a language's text mostly uses, for the one preloaded body file. */
export function mainSubset(language: string): string {
  return SCRIPTS[language.toLowerCase().split('-')[0] ?? ''] ?? 'latin';
}

/** Every subset the fonts load: Latin and its extension, and the language's own script. */
export function subsetsFor(language: string): string[] {
  const main = mainSubset(language);
  return main === 'latin' ? ['latin', 'latin-ext'] : ['latin', 'latin-ext', main];
}

/** A face as Astro's providers and the Design screen's preview hold it. */
interface Face {
  weight?: string | number | [number, number];
}

const span = ({ weight = 400 }: Face): number[] =>
  (Array.isArray(weight) ? weight : String(weight).split(' ')).map(Number);

/**
 * Headline faces, where the family has no bold: its heaviest then stands for every heavier weight.
 * Otherwise the browser thickens the letters itself, and in a narrow family such as Anton they run
 * into each other. Browsers do that for weights from 600 when the face is lighter than 600.
 */
export function withOwnBold<T extends Face>(faces: readonly T[]): T[] {
  const heaviest = Math.max(...faces.flatMap(span));
  if (!(heaviest < 600)) return [...faces];
  return faces.map((face) =>
    span(face).includes(heaviest) ? { ...face, weight: `${String(span(face)[0])} 900` } : face,
  );
}
