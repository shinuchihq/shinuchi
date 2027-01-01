// The fonts of a look (CP-0023). `system` uses the reader's own; the four pairs load web fonts
// through core's font system, which adds letters beyond Latin only on pages that need them.
import type { FontChoice } from '../types.js';
import type { Look } from './looks.js';

const web = (
  family: string,
  weights: string[],
  styles: FontChoice['styles'] = ['normal'],
): FontChoice => ({ family, provider: 'fontsource', weights, styles });

const PAIRS: Record<Exclude<Look['type'], 'system'>, { body: FontChoice; heading: FontChoice }> = {
  book: {
    body: web('Newsreader', ['200 800'], ['normal', 'italic']),
    heading: web('Newsreader', ['200 800']),
  },
  press: {
    body: web('Newsreader', ['200 800']),
    heading: web('Archivo', ['100 900']),
  },
  grotesk: {
    body: web('Space Grotesk', ['300 700']),
    heading: web('Space Grotesk', ['300 700']),
  },
  mono: {
    body: web('Space Grotesk', ['300 700']),
    heading: web('IBM Plex Mono', ['400', '600']),
  },
};

/** What the page loads: the writer's own font, or the pair's, or none. */
export function lookFonts(look: Look): { body: FontChoice | null; heading: FontChoice | null } {
  const pair = look.type === 'system' ? { body: null, heading: null } : PAIRS[look.type];
  return { body: look.fonts.body ?? pair.body, heading: look.fonts.heading ?? pair.heading };
}

const SERIF = "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif";
const SANS =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', Ubuntu, Cantarell, 'Helvetica Neue', Arial, sans-serif";

/**
 * The reader's own fonts, by headline: a serif for text under centred and bold headlines, and a sans
 * for the two technical ones. A centred headline is set in the text's serif.
 */
export function systemStacks(headline: Look['headline']): { body: string; heading: string } {
  const technical = headline === 'caption' || headline === 'label';
  return { body: technical ? SANS : SERIF, heading: headline === 'centered' ? SERIF : SANS };
}
