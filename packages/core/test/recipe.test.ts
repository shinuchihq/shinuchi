// CP-0007, phase 3: the recipe block: reading, scaling, the card, email and feeds, and print pages.
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { printRecipes } from '../src/content/loader.js';
import { emailBody } from '../src/email/html.js';
import { feedHtml } from '../src/markdown/feed.js';
import { webPipeline } from '../src/markdown/pipeline.js';
import {
  isoDuration,
  minutesText,
  readQuantity,
  readRecipe,
  recipeIdFrom,
} from '../src/markdown/recipe.js';
import { scaledQuantity } from '../src/markdown/recipe-scale.js';

const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);
const SOURCE = [
  'name: Lemon cake',
  'id: lemon-cake',
  'servings: 4',
  'prepMinutes: 15',
  'cookMinutes: 45',
  'ingredients:',
  '  - items:',
  '      - quantity: 250',
  '        unit: g',
  '        item: flour',
  '      - quantity: 1/2',
  '        item: lemon',
  '      - item: salt to taste',
  '  - group: For the drizzle',
  '    items:',
  '      - quantity: 1 1/2',
  '        unit: tbsp',
  '        item: icing sugar',
  'steps:',
  '  - Heat the oven.',
  '  - Bake it.',
  'notes: |-',
  '  Keeps for three days.',
  '',
  '  Freezes well.',
  '',
].join('\n');
const RECIPE = '```block recipe\n' + SOURCE + '```';
const colors = { text: '#111', muted: '#555', accent: '#a00', border: '#ccc', background: '#fff' };
const postUrl = 'https://example.com/cake/';

describe('reading the settings', () => {
  it('reads the recipe, keeping each quantity as written beside its value', () => {
    const recipe = readRecipe(SOURCE);
    expect(recipe).toMatchObject({
      id: 'lemon-cake',
      name: 'Lemon cake',
      servings: 4,
      prepMinutes: 15,
      cookMinutes: 45,
      steps: ['Heat the oven.', 'Bake it.'],
      notes: ['Keeps for three days.', 'Freezes well.'],
    });
    expect(recipe?.groups).toEqual([
      {
        title: '',
        items: [
          { quantity: { text: '250', value: 250, fraction: false }, unit: 'g', item: 'flour' },
          { quantity: { text: '1/2', value: 0.5, fraction: true }, unit: '', item: 'lemon' },
          { quantity: null, unit: '', item: 'salt to taste' },
        ],
      },
      {
        title: 'For the drizzle',
        items: [
          {
            quantity: { text: '1 1/2', value: 1.5, fraction: true },
            unit: 'tbsp',
            item: 'icing sugar',
          },
        ],
      },
    ]);
  });

  it('makes the id from the name when none is given', () => {
    expect(readRecipe(SOURCE.replace('id: lemon-cake\n', ''))?.id).toBe('lemon-cake');
    expect(recipeIdFrom('Crème brûlée, for two!')).toBe('creme-brulee-for-two');
    expect(recipeIdFrom('お好み焼き')).toMatch(/^recipe-[0-9a-z]+$/);
    expect(recipeIdFrom('お好み焼き')).toBe(recipeIdFrom('お好み焼き'));
    expect(recipeIdFrom('x'.repeat(60))).toHaveLength(40);
  });

  it('reads whole, decimal, fractional and mixed quantities, and nothing else', () => {
    expect(readQuantity('2')).toEqual({ text: '2', value: 2, fraction: false });
    expect(readQuantity(' 1.25 ')).toEqual({ text: '1.25', value: 1.25, fraction: false });
    expect(readQuantity('3/4')).toEqual({ text: '3/4', value: 0.75, fraction: true });
    expect(readQuantity('2  1/2')).toEqual({ text: '2 1/2', value: 2.5, fraction: true });
    for (const bad of ['0', '0/2', '1/0', 'a few', '1-2', '½', '-1', '1e3', '', '1.2.3'])
      expect(readQuantity(bad), bad).toBeNull();
  });

  it('refuses a recipe it could not scale or print', () => {
    const swap = (from: string, to: string) => readRecipe(SOURCE.replace(from, to));
    for (const [from, to] of [
      ['servings: 4', 'servings: 0'],
      ['servings: 4', 'servings: -2'],
      ['servings: 4', 'servings: 2.5'],
      ['servings: 4', 'servings: four'],
      ['servings: 4\n', ''],
      ['servings: 4', 'servings: 1001'],
      ['id: lemon-cake', 'id: Lemon Cake'],
      ['id: lemon-cake', 'id: lemon--cake'],
      ['id: lemon-cake', 'id: ' + 'a'.repeat(41)],
      ['prepMinutes: 15', 'prepMinutes: soon'],
      ['quantity: 250', 'quantity: lots'],
      ['      - item: salt to taste', '      - unit: pinch\n        item: salt'],
      ['  - Bake it.', '  - ""'],
      ['name: Lemon cake', 'name: ""'],
    ])
      expect(swap(from ?? '', to ?? ''), `${String(from)} → ${String(to)}`).toBeNull();
    expect(readRecipe(SOURCE.replace('steps:\n  - Heat the oven.\n  - Bake it.\n', ''))).toBeNull();
    expect(readRecipe(SOURCE + 'image: ./cake.webp\n')).toBeNull();
    expect(readRecipe(SOURCE + 'image: ./cake.webp\nalt: A cake\n')?.image).toBe('./cake.webp');
  });

  it('writes times for readers and as ISO 8601 durations', () => {
    expect([0, 45, 60, 90, 125].map(minutesText)).toEqual([
      '0 min',
      '45 min',
      '1 h',
      '1 h 30 min',
      '2 h 5 min',
    ]);
    expect([0, 45, 60, 90].map(isoDuration)).toEqual(['PT0M', 'PT45M', 'PT1H', 'PT1H30M']);
  });
});

describe('scaling', () => {
  it('works from the written value, keeping fractions where the writer used them', () => {
    const scale = (value: number, fraction: boolean, to: number, from = 4) =>
      scaledQuantity((value * to) / from, fraction);
    expect(scale(250, false, 6)).toBe('375');
    expect(scale(0.5, true, 6)).toBe('3/4');
    expect(scale(1.5, true, 6)).toBe('2 1/4');
    expect(scale(0.5, true, 8)).toBe('1');
    expect(scale(1 / 3, true, 12)).toBe('1');
    expect(scale(1 / 3, true, 8)).toBe('2/3');
    expect(scale(0.75, true, 3)).toBe('0.563');
    expect(scale(1000, false, 1, 3)).toBe('333');
    expect(scale(2, false, 1, 3)).toBe('0.667');
    expect(scale(250, false, 400)).toBe('25000');
  });
});

describe('on the web', () => {
  it('draws the card with its facts, groups, steps and notes, and a jump link at the top', async () => {
    const { html, warnings } = await render('Intro.\n\n' + RECIPE);
    expect(warnings).toEqual([]);
    expect(html.indexOf('shell-recipe-jump')).toBeLessThan(html.indexOf('Intro.'));
    expect(html).toContain(
      '<p class="shell-recipe-jump"><a href="#recipe-lemon-cake">Jump to recipe</a></p>',
    );
    expect(html).toContain(
      '<section class="shell-block shell-block-recipe" id="recipe-lemon-cake">',
    );
    expect(html).toContain(
      '<p class="shell-recipe-facts"><span class="shell-recipe-serves" data-servings="4">Serves 4</span> · <span>Prep 15 min</span> · <span>Cook 45 min</span> · <span>Total 1 h</span></p>',
    );
    expect(html).toContain('<li><span class="shell-recipe-q" data-q="250">250</span> g flour</li>');
    expect(html).toContain(
      '<li><span class="shell-recipe-q" data-q="0.5" data-fraction="">1/2</span> lemon</li>',
    );
    expect(html).toContain('<li>salt to taste</li>');
    expect(html).toMatch(/<h4[^>]*>For the drizzle<\/h4>/);
    expect(html).toMatch(/<ol class="shell-recipe-steps">\s*<li>Heat the oven.<\/li>/);
    expect(html).toContain('<p>Freezes well.</p>');
    expect(html).toContain(
      '<p class="shell-recipe-print"><a href="/_shell/print/lemon-cake/">Print the recipe</a></p>',
    );
  });

  it('lists each recipe by name when a post has two, and refuses a repeated id', async () => {
    const second = RECIPE.replace('Lemon cake', 'Scones').replace('lemon-cake', 'scones');
    const { html } = await render(RECIPE + '\n\n' + second);
    expect(html).toContain(
      '<p class="shell-recipe-jump">Jump to a recipe: <a href="#recipe-lemon-cake">Lemon cake</a> · <a href="#recipe-scones">Scones</a></p>',
    );
    const twice = await render(RECIPE + '\n\n' + RECIPE.replace('Lemon cake', 'Again'));
    expect(twice.html.match(/<section /g)).toHaveLength(1);
    expect(twice.html).toContain('<p>This recipe is unavailable.</p>');
    expect(twice.warnings).toEqual([expect.stringContaining('have the id lemon-cake')]);
  });

  it('lists only the recipe name in a contents list', async () => {
    const { html } = await render('```block contents\n```\n\n## Before\n\n' + RECIPE);
    const nav = /<nav[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
    expect([...nav.matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1])).toEqual(['Before', 'Lemon cake']);
  });

  it('keeps the whole recipe with Post blocks off, without the links or the facts the build uses', async () => {
    const { html } = await render(RECIPE, false);
    expect(html).toContain('Serves 4');
    expect(html).toContain('1/2</span> lemon');
    expect(html).not.toMatch(/shell-recipe-jump|shell-recipe-print/);
    const facts = async (markdown: string, enabled: boolean) => {
      const processor = await createMarkdownProcessor(
        webPipeline({ math: false, frameOrigins: [], blocks: { enabled } }),
      );
      return (await processor.render(markdown)).metadata.frontmatter.shellRecipes as unknown;
    };
    expect(await facts(RECIPE, false)).toBeUndefined();
    expect(await facts(RECIPE, true)).toEqual([
      {
        id: 'lemon-cake',
        name: 'Lemon cake',
        image: '',
        alt: '',
        servings: 4,
        prepMinutes: 15,
        cookMinutes: 45,
        ingredients: ['250 g flour', '1/2 lemon', 'salt to taste', '1 1/2 tbsp icing sugar'],
        steps: ['Heat the oven.', 'Bake it.'],
      },
    ]);
  });

  it('shows a notice and keeps the next paragraph when the settings do not read', async () => {
    const { html, warnings } = await render('```block recipe\nname: Soup\n```\n\nNext.');
    expect(html).toContain('<p>This recipe is unavailable.</p>');
    expect(html).toContain('<p>Next.</p>');
    expect(warnings).toEqual([expect.stringContaining('could not be drawn')]);
  });
});

describe('in email and feeds', () => {
  const email = (recipes: string[]) =>
    emailBody(RECIPE, {
      math: false,
      postUrl,
      live: true,
      recipes,
      colors,
      images: {},
      embeds: {},
    });

  it('writes the whole recipe out, and links to its print page only when there is one', async () => {
    const { html, text } = await email(['lemon-cake']);
    expect(html).toContain('<strong>Lemon cake</strong>');
    expect(html).toContain('Serves 4 · Prep 15 min · Cook 45 min · Total 1 h');
    expect(html).toContain('<em>For the drizzle</em>');
    expect(text).toContain('250 g flour');
    expect(text).toContain(
      'Print or scale this recipe on the web (https://example.com/_shell/print/lemon-cake/)',
    );
    const draft = await email([]);
    expect(draft.html).not.toContain('/_shell/print/');
    expect(draft.text).not.toContain('Print or scale');
    const feed = await feedHtml(RECIPE, {
      math: false,
      postUrl,
      images: {},
      recipes: ['lemon-cake'],
    });
    expect(feed).toContain(
      '<a href="https://example.com/_shell/print/lemon-cake/">Print or scale this recipe on the web</a>',
    );
    expect(feed).not.toContain('shell-recipe');
  });
});

describe('print pages', () => {
  const entry = (id: string, date: string, ids: string[], file = id) => ({
    id,
    filePath: `src/content/posts/${file}/index.md`,
    data: {
      shell: {
        date: new Date(date),
        recipes: ids.map((r) => ({ id: r, printable: false })),
      },
    },
  });
  const facts = (live: boolean[]) => live.map((l) => ({ live: l }));

  it('go to the oldest live entry using an id; the others are warned and get none', () => {
    const older = entry('a', '2026-01-01', ['cake', 'soup']);
    const newer = entry('b', '2026-02-01', ['cake']);
    const draft = entry('c', '2025-01-01', ['soup']);
    const warnings: string[] = [];
    printRecipes([newer, older, draft] as never, [], facts([true, true, false]) as never, [], {
      warn: (m: string) => warnings.push(m),
    } as never);
    expect(older.data.shell.recipes.map((r) => r.printable)).toEqual([true, true]);
    expect(newer.data.shell.recipes.map((r) => r.printable)).toEqual([false]);
    expect(draft.data.shell.recipes.map((r) => r.printable)).toEqual([false]);
    expect(warnings).toEqual([
      'src/content/posts/b/index.md: the recipe id cake is already used by src/content/posts/a/index.md, so this recipe gets no print page. Give it its own id',
    ]);
  });
});
