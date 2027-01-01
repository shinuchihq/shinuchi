// Which theme a build uses, and what its tokens change (CP-0001; Theme and visuals tab, Theme picker).
// design.json's name only ever picks among the themes astro.config.ts installed: it is never looked
// up as a package or a file.
import { DEFAULT_THEME, designSchema, type Settings } from '../settings/schemas.js';
import type { ShellOptions, ThemeDefaults } from '../types.js';

export interface Themes {
  /** The names shell({ themes }) installed, in order. */
  installed: string[];
  /** The name shell({ theme }) sets, which wins over the writer's choice. */
  pinned: string | null;
  /** The look of the theme in use, before design.json. */
  defaults: ThemeDefaults;
  /** The same for each theme a writer can choose, by name, with Shinuchi's own as `default`. */
  looks: Record<string, ThemeDefaults>;
}

/** What a theme may set; every other key of design.json stays the writer's. */
const TOKEN_KEYS = ['colors', 'fonts', 'scale', 'measure', 'radius'] as const;

type Values = Record<string, unknown>;

/** Only the keys of ThemeDefaults, whatever else a theme's tokens hold. */
export function themeTokens(tokens: object | undefined): Values {
  const values = (tokens ?? {}) as Values;
  return Object.fromEntries(
    TOKEN_KEYS.flatMap((key) => (values[key] === undefined ? [] : [[key, values[key]]])),
  );
}

export function chooseTheme(
  given: ShellOptions,
  choice: string,
): { options: ShellOptions; themes: Themes; warning?: string } {
  const installed = given.themes ?? [];
  const theme = given.theme ?? installed.find(({ name }) => name === choice);
  const defaults = (tokens?: object): ThemeDefaults => {
    const { colors, fonts, scale, measure, radius } = designWith(tokens, {});
    return { colors, fonts, scale, measure, radius };
  };
  const themes: Themes = {
    installed: installed.map(({ name }) => name),
    pinned: given.theme?.name ?? null,
    defaults: defaults(theme?.tokens),
    looks: {
      [DEFAULT_THEME]: defaults(),
      ...Object.fromEntries(
        (given.theme ? [given.theme] : installed).map(({ name, tokens }) => [
          name,
          defaults(tokens),
        ]),
      ),
    },
  };
  if (theme !== undefined) return { options: { ...given, theme }, themes };
  if (choice === DEFAULT_THEME) return { options: given, themes };
  return {
    options: given,
    themes,
    warning: `src/settings/design.json → theme: no theme named ${JSON.stringify(choice)} is installed, so the site uses the default theme. Choose another under Design, or add it to shell({ themes }) in astro.config.ts`,
  };
}

/** design.json as written, over a theme's tokens. A font is one choice, replaced or turned off whole. */
export function designWith(tokens: object | undefined, written: Values): Settings['design'] {
  const base = themeTokens(tokens);
  const over = (key: string, value: unknown): unknown => ({
    ...(base[key] as Values | undefined),
    ...(value as Values | undefined),
  });
  const colors = base.colors as Values | undefined;
  const own = written.colors as Values | undefined;
  return designSchema.parse({
    ...base,
    ...written,
    colors: {
      ...(over('colors', own) as Values),
      light: { ...(colors?.light as Values), ...(own?.light as Values) },
      dark: { ...(colors?.dark as Values), ...(own?.dark as Values) },
    },
    fonts: over('fonts', written.fonts),
  });
}
