// Which font subsets a site's language needs (Theme and visuals tab, Fonts; §10.4). The build asks
// Astro's fonts for these, and the page preloads the one its text mostly uses.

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
