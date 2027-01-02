// A look's stylesheet (CP-0023): the shared shape and the seven chosen parts, in one cascade layer
// after core's. Theme and custom CSS are outside every layer, so they win over all of it. Only the
// chosen parts are ever read. No Node imports: the editor's previews assemble the same CSS.
import { lookFonts } from './fonts.js';
import { between } from '../tokens/fluid.js';
import { OPENINGS, PARTS, type Look } from './looks.js';

/** The parts that have a stylesheet; `type` is the fonts, which are tokens. */
const STYLED = ['header', 'headline', 'posts', 'archive', 'text', 'gallery'] as const;

/** Every stylesheet a look can use, by its path under styles/. */
export const LOOK_STYLES: readonly string[] = [
  'base',
  'plates',
  'blocks',
  ...STYLED.flatMap((part) => PARTS[part].map((choice) => `${part}/${choice}`)),
  'print',
];

/** The files one look uses, in order. */
export const stylesOf = (look: Look): string[] => [
  'base',
  'plates',
  'blocks',
  ...STYLED.map((part) => `${part}/${look[part]}`),
  'print',
];

/** `read` gives a stylesheet of LOOK_STYLES by its name. */
export function lookCss(look: Look, read: (name: string) => string): string {
  // The technical headlines were drawn for their pair's wide letters. In the reader's own font, or one
  // the writer chose, letters set as tightly run together.
  const drawnFor = look.fonts.heading === null && lookFonts(look).heading !== null;
  // The others suit the reader's own fonts too, but not every font a writer can choose.
  const own = look.fonts.heading !== null;
  return [
    '@layer shell-look {',
    `:root { --_tight: ${drawnFor ? '1' : '0.4'}; --_own: ${own ? '0.4' : '1'};${look.mark === 'hidden' ? ' --_mark: none;' : ''} }`,
    `.shell-opener-tall { --_phone: ${String(look.covers.phone)}svh; }`,
    ...stylesOf(look).map(read),
    '}',
    '',
  ].join('\n');
}

/** A phone's width and a large screen's, in rem: a headline is at its smallest and largest there. */
const PHONE = 24;
const LARGE = 100;

/** The tokens a look adds, beside those every design has (Interfaces tab, Design tokens). */
export function lookTokens({ size }: Look): Record<string, string> {
  const { min, max } = size.headline;
  return {
    '--shell-frame': `${String(size.width)}rem`,
    '--shell-gutter': `${String(size.gap)}rem`,
    '--shell-display': between(min, max, PHONE, LARGE),
  };
}

/** The openings that have a class of their own, and the one without a cover. */
export const OPENER_CLASSES = [...OPENINGS, 'title'].map((name) => `shell-opener-${name}`);
