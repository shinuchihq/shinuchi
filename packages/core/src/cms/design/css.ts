// One stylesheet for the Design screen's preview: core's rules, the tokens and the look being tried,
// then the site's own CSS, in the order a page loads them (Layout.astro). Browser-safe.
import { lookCss } from '../../looks/css.js';
import type { Look } from '../../looks/looks.js';
import type { Settings } from '../../settings/schemas.js';
import { tokensCss } from '../../tokens/tokens.js';
import type { FontChoice } from '../../types.js';
import type { DesignData } from './data.js';
import { headlineFamily } from './fonts.js';

export type Scheme = 'light' | 'dark';

/**
 * Text as a reader with one colour scheme gets it: a frame can't be told which one to have, so the
 * question is answered in the CSS and in a picture's sources.
 */
export const inScheme = (text: string, scheme: Scheme): string =>
  text.replace(/\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/gi, (_, asked: string) =>
    asked.toLowerCase() === scheme ? '(min-width: 0)' : '(max-width: 0)',
  );

/** The font of each slot, where it isn't the one the site loads there; until it is here, the reader's own. */
function fontLines(design: Settings['design'], live: Settings['design']['fonts']): string {
  const line = (name: 'body' | 'heading', font: FontChoice | null) =>
    font === null || font.family === live[name]?.family
      ? ''
      : `--shell-font-${name}: '${(name === 'body' ? font.family : headlineFamily(font.family)).replace(/[\\']/g, '\\$&')}', ${name === 'body' ? 'serif' : 'sans-serif'};`;
  return `:root { ${line('body', design.fonts.body)} ${line('heading', design.fonts.heading)} }`;
}

export function designCss(
  data: Pick<DesignData, 'css' | 'parts' | 'theme'>,
  chosen: {
    /** The colours, fonts and sizes in use: under a look, the look's (designUnder). */
    design: Settings['design'];
    look: Look | null;
    /** The theme in use, which a look replaces. */
    theme: string;
    scheme: Scheme;
    /** The fonts the live site loads. */
    live: Settings['design']['fonts'];
  },
): string {
  const { design, look, theme, scheme, live } = chosen;
  const asBuilt = look === null && theme === data.theme;
  return inScheme(
    [
      data.css.before,
      look === null ? '' : lookCss(look, (name) => data.parts[name] ?? ''),
      tokensCss(design, look),
      fontLines(design, live),
      asBuilt ? data.css.after : (data.css.own ?? data.css.after),
      `:root { color-scheme: ${scheme}; }`,
    ].join('\n'),
    scheme,
  );
}
