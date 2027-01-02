// The design engine (CP-0023): what design.json may say, which opening a cover gets, where notes and
// pictures go, and how heavy a look's stylesheet can be.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { transform } from 'lightningcss';
import { describe, expect, it } from 'vitest';
import type { BodySegment } from '../src/content/body.js';
import { imgTag } from '../src/images/img-tag.js';
import { widthsFor } from '../src/images/widths.js';
import { homeSections } from '../src/layout/presets.js';
import { resolveHome } from '../src/layout/resolve.js';
import type { FontChoice } from '../src/types.js';
import { LOOK_STYLES, lookCss, lookTokens, stylesOf } from '../src/looks/css.js';
import {
  groupFigures,
  isRtl,
  moveNotes,
  pairTranslations,
  photoRows,
  topLevel,
} from '../src/looks/flow.js';
import { lookFonts, systemStacks } from '../src/looks/fonts.js';
import { homeRows, inPairs } from '../src/looks/home.js';
import {
  isLookName,
  MISSING,
  PARTS,
  STARTING_NAMES,
  STARTING_POINTS,
  type Look,
} from '../src/looks/looks.js';
import {
  openerBox,
  openingFor,
  shaped,
  shapeOf,
  spreadShare,
  thumbnailSizes,
  titleFit,
} from '../src/looks/opening.js';
import { estimateFiles, pictureWidths, ROOM_FOR_WIDTHS } from '../src/looks/pictures.js';
import { readEdition } from '../src/looks/read.js';
import { designSchema } from '../src/settings/schemas.js';
import { checkContrast } from '../src/theme/contrast.js';
import { tokensCss } from '../src/tokens/tokens.js';

const STYLES = join(import.meta.dirname, '../src/looks/styles');
const read = (name: string) => readFileSync(join(STYLES, `${name}.css`), 'utf8');
const { Literary, Editorial, Photographic, Fieldbook } = STARTING_POINTS;

describe('design.json → edition', () => {
  it('is off without the setting, or with the original design named', () => {
    for (const edition of [undefined, null, {}, { look: 'default' }])
      expect(readEdition(edition)).toEqual({ chosen: null, errors: [], warnings: [] });
  });

  it('takes a starting point by name', () => {
    expect(readEdition({ look: 'Literary' }).chosen).toEqual({
      name: 'Literary',
      look: Literary,
      mode: 'adaptive',
    });
  });

  it('completes a saved look from fixed values, never from a starting point', () => {
    const { chosen, errors, warnings } = readEdition({
      look: 'Mine',
      mode: 'fixed',
      looks: {
        Mine: { header: 'rail', size: { gap: 1 }, colors: { light: { accent: '#123456' } } },
      },
    });
    expect([errors, warnings]).toEqual([[], []]);
    expect(chosen).toEqual({
      name: 'Mine',
      mode: 'fixed',
      look: {
        ...MISSING,
        header: 'rail',
        size: { ...MISSING.size, gap: 1 },
        colors: { ...MISSING.colors, light: { ...MISSING.colors.light, accent: '#123456' } },
      },
    });
  });

  it('warns about a word it does not know and goes on', () => {
    const { chosen, errors, warnings } = readEdition({
      look: 'Mine',
      mode: 'sideways',
      looks: { Mine: { posts: 'mosaic' } },
    });
    expect(errors).toEqual([]);
    expect(chosen?.look.posts).toBe('rows');
    expect(chosen?.mode).toBe('adaptive');
    expect(warnings).toHaveLength(2);
    const missing = readEdition({ look: 'Gone' });
    expect(missing.chosen).toBeNull();
    expect(missing.warnings[0]).toContain('"Gone"');
  });

  it('stops on a number, colour or font outside its limits, in any saved look', () => {
    const { errors } = readEdition({
      look: 'Literary',
      looks: {
        Mine: {
          measure: 20,
          count: { row: 2.5 },
          colors: { dark: { text: 'white' } },
          fonts: { body: { family: 'Lora' } },
        },
      },
    });
    for (const gone of [{ size: { text: 30 } }, { count: { beside: 8 } }])
      expect(readEdition({ looks: { Mine: gone } }).errors).toHaveLength(1);
    for (const field of ['.measure', '.count.row', '.colors.dark.text', '.fonts.body'])
      expect(errors.filter((e) => e.includes(`edition.looks.Mine${field}:`))).toHaveLength(1);
  });

  it('allows any plain name but its own', () => {
    for (const name of ['Mine', 'Журнал 2', 'late-night_2']) expect(isLookName(name)).toBe(true);
    for (const name of ['', ' a', 'Literary', 'Default', 'constructor', 'a/b', 'a'.repeat(65)])
      expect(isLookName(name)).toBe(false);
  });
});

describe('the starting points', () => {
  it('pass the contrast check, as does a look with no colours of its own', () => {
    for (const look of [...STARTING_NAMES.map((name) => STARTING_POINTS[name]), MISSING])
      expect(checkContrast(look.colors)).toEqual([]);
  });

  it('load no web fonts', () => {
    for (const name of STARTING_NAMES)
      expect(lookFonts(STARTING_POINTS[name])).toEqual({ body: null, heading: null });
    expect(systemStacks('centered').heading).toContain('Charter');
  });
});

describe('the opening', () => {
  const at = (width: number, height: number) => shapeOf({ width, height });

  it('is wide from 6:5 and tall from 5:6, exactly', () => {
    expect([at(1200, 1000), at(1199, 1000)]).toEqual(['wide', 'square']);
    expect([at(1000, 1200), at(1001, 1200)]).toEqual(['tall', 'square']);
    expect([shapeOf(undefined), at(0, 0)]).toEqual(['none', 'wide']);
  });

  it('follows the cover, then the post, and in fixed mode the look alone', () => {
    const tall = { width: 800, height: 1200 };
    const adaptive = { look: Literary, mode: 'adaptive' as const };
    expect(openingFor(adaptive, tall).opening).toBe('portrait');
    expect(openingFor(adaptive, tall, 'book').opening).toBe('book');
    expect(openingFor(adaptive, tall, 'poster').opening).toBe('portrait');
    expect(openingFor(adaptive, undefined, 'split').opening).toBe('title');
    expect(openingFor({ ...adaptive, mode: 'fixed' }, tall, 'split').opening).toBe('book');
  });

  it('never narrows the lead picture beside a list', () => {
    for (const name of STARTING_NAMES) {
      const look = STARTING_POINTS[name];
      const placed = openingFor({ look, mode: 'adaptive' }, { width: 800, height: 1200 });
      expect(openerBox(look, placed, 'A title', 'beside').className).toBe(
        'shell-opener shell-opener-panorama shell-opener-tall',
      );
    }
  });

  it('changes a headline a little for each character, and measures its longest word', () => {
    expect(titleFit('x'.repeat(80)).grow).toBe(1);
    const [short, longer] = [titleFit('Tides and time'), titleFit('Tides and times')];
    expect(short.grow / longer.grow).toBeCloseTo(1.028, 2);
    expect(titleFit('An uncharacteristically short word').word).toBeGreaterThan(9);
    expect(titleFit('潮の満ち引きについて').word).toBe(1);
  });
});

describe('notes', () => {
  const ref = (n: number, id = String(n)) =>
    `<sup><a href="#user-content-fn-${id}" id="user-content-fnref-${id}" data-footnote-ref aria-describedby="footnote-label">${String(n)}</a></sup>`;
  const note = (id: string, text = 'A note.') =>
    `<li id="user-content-fn-${id}"><p>${text} <a href="#user-content-fnref-${id}" data-footnote-backref class="data-footnote-backref">↩</a></p></li>`;
  const section = (...notes: string[]) =>
    `<section data-footnotes class="footnotes"><h2 class="sr-only" id="footnote-label">Footnotes</h2><ol>${notes.join('')}</ol></section>`;
  const long = 'A paragraph long enough for a short note to stand beside it. '.repeat(4);

  it('move to their paragraph once, with their number and links', () => {
    const { html, margin } = moveNotes(
      `<p>${long}${ref(1)}${ref(2)}</p>\n<p>Again${ref(1)}</p>\n${section(note('1'), note('2'))}`,
      62,
    );
    expect(margin).toBe(true);
    expect(html).not.toContain('<section');
    expect(html.match(/id="user-content-fn-1"/g)).toHaveLength(1);
    expect(html.indexOf('value="2"')).toBeLessThan(html.indexOf('Again'));
    expect(html).toContain('<span class="sr-only" id="footnote-label">Footnotes</span>');
  });

  it('go under the paragraph when they are too long for the margin', () => {
    const { html, margin } = moveNotes(
      `<p>Short${ref(1)}</p>${section(note('1', 'word '.repeat(60)))}`,
      62,
    );
    expect(margin).toBe(false);
    expect(html).toContain('shell-noted-below');
  });

  it('stay at the end when any reference does not match', () => {
    for (const html of [
      `<p>${long}${ref(1)}</p>${section(note('1'), note('2'))}`,
      `<p>${long}${ref(1)}${ref(2)}</p>${section(note('1'))}`,
      `<p>${long}${ref(1)}</div>${section(note('1'))}`,
      '<p>No notes</p>',
    ])
      expect(moveNotes(html, 62)).toEqual({ html, margin: false });
  });

  it('are never put around a block another component draws', () => {
    const callout = `<shell-callout data-kind="note"><p>${long}${ref(1)}</p></shell-callout>`;
    const { html } = moveNotes(`${callout}${section(note('1'))}`, 62);
    expect(html.startsWith(callout)).toBe(true);
  });

  it('are read from any HTML the build writes', () => {
    expect(topLevel('<p title="a > b">x</p><br><div><p>y</p></div>')).toHaveLength(3);
    expect(topLevel('<p>x')).toBeNull();
  });
});

describe('a quotation with its translation', () => {
  const pair = '<blockquote>\n<p>El mar</p>\n<p>The sea</p>\n</blockquote>';

  it('names both parts, and the language of the original', () => {
    const html = pairTranslations(`<p>Before</p>\n${pair}`, { show: 'beside', from: 'es' });
    expect(html).toContain('<blockquote class="shell-pair shell-pair-beside">');
    expect(html).toContain('<p lang="es" dir="ltr">El mar</p>');
    expect(html).toContain('<p dir="ltr">The sea</p>');
    expect(topLevel(html)).toHaveLength(2);
    expect(pairTranslations(pair, { show: 'stacked', from: null })).toContain('shell-pair-stacked');
  });

  it('leaves every other quotation alone, and all of them without the field', () => {
    expect(pairTranslations(pair, null)).toBe(pair);
    for (const other of [
      '<blockquote>\n<p>One</p>\n</blockquote>',
      '<blockquote>\n<p>One</p>\n<p>Two</p>\n<p>Three</p>\n</blockquote>',
      '<blockquote>\n<p>One</p>\n<ul><li>Two</li></ul>\n</blockquote>',
    ])
      expect(pairTranslations(other, { show: 'beside', from: null })).toBe(other);
  });
});

describe('text that reads from the right', () => {
  it('is known by most of its letters, not its first', () => {
    expect(isRtl('رسالة من الشاطئ')).toBe(true);
    expect(isRtl('<p class="english-words-in-a-tag">שלום</p>')).toBe(true);
    expect(isRtl('سلام is a word for peace')).toBe(false);
    expect(isRtl('2026')).toBe(false);
  });
});

describe('groups of pictures', () => {
  const figure = (raw: string): BodySegment => ({
    type: 'figure',
    image: {
      raw,
      kind: 'figure',
      src: raw,
      alt: '',
      title: null,
      caption: null,
      className: '',
      line: null,
    },
  });
  const html: BodySegment = { type: 'html', html: '<p>x</p>' };

  it('need two pictures with nothing between them', () => {
    const types = groupFigures([
      figure('a'),
      html,
      figure('b'),
      figure('c'),
      html,
      figure('d'),
    ]).map(({ type }) => type);
    expect(types).toEqual(['figure', 'html', 'plates', 'html', 'figure']);
  });

  it('keep the order, and give a panorama or an unmeasured picture its own row', () => {
    const picture = (item: string, width: number) => ({ item, width, height: 100 });
    const rows = photoRows(
      [picture('a', 100), picture('b', 150), picture('c', 300), picture('d', 0), picture('e', 80)],
      3,
    );
    expect(
      rows.map((r) => ('alone' in r ? r.alone : r.figures.map((f) => f.item).join(''))),
    ).toEqual(['ab', 'c', 'd', 'e']);
  });
});

describe('the home page', () => {
  const posts = Array.from({ length: 20 }, (_, n) => ({ id: `p${String(n)}`, tags: [] }));
  const settings = {
    layout: { home: [] },
    design: { homeLayout: 'list' },
  } as unknown as Parameters<typeof homeSections>[0];

  it('shows the intro, the newest post, 12 more and the subscribe box without layout.json', () => {
    const { sections } = resolveHome(
      homeSections({ ...settings, look: { name: 'Literary' } }),
      posts,
    );
    expect(sections.map(({ type }) => type)).toEqual(['intro', 'featured', 'posts', 'subscribe']);
    expect(sections[2]).toMatchObject({ posts: { length: 12 } });
    expect(homeSections(settings)).toHaveLength(3);
  });

  it('puts a list beside the lead only when it comes straight after', () => {
    const { sections } = resolveHome(homeSections({ ...settings, look: {} }), posts);
    const types = (look: Look) => homeRows(sections, look).map(({ type }) => type);
    expect(types(Fieldbook)).toEqual(['one', 'beside', 'one']);
    expect(types(Editorial)).toEqual(['one', 'one', 'one', 'one']);
  });

  it('pairs stories in order, and gives a picture more room', () => {
    expect(inPairs([1, 2, 3])).toEqual([[1, 2], [3]]);
    const story = (picture: boolean) => ({ title: 'A title', picture });
    expect(spreadShare([story(true), story(false)])).toBeGreaterThan(50);
    expect(spreadShare([story(true)])).toBeUndefined();
  });
});

describe('picture sizes', () => {
  it('add 720 to a cover and 192 to a thumbnail, never wider than the original', () => {
    expect(pictureWidths('page', true)).toContain(720);
    expect(pictureWidths('rows', true)).toContain(192);
    expect(pictureWidths('cards', true)).toEqual([480, 960, 1440]);
    expect(pictureWidths('page', false)).toEqual([480, 960, 1440]);
    expect(widthsFor(700, pictureWidths('page', true))).toEqual([480]);
    expect(widthsFor(300, pictureWidths('rows', true))).toEqual([192, 300]);
    expect([widthsFor(300), widthsFor(2000)]).toEqual([[300], [480, 960, 1440]]);
    expect(thumbnailSizes({ width: 600, height: 900 })).toBe('8rem');
  });

  it('are left out of a site close to the file limit', () => {
    const size = (n: number) =>
      estimateFiles({ pages: n, pictures: n, covers: n, tags: 100, others: 50 });
    expect(size(1000)).toBeLessThan(ROOM_FOR_WIDTHS);
    expect(size(2000)).toBeGreaterThan(ROOM_FOR_WIDTHS);
  });
});

describe('sizes that grow with the screen', () => {
  it('reach each end on the screen named, and grow evenly between', () => {
    // 24 rem is a phone and 100 rem a large screen: 2.2 + 3.3 × (80 − 24) / 76 on a laptop.
    const size = lookTokens(Literary)['--shell-display'] ?? '';
    const [least, base, growth, most] = [...size.matchAll(/[\d.]+/g)].map(Number);
    expect([least, most]).toEqual([2.2, 5.5]);
    const at = (rem: number) => (base ?? 0) + ((growth ?? 0) * rem) / 100;
    expect(at(24)).toBeCloseTo(2.2, 2);
    expect(at(80)).toBeCloseTo(4.63, 2);
    expect(at(100)).toBeCloseTo(5.5, 2);
  });

  it('are the medium text sizes at 20 px, and follow the writer’s own number', () => {
    const steps = (css: string) => css.match(/--shell-step-+\d: .*/g);
    const design = designSchema.parse({});
    const look = (text: number) => ({ ...Literary, size: { ...Literary.size, text } });
    const numbers = (css: string) =>
      (steps(css) ?? [])
        .join()
        .match(/[\d.]+/g)
        ?.map(Number) ?? [];
    const [own, medium] = [numbers(tokensCss(design, look(20))), numbers(tokensCss(design))];
    expect(own).toHaveLength(medium.length);
    own.forEach((n, i) => {
      expect(Math.abs(n - (medium[i] ?? 0))).toBeLessThan(0.0015);
    });
    expect(tokensCss(design, look(24))).toContain('--shell-step-0: clamp(1.188rem');
  });
});

describe('a picture’s shape', () => {
  it('is its width over its height, when it is known', () => {
    const picture = { src: '/a.webp', srcset: '', width: 1200, height: 800, alt: 'A' };
    expect(imgTag(shaped(picture), '1px')).toContain(' style="--_shape:1.5"');
    const unknown = { ...picture, width: 0, height: 0 };
    expect(shaped(unknown)).toBe(unknown);
    expect(shaped(unknown, { width: 1, height: 2 })).toHaveProperty('style', '--_shape:0.5');
  });
});

describe('the stylesheet', () => {
  const minify = (css: string) =>
    transform({ filename: 'look.css', code: Buffer.from(css), minify: true }).code;

  it('has a file for every choice, and no other', () => {
    const files = readdirSync(STYLES, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.css'))
      .map((f) => f.replace(/\\/g, '/').replace(/\.css$/, ''));
    expect(files.sort()).toEqual([...LOOK_STYLES].sort());
  });

  it('is one layer, so custom.css wins, and marks nothing important', () => {
    const css = lookCss(Photographic, read);
    expect(css.startsWith('@layer shell-look {')).toBe(true);
    expect(css).not.toContain('!important');
    expect(css).toContain('--_phone: 40svh');
    // Letters as tight as the pair's own font needs run together in any other.
    expect(css).toContain('--_tight: 0.4');
    expect(lookCss({ ...Photographic, type: 'grotesk' }, read)).toContain('--_tight: 1;');
    const Anton = { family: 'Anton', provider: 'fontsource', weights: ['400'], styles: ['normal'] };
    const own = { ...Editorial, fonts: { body: null, heading: Anton as FontChoice } };
    expect(lookCss(own, read)).toContain('--_own: 0.4;');
    expect(lookCss(Editorial, read)).toContain('--_own: 1;');
    expect(lookTokens(Editorial)).toMatchObject({ '--shell-frame': '84rem' });
    expect(css).not.toContain('--_mark: none');
    expect(lookCss({ ...Photographic, mark: 'hidden' }, read)).toContain('--_mark: none;');
    expect(() => minify(css)).not.toThrow();
  });

  it('stays within 6 KB in the heaviest mix, so a page stays within 15 KB (§10.4)', () => {
    // A part's own weight decides the heaviest mix, so this needs no build for each of thousands.
    const weight = (name: string) => gzipSync(minify(read(name))).length;
    const heaviest = { ...MISSING } as Record<string, unknown>;
    for (const part of ['header', 'headline', 'posts', 'archive', 'text', 'gallery'] as const)
      heaviest[part] = [...PARTS[part]].sort(
        (a, b) => weight(`${part}/${b}`) - weight(`${part}/${a}`),
      )[0];
    const look = heaviest as unknown as Look;
    expect(stylesOf(look)).toHaveLength(10);
    expect(gzipSync(minify(lookCss(look, read))).length).toBeLessThan(6 * 1024);
  });
});
