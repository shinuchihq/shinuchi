// The email stage's inline styles (Build tab, Email rendering). Every style is written longhand,
// because Outlook ignores some shorthands; system fonts only, and the light colours.

export const FONTS = {
  sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', Times, serif",
  mono: "Menlo, Consolas, 'Courier New', monospace",
} as const;

/** Code and callouts sit on this. */
const PANEL = '#f3f2ee';

export interface EmailColors {
  text: string;
  muted: string;
  accent: string;
  border: string;
  background: string;
}

const SANS_FAMILY =
  /\b(sans|grotesk|grotesque|gothic|inter|roboto|lato|montserrat|poppins|nunito|raleway|manrope|rubik|outfit|figtree|ubuntu|cantarell|helvetica|arial|verdana)\b/i;

/**
 * Whether the email body uses the serif stack: yes for the default body font, which is a serif
 * stack (Theme and visuals tab), and for a chosen family unless its name marks it as a sans.
 */
export function bodyIsSerif(family: string | null): boolean {
  return family === null || !SANS_FAMILY.test(family);
}

const join = (declarations: Record<string, string>): string =>
  Object.entries(declarations)
    .map(([property, value]) => `${property}:${value}`)
    .join(';');

const margin = (top: string, right: string, bottom: string, left: string) => ({
  'margin-top': top,
  'margin-right': right,
  'margin-bottom': bottom,
  'margin-left': left,
});

const padding = (top: string, right: string, bottom: string, left: string) => ({
  'padding-top': top,
  'padding-right': right,
  'padding-bottom': bottom,
  'padding-left': left,
});

export type BodyStyles = ReturnType<typeof bodyStyles>;

/** The style attribute of each body element (Build tab, Email rendering, Body elements). */
export function bodyStyles(colors: EmailColors) {
  const heading = (size: number) =>
    join({
      ...margin('32px', '0', '12px', '0'),
      'font-family': FONTS.sans,
      'font-size': `${String(size)}px`,
      'font-weight': '700',
      'line-height': '1.3',
      color: colors.text,
    });
  return {
    p: join(margin('0', '0', '16px', '0')),
    h2: heading(24),
    h3: heading(20),
    h4: heading(18),
    a: join({ color: colors.accent, 'text-decoration': 'underline' }),
    list: join({ ...margin('0', '0', '16px', '0'), 'padding-left': '24px' }),
    li: join(margin('0', '0', '6px', '0')),
    quote: join({
      ...margin('0', '0', '16px', '0'),
      'padding-left': '16px',
      'border-left-width': '3px',
      'border-left-style': 'solid',
      'border-left-color': colors.border,
      color: colors.muted,
    }),
    pre: join({
      ...margin('0', '0', '16px', '0'),
      ...padding('12px', '12px', '12px', '12px'),
      'background-color': PANEL,
      'font-family': FONTS.mono,
      'font-size': '14px',
      'line-height': '1.5',
      'white-space': 'pre-wrap',
      'word-break': 'break-word',
    }),
    code: join({
      'font-family': FONTS.mono,
      'font-size': '0.9em',
      'background-color': PANEL,
      ...padding('1px', '4px', '1px', '4px'),
    }),
    /** Code inside a pre keeps the pre's look. */
    preCode: join({ 'font-family': FONTS.mono }),
    table: join({ 'border-collapse': 'collapse', ...margin('0', '0', '16px', '0') }),
    cell: join({
      'border-width': '1px',
      'border-style': 'solid',
      'border-color': colors.border,
      ...padding('6px', '10px', '6px', '10px'),
      'font-size': '15px',
    }),
    img: join({
      display: 'block',
      width: '100%',
      'max-width': '600px',
      height: 'auto',
      'border-width': '0',
    }),
    /** An image narrower than 600 px keeps its own width. */
    narrowImg: join({ display: 'block', 'max-width': '100%', height: 'auto', 'border-width': '0' }),
    caption: join({
      ...margin('8px', '0', '16px', '0'),
      'font-family': FONTS.sans,
      'font-size': '14px',
      color: colors.muted,
    }),
    figure: join(margin('0', '0', '16px', '0')),
    callout: join({
      ...margin('0', '0', '16px', '0'),
      'border-collapse': 'collapse',
      width: '100%',
    }),
    calloutCell: join({
      'border-left-width': '4px',
      'border-left-style': 'solid',
      'border-left-color': colors.accent,
      ...padding('12px', '16px', '12px', '16px'),
      'background-color': PANEL,
    }),
    calloutTitle: join({ ...margin('0', '0', '8px', '0'), 'font-weight': '700' }),
    button: join({ ...margin('0', '0', '16px', '0'), 'border-collapse': 'separate' }),
    buttonCell: join({
      'background-color': colors.accent,
      'border-radius': '6px',
      ...padding('12px', '20px', '12px', '20px'),
    }),
    buttonLink: join({
      color: colors.background,
      'font-family': FONTS.sans,
      'font-size': '16px',
      'font-weight': '700',
      'text-decoration': 'none',
      display: 'inline-block',
    }),
  };
}
