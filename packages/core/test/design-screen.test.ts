// The Design screen's own rules (CP-0023, step 8): what it writes to design.json, what a mix may be,
// and how the preview's stylesheet is put together. tests/e2e/design-page.spec.ts runs the page.
import { describe, expect, it } from 'vitest';
import { designCss, inScheme } from '../src/cms/design/css.js';
import { cssAround } from '../src/cms/design/data.js';
import {
  designFile,
  mixedLook,
  nameProblem,
  readDesignFile,
  withLook,
  withOriginal,
  withoutLook,
  type Defaults,
} from '../src/cms/design/edit.js';
import { examplesFor, shows, type Need } from '../src/cms/design/examples.js';
import {
  FONT_FILES,
  FONT_LIST,
  fontFaces,
  fontFiles,
  headlineFiles,
  isListed,
  listedFont,
} from '../src/cms/design/fonts.js';
import { HEADERS } from '../src/csp/config.js';
import { STARTING_POINTS } from '../src/looks/looks.js';
import { designUnder } from '../src/looks/design.js';
import { readEdition, readLook } from '../src/looks/read.js';
import { designSchema } from '../src/settings/schemas.js';
import { checkContrast } from '../src/theme/contrast.js';
import { tokensCss } from '../src/tokens/tokens.js';

const DESIGN = designSchema.parse({});
const DEFAULTS = DESIGN as unknown as Defaults;

describe('design.json', () => {
  it('gains a look and loses it again without a trace', () => {
    const own = { radius: 2, future: { kept: true } };
    const on = withLook(own, { name: 'Literary', mode: 'adaptive' });
    expect(on).toEqual({ ...own, edition: { look: 'Literary' } });
    expect(withLook(on, { name: 'default', mode: 'adaptive' })).toEqual(own);
  });

  it('keeps saved looks through every choice, and keys it doesn’t know', () => {
    const edition = { look: 'A', mode: 'fixed', looks: { A: { posts: 'rows' } }, motion: { x: 1 } };
    const next = withLook({ edition }, { name: 'default', mode: 'adaptive' });
    expect(next).toEqual({
      edition: { motion: { x: 1 }, look: 'default', looks: { A: { posts: 'rows' } } },
    });
    expect(withoutLook(next, 'A')).toEqual({ edition: { motion: { x: 1 }, look: 'default' } });
  });

  it('holds a saved look whole, as the build reads it', () => {
    const look = { ...STARTING_POINTS.Editorial, posts: 'rows' as const };
    const file = designFile(withLook({}, { name: 'Mine', mode: 'fixed', save: look }));
    const { chosen, errors, warnings } = readEdition(readDesignFile(file).edition);
    expect({ chosen, errors, warnings }).toEqual({
      chosen: { name: 'Mine', look, mode: 'fixed' },
      errors: [],
      warnings: [],
    });
  });

  it('writes one changed key, and takes it out when it is the default again', () => {
    const changed = withOriginal({ scale: 'large' }, 'colors.dark.text', '#ffffff', DEFAULTS);
    expect(changed).toEqual({ scale: 'large', colors: { dark: { text: '#ffffff' } } });
    expect(withOriginal(changed, 'colors.dark.text', DESIGN.colors.dark.text, DEFAULTS)).toEqual({
      scale: 'large',
    });
  });

  it('is missing, or refuses to be written over when it can’t be read', () => {
    expect(readDesignFile(undefined)).toEqual({});
    expect(() => readDesignFile('{ "scale": ')).toThrow(/isn’t readable/);
    expect(() => readDesignFile('[]')).toThrow(/isn’t readable/);
  });
});

it('a look’s name is the writer’s own', () => {
  expect(nameProblem('Night garden', ['Mine'])).toBeNull();
  for (const name of ['', 'Literary', 'Default', 'a/b', '__proto__', 'mine'])
    expect(nameProblem(name, ['Mine']), name).not.toBeNull();
});

it('every mix is a valid look with readable colours and no web font', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seen = new Set<string>();
  for (let n = 0; n < 300; n++) {
    const look = mixedLook(random);
    expect(readLook(JSON.parse(JSON.stringify(look)), '')).toEqual({
      look,
      errors: [],
      warnings: [],
    });
    expect(checkContrast(look.colors)).toEqual([]);
    expect(look.type).toBe('system');
    seen.add(JSON.stringify(look));
  }
  expect(seen.size).toBeGreaterThan(290);
  expect(() => mixedLook(() => 1)).not.toThrow();
});

describe('the preview’s stylesheet', () => {
  const core = '@layer base{a{color:red}}';
  const look = '@layer shell-look{.x{y:z}}';
  const own = '@media (prefers-color-scheme: dark){:root{--shell-color-text:#fff}}.mine{b:c}';

  it('is cut where the tokens stand, without the look the site has now', () => {
    const { before, after } = cssAround(core + tokensCss(DESIGN) + look + own);
    expect(before).toBe(core);
    expect(after.trim()).toBe(own);
    expect(cssAround(core)).toEqual({ before: core, after: '' });
  });

  it('puts the look and its tokens between core’s rules and the site’s own', () => {
    const chosen = STARTING_POINTS.Fieldbook;
    const css = designCss(
      {
        css: { before: core, after: own, own: '.custom{d:e}' },
        parts: { base: '.part{}' },
        theme: 'ink',
      },
      {
        design: designUnder({ look: chosen }, DESIGN),
        look: chosen,
        theme: 'ink',
        scheme: 'dark',
        live: DESIGN.fonts,
      },
    );
    const order = ['@layer base', '.part{}', '--shell-frame', '.custom{d:e}'].map((s) =>
      css.indexOf(s),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(css).not.toContain('.mine'); // the theme's CSS goes with the theme
  });

  it('answers which colours the reader wants', () => {
    const css =
      '@media (prefers-color-scheme:dark) and (width > 1px){} @media (prefers-color-scheme: light){}';
    expect(inScheme(css, 'dark')).toBe(
      '@media (min-width: 0) and (width > 1px){} @media (max-width: 0){}',
    );
  });
});

describe('the fonts to try', () => {
  const families = Object.values(FONT_LIST).flatMap((fonts) => fonts.map(([family]) => family));

  it('are each once in the list, and valid in design.json', () => {
    expect(new Set(families).size).toBe(families.length);
    for (const family of families)
      for (const use of ['body', 'heading'] as const) {
        const choice = listedFont(family, use);
        const { look, errors } = readLook({ fonts: { [use]: choice } }, '');
        expect(errors).toEqual([]);
        expect(look.fonts[use]).toEqual(choice);
        expect(choice !== null && isListed(choice)).toBe(true);
      }
    expect(listedFont('Comic Sans', 'body')).toBeNull();
  });

  it('come from the one place the editor’s policy names, the first script first', () => {
    const files = fontFiles(
      { family: 'Source Serif 4', provider: 'google', weights: ['200 900'], styles: ['normal'] },
      'ru',
    );
    expect(files.map(({ url }) => url.replace(FONT_FILES, ''))).toEqual([
      'source-serif-4:vf@latest/latin-wght-normal.woff2',
      'source-serif-4:vf@latest/latin-ext-wght-normal.woff2',
      'source-serif-4:vf@latest/cyrillic-wght-normal.woff2',
    ]);
    const policy = /font-src 'self' (https:\S+);/.exec(HEADERS)?.[1] ?? 'none';
    expect(files.every(({ url }) => url.startsWith(policy))).toBe(true);
  });

  it('keep a headline font as it is drawn, beside the same family for text', () => {
    const anton = (weights: string[]) =>
      headlineFiles({ family: 'Anton', provider: 'fontsource', weights, styles: ['normal'] }, 'en');
    expect(fontFaces(anton(['400']))).toContain(
      `font-family: 'Anton for headlines'; src: url('${FONT_FILES}anton@latest/latin-400-normal.woff2') format('woff2'); font-weight: 400 900;`,
    );
    expect(anton(['400', '700']).map((f) => f.weight)).toEqual(['400', '700', '400', '700']);
  });

  it('can’t break out of the stylesheet by their name', () => {
    const odd = `a'; } b { c: url(x) `;
    const css = fontFaces(
      fontFiles(
        { family: odd, provider: 'fontsource', weights: ['400'], styles: ['normal'] },
        'en',
      ),
    );
    expect(css).toContain(`font-family: 'a\\'; } b`);
    expect(css).toContain(`${FONT_FILES}a-b-c-url-x-@latest/latin-400-normal.woff2`);
  });
});

describe('example posts', () => {
  const needs: Need[] = ['wide', 'square', 'tall', 'group', 'cover', 'plain'];

  it('show everything a setting needs, on a site without a post', () => {
    const examples = examplesFor([]);
    for (const need of needs) expect(examples.some((post) => shows(post, need))).toBe(true);
    expect(examplesFor(examples)).toEqual([]);
  });

  it('stand in only for what the writer’s own posts lack', () => {
    const [wide] = examplesFor([]);
    if (wide === undefined) throw new Error('no example');
    const names = (posts: Parameters<typeof examplesFor>[0]) =>
      examplesFor(posts).map(({ data }) => data.title);
    expect(names([wide])).not.toContain('Example: a wide cover');
    // A post with an opening of its own doesn't follow the setting for its cover's shape.
    const own = { ...wide, data: { ...wide.data, composition: 'book' } };
    expect(names([own])).toContain('Example: a wide cover');
  });
});
