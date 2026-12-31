// CP-0007, phase 3: the recipe block. One fence is read once into checked values, then drawn as
// Markdown nodes: a card on the web, the whole recipe in email and feeds. The same values feed the
// Recipe JSON-LD (internal.ts) and the print page (routes/print.astro). With Post blocks on,
// /_shell/blocks/recipe.js (cms/browser/start-recipe.ts) lets readers scale the quantities, always
// from the values written here. Browser-safe: the preview worker uses it too.
import type { Heading } from 'mdast';
import {
  blockSettings,
  el,
  figure,
  isRecord,
  line,
  link,
  list,
  paragraph,
  path,
  strong,
  text,
  webFigure,
  type Channel,
  type Node,
} from './block-kinds.js';
import { unlisted } from './contents.js';

export interface Quantity {
  /** As written, such as 250, 1.5, 1/2 or 1 1/2. */
  text: string;
  value: number;
  /** Written as a fraction, so a scaled value is shown as one where it can be. */
  fraction: boolean;
}

export interface Ingredient {
  quantity: Quantity | null;
  unit: string;
  item: string;
}

export interface RecipeBlock {
  kind: 'recipe';
  id: string;
  name: string;
  image: string;
  alt: string;
  servings: number;
  prepMinutes: number | null;
  cookMinutes: number | null;
  groups: { title: string; items: Ingredient[] }[];
  steps: string[];
  notes: string[];
}

/** What the loader keeps of a recipe, for its print page and JSON-LD. */
export interface RecipeFact {
  id: string;
  name: string;
  image: string;
  alt: string;
  servings: number;
  prepMinutes: number | null;
  cookMinutes: number | null;
  ingredients: string[];
  steps: string[];
}

export const RECIPE_LIMITS = {
  groups: 20,
  ingredients: 200,
  steps: 50,
  servings: 1000,
  minutes: 10_000,
} as const;

/** A print page's address segment: lowercase letters, digits and single hyphens. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The id a recipe gets from its name when the writer gives none: lowercase ASCII letters and digits
 * joined by hyphens, such as lemon-drizzle-cake, up to 40 characters; a name with no such letters,
 * such as one in another script, gets recipe- and a short hash of it.
 */
export function recipeIdFrom(name: string): string {
  const slug = name
    .normalize('NFKD')
    // Accents come apart from their letters under NFKD; dropping the marks keeps the letters.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  if (slug !== '') return slug;
  // FNV-1a, 32 bits (http://www.isthe.com/chongo/tech/comp/fnv/).
  let hash = 0x811c9dc5;
  for (const char of name) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return `recipe-${hash.toString(36)}`;
}

const whole = (value: unknown, min: number, max: number): number | null => {
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value.trim())) return null;
  const n = Number(value.trim());
  return n >= min && n <= max ? n : null;
};

/** A quantity: a whole number, a decimal, a fraction such as 1/2 or a mixed number such as 1 1/2. */
export function readQuantity(value: unknown): Quantity | null {
  if (typeof value !== 'string') return null;
  const written = value.trim().replace(/\s+/g, ' ');
  let n: number;
  let fraction = false;
  const mixed = /^(?:(\d{1,5}) )?(\d{1,3})\/(\d{1,3})$/.exec(written);
  if (mixed) {
    const [, w, top, bottom] = mixed;
    if (Number(bottom) === 0) return null;
    n = Number(w ?? 0) + Number(top) / Number(bottom);
    fraction = true;
  } else if (/^\d{1,6}(?:\.\d{1,3})?$/.test(written)) n = Number(written);
  else return null;
  return n > 0 && n <= 100_000 ? { text: written, value: n, fraction } : null;
}

const optional = (value: unknown) => value === undefined || value === null || value === '';

export function readRecipe(source: string): RecipeBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  const name = line(raw.name, 120, true);
  const id = optional(raw.id)
    ? recipeIdFrom(name ?? '')
    : typeof raw.id === 'string'
      ? raw.id.trim()
      : '';
  const image = optional(raw.image) ? '' : path(raw.image);
  const alt = line(raw.alt, 300, image !== '');
  const servings = whole(raw.servings, 1, RECIPE_LIMITS.servings);
  const prep = optional(raw.prepMinutes) ? null : whole(raw.prepMinutes, 0, RECIPE_LIMITS.minutes);
  const cook = optional(raw.cookMinutes) ? null : whole(raw.cookMinutes, 0, RECIPE_LIMITS.minutes);
  if (!ID.test(id) || id.length > 40 || name === null || image === null || alt === null)
    return null;
  if (servings === null) return null;
  if (
    (!optional(raw.prepMinutes) && prep === null) ||
    (!optional(raw.cookMinutes) && cook === null)
  )
    return null;

  const rows = list(raw.ingredients, 1, RECIPE_LIMITS.groups);
  if (rows === null) return null;
  const groups: RecipeBlock['groups'] = [];
  let count = 0;
  for (const row of rows) {
    if (!isRecord(row)) return null;
    const title = line(row.group, 80, false);
    const entries = list(row.items, 1, RECIPE_LIMITS.ingredients);
    if (title === null || entries === null) return null;
    const items: Ingredient[] = [];
    for (const entry of entries) {
      if (!isRecord(entry)) return null;
      const item = line(entry.item, 200, true);
      const unit = line(entry.unit, 20, false);
      const quantity = optional(entry.quantity) ? null : readQuantity(entry.quantity);
      if (item === null || unit === null) return null;
      if (!optional(entry.quantity) && quantity === null) return null;
      // A unit needs a number to belong to; "a pinch of salt" is all item.
      if (unit !== '' && quantity === null) return null;
      items.push({ quantity, unit, item });
    }
    count += items.length;
    groups.push({ title, items });
  }
  if (count > RECIPE_LIMITS.ingredients) return null;

  const stepRows = list(raw.steps, 1, RECIPE_LIMITS.steps);
  if (stepRows === null) return null;
  const steps = stepRows.map((step) => line(step, 1000, true));
  if (steps.some((step) => step === null)) return null;

  let notes: string[] = [];
  if (!optional(raw.notes)) {
    if (typeof raw.notes !== 'string' || raw.notes.length > 2000) return null;
    notes = raw.notes
      .split(/\n\s*\n/)
      .map((part) => line(part, 2000, false))
      .filter((part): part is string => part !== null && part !== '');
  }
  return {
    kind: 'recipe',
    id,
    name,
    image: image,
    alt,
    servings,
    prepMinutes: prep,
    cookMinutes: cook,
    groups,
    steps: steps as string[],
    notes,
  };
}

export const RECIPE_UNAVAILABLE = {
  notice: 'This recipe is unavailable.',
  warning:
    'This recipe could not be drawn. Give it a name, a whole number of servings, ingredients each with an item, and steps. A quantity is a number such as 250, 1.5 or 1/2, and a unit needs one. An id, if given, uses only lowercase letters, digits and single hyphens.',
};

export const duplicateRecipeWarning = (id: string): string =>
  `Two recipes in this post have the id ${id}, so the second is left out. Give each recipe its own id.`;

/** Minutes as readers see them: 45 min, 1 h, 1 h 30 min. */
export function minutesText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${String(h)} h` : '', m > 0 || h === 0 ? `${String(m)} min` : '']
    .filter(Boolean)
    .join(' ');
}

/** Minutes as an ISO 8601 duration, as schema.org's Recipe asks for: PT1H30M. */
export function isoDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `PT${h > 0 ? `${String(h)}H` : ''}${m > 0 || h === 0 ? `${String(m)}M` : ''}`;
}

export const ingredientText = (i: Ingredient): string =>
  [i.quantity?.text ?? '', i.unit, i.item].filter(Boolean).join(' ');

export function recipeFact(block: RecipeBlock): RecipeFact {
  return {
    id: block.id,
    name: block.name,
    image: block.image,
    alt: block.alt,
    servings: block.servings,
    prepMinutes: block.prepMinutes,
    cookMinutes: block.cookMinutes,
    ingredients: block.groups.flatMap((g) => g.items.map(ingredientText)),
    steps: block.steps,
  };
}

/** The address of a recipe's print page (CP-0007, §8.1). */
export const printPath = (id: string): string => `/_shell/print/${id}/`;
/** The anchor of a recipe's card on its post. */
export const cardId = (id: string): string => `recipe-${id}`;

/** The card's facts line: Serves 4 · Prep 15 min · Cook 45 min · Total 1 h. */
function facts(block: RecipeBlock): string[] {
  const out = [`Serves ${String(block.servings)}`];
  if (block.prepMinutes !== null) out.push(`Prep ${minutesText(block.prepMinutes)}`);
  if (block.cookMinutes !== null) out.push(`Cook ${minutesText(block.cookMinutes)}`);
  if (block.prepMinutes !== null && block.cookMinutes !== null)
    out.push(`Total ${minutesText(block.prepMinutes + block.cookMinutes)}`);
  return out;
}

const heading = (depth: 3 | 4, value: string): Node => {
  const node = { type: 'heading', depth, children: [text(value)] } as Heading;
  // The card's own sections stay out of a contents list; its name is listed.
  unlisted(node);
  return node;
};

const PRINT_LINK = 'Print the recipe';
export const PRINT_OR_SCALE = 'Print or scale this recipe on the web';

export interface RecipeContext {
  channel: Channel;
  enabled: boolean;
  line: number | null;
  /** In email and feeds, the print page's absolute address when it is public; otherwise null. */
  printUrl: string | null;
}

export function drawRecipe(block: RecipeBlock, context: RecipeContext): Node[] {
  const { channel, enabled, line: at } = context;
  const picture = { image: block.image, alt: block.alt, caption: '' };
  if (channel !== 'web') {
    return [
      paragraph(strong(block.name)),
      ...(block.image === '' ? [] : [figure(picture, at)]),
      paragraph(text(facts(block).join(' · '))),
      paragraph(strong('Ingredients')),
      ...block.groups.flatMap((group) => [
        ...(group.title === ''
          ? []
          : [paragraph({ type: 'emphasis', children: [text(group.title)] } as Node)]),
        {
          type: 'list',
          ordered: false,
          spread: false,
          children: group.items.map((i) => ({
            type: 'listItem',
            spread: false,
            children: [paragraph(text(ingredientText(i)))],
          })),
        } as unknown as Node,
      ]),
      paragraph(strong('Method')),
      {
        type: 'list',
        ordered: true,
        start: 1,
        spread: false,
        children: block.steps.map((step) => ({
          type: 'listItem',
          spread: false,
          children: [paragraph(text(step))],
        })),
      } as unknown as Node,
      ...(block.notes.length === 0
        ? []
        : [paragraph(strong('Notes')), ...block.notes.map((note) => paragraph(text(note)))]),
      ...(context.printUrl === null ? [] : [paragraph(link(context.printUrl, PRINT_OR_SCALE))]),
    ];
  }

  const [serves, ...times] = facts(block);
  const factsLine = el('p', { className: ['shell-recipe-facts'] }, [
    el('span', { className: ['shell-recipe-serves'], dataServings: String(block.servings) }, [
      text(serves ?? ''),
    ]),
    ...times.flatMap((part) => [text(' · '), el('span', {}, [text(part)])]),
  ]);
  const ingredient = (i: Ingredient): Node =>
    el('li', {}, [
      ...(i.quantity === null
        ? []
        : [
            el(
              'span',
              {
                className: ['shell-recipe-q'],
                dataQ: String(i.quantity.value),
                ...(i.quantity.fraction ? { dataFraction: true } : {}),
              },
              [text(i.quantity.text)],
            ),
            text(' '),
          ]),
      text([i.unit, i.item].filter(Boolean).join(' ')),
    ]);
  return [
    el('section', { className: ['shell-block', 'shell-block-recipe'], id: cardId(block.id) }, [
      { type: 'heading', depth: 2, children: [text(block.name)] } as unknown as Node,
      ...(block.image === '' ? [] : [webFigure(picture, at)]),
      factsLine,
      heading(3, 'Ingredients'),
      ...block.groups.flatMap((group) => [
        ...(group.title === '' ? [] : [heading(4, group.title)]),
        el('ul', { className: ['shell-recipe-ingredients'] }, group.items.map(ingredient)),
      ]),
      heading(3, 'Method'),
      el(
        'ol',
        { className: ['shell-recipe-steps'] },
        block.steps.map((step) => el('li', {}, [text(step)])),
      ),
      ...(block.notes.length === 0
        ? []
        : [heading(3, 'Notes'), ...block.notes.map((note) => paragraph(text(note)))]),
      // The loader keeps this link only where the print page is built (internal.ts).
      ...(enabled
        ? [el('p', { className: ['shell-recipe-print'] }, [link(printPath(block.id), PRINT_LINK)])]
        : []),
    ]),
  ];
}

/** Jump to recipe, near the top of a post: one link, or one per recipe by name. */
export function jumpLinks(recipes: { id: string; name: string }[]): Node {
  const [only] = recipes;
  if (recipes.length === 1 && only)
    return el('p', { className: ['shell-recipe-jump'] }, [
      link('#' + cardId(only.id), 'Jump to recipe'),
    ]);
  return el('p', { className: ['shell-recipe-jump'] }, [
    text('Jump to a recipe: '),
    ...recipes.flatMap((r, i) => [
      ...(i > 0 ? [text(' · ')] : []),
      link('#' + cardId(r.id), r.name),
    ]),
  ]);
}
