// https://sveltiacms.app/docs/api/editor-components — dialog mode, block pattern and summary;
// https://sveltiacms.app/docs/fields/list and https://sveltiacms.app/docs/fields/image.
// CP-0007, phase 2. The editor writes one canonical spelling, keeps settings it doesn't know, and
// leaves a fence it can't read as it was, so neighbouring prose can be edited safely.
import { stringify } from 'yaml';
import { blockSettings, LIMITS, readBlock, type PhaseTwoKind } from '../../markdown/block-kinds.js';
import { SEALED_FIELDS, type BlockField, type BlockInfo } from '../../markdown/block-file.js';
import { readCompare } from '../../markdown/compare.js';
import { CONTENTS_DEPTH, readContents } from '../../markdown/contents.js';
import { readEvent } from '../../markdown/event.js';
import { readPlace } from '../../markdown/place.js';
import { readSimulation, SIMULATION_HEIGHT } from '../../markdown/simulation.js';
import { readRecipe, RECIPE_LIMITS, recipeIdFrom } from '../../markdown/recipe.js';

type Kind = PhaseTwoKind | 'contents' | 'compare' | 'recipe' | 'event' | 'place' | 'simulation';
const READERS: Partial<Record<Kind, (source: string) => unknown>> = {
  contents: readContents,
  compare: readCompare,
  recipe: readRecipe,
  event: readEvent,
  place: readPlace,
  simulation: readSimulation,
};

/** A new event's calendar id: six random letters and digits, like the CP's 7hq3vx. */
function newEventId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36]).join('');
}
const moment = (name: string, label: string, hint?: string): Field => ({
  name,
  label,
  widget: 'datetime',
  format: 'YYYY-MM-DDTHH:mm',
  required: true,
  ...(hint === undefined ? {} : { hint }),
});
const readable = (kind: Kind, source: string): boolean => {
  const read = READERS[kind];
  return (read ? read(source) : readBlock(kind as PhaseTwoKind, source)) !== null;
};
const minutes = (name: string, label: string): Field => ({
  name,
  label,
  widget: 'number',
  value_type: 'int',
  min: 0,
  max: RECIPE_LIMITS.minutes,
  required: false,
});

type Field = Record<string, unknown>;

const string = (name: string, label: string, required: boolean, hint?: string): Field => ({
  name,
  label,
  widget: 'string',
  required,
  ...(hint === undefined ? {} : { hint }),
});
const picture = (captionRequired: boolean): Field[] => [
  { name: 'image', label: 'Image', widget: 'image', required: true },
  string('alt', 'Description', true, 'Describe the image for someone who cannot see it.'),
  captionRequired
    ? string('caption', 'Caption', true, 'What happens in this step.')
    : string('caption', 'Caption', false),
];
const rows = (name: string, label: string, max: number, fields: Field[], hint?: string): Field => ({
  name,
  label,
  widget: 'list',
  required: true,
  min: 1,
  max,
  collapsed: false,
  ...(hint === undefined ? {} : { hint }),
  fields,
});

/** Each kind's form, and the order its keys are written in, at each level. */
const FORMS: Record<
  Kind,
  {
    label: string;
    icon: string;
    summary: string;
    fields: Field[];
    keys: Order;
    /** Top-level keys the form edits as numbers; the fence's settings read them as text. */
    numbers?: string[];
    /** Fills values the writer left empty before they are written. */
    fill?: (values: Record<string, unknown>) => Record<string, unknown>;
  }
> = {
  details: {
    label: 'Details',
    icon: 'expand_more',
    summary: 'Details',
    fields: [
      rows(
        'items',
        'Sections',
        LIMITS.details,
        [
          string('title', 'Title', true),
          {
            name: 'body',
            label: 'Text',
            widget: 'text',
            required: true,
            hint: 'Markdown works here: **bold**, links and lists.',
          },
        ],
        'Readers open each title to see its text: a question and its answer, a spoiler or a proof.',
      ),
    ],
    keys: { items: ['title', 'body'] },
  },
  button: {
    label: 'Button',
    icon: 'smart_button',
    summary: '{{label}}',
    fields: [
      string('label', 'Label', true, 'Such as Book a table or Get tickets.'),
      string(
        'href',
        'Link',
        true,
        'A page on this site, such as /visit/, or a web, email (mailto:) or phone (tel:) address.',
      ),
    ],
    keys: { label: null, href: null },
  },
  menu: {
    label: 'Menu',
    icon: 'restaurant_menu',
    summary: 'Menu',
    fields: [
      rows('sections', 'Sections', LIMITS.menuSections, [
        string('title', 'Section title', false),
        rows('items', 'Items', LIMITS.menuItems, [
          string('name', 'Name', true),
          string('description', 'Description', false),
          string('price', 'Price', false, 'As readers should see it, such as £4 or From £3.'),
          {
            name: 'tags',
            label: 'Tags',
            widget: 'list',
            required: false,
            hint: `Readers can show only the items with the tags they tick. Use up to ${String(LIMITS.menuTags)} different tags in one menu.`,
            field: { name: 'tag', label: 'Tag', widget: 'string' },
          },
        ]),
      ]),
    ],
    keys: { sections: { title: null, items: ['name', 'description', 'price', 'tags'] } },
  },
  gallery: {
    label: 'Gallery',
    icon: 'photo_library',
    summary: 'Gallery',
    fields: [rows('images', 'Images', LIMITS.gallery, picture(false))],
    keys: { images: ['image', 'alt', 'caption'] },
  },
  stepper: {
    label: 'Steps',
    icon: 'linear_scale',
    summary: 'Steps',
    fields: [
      string(
        'title',
        'Title',
        false,
        'Names the steps for screen readers, such as Folding a crane.',
      ),
      rows('steps', 'Steps', LIMITS.steps, picture(true)),
    ],
    keys: { title: null, steps: ['image', 'alt', 'caption'] },
  },
  contents: {
    label: 'Contents',
    icon: 'toc',
    summary: 'Contents',
    fields: [
      {
        name: 'depth',
        label: 'Deepest heading level',
        widget: 'number',
        value_type: 'int',
        min: 2,
        max: 4,
        default: CONTENTS_DEPTH,
        required: true,
        hint: 'Lists the post’s headings down to this level: 2 for the main sections only, 3 or 4 to include the smaller headings inside them.',
      },
    ],
    keys: { depth: null },
    numbers: ['depth'],
  },
  compare: {
    label: 'Compare',
    icon: 'compare',
    summary: 'Compare',
    fields: [
      {
        ...rows(
          'images',
          'Images',
          2,
          [
            { name: 'image', label: 'Image', widget: 'image', required: true },
            string('alt', 'Description', true, 'Describe the image for someone who cannot see it.'),
            string('label', 'Label', true, 'Shown on the image, such as Before or After.'),
          ],
          'Two images readers compare by moving a divider across them. The second is cropped to the first one’s shape.',
        ),
        min: 2,
      },
    ],
    keys: { images: ['image', 'alt', 'label'] },
  },
  recipe: {
    label: 'Recipe',
    icon: 'restaurant',
    summary: '{{name}}',
    fields: [
      string('name', 'Name', true),
      // Sveltia's uuid field stays empty inside an insert dialog, so toBlock fills the id from the
      // name; once saved, it stays the same when the name changes.
      string(
        'id',
        'Short name',
        false,
        'Names the recipe’s print page, such as lemon-cake. Leave it empty to make one from the name.',
      ),
      { name: 'image', label: 'Photo', widget: 'image', required: false },
      string(
        'alt',
        'Description',
        false,
        'Describe the photo for someone who cannot see it. Needed with a photo.',
      ),
      {
        name: 'servings',
        label: 'Servings',
        widget: 'number',
        value_type: 'int',
        min: 1,
        max: RECIPE_LIMITS.servings,
        required: true,
        hint: 'How many the quantities below serve. Readers can change it to scale them.',
      },
      minutes('prepMinutes', 'Preparation time, in minutes'),
      minutes('cookMinutes', 'Cooking time, in minutes'),
      rows('ingredients', 'Ingredients', RECIPE_LIMITS.groups, [
        string('group', 'Group', false, 'Such as For the icing. Leave empty for a single list.'),
        rows('items', 'Items', RECIPE_LIMITS.ingredients, [
          string(
            'quantity',
            'Quantity',
            false,
            'A number such as 250, 1.5 or 1/2. Leave empty for things like salt to taste.',
          ),
          string('unit', 'Unit', false, 'Such as g, ml or tbsp. Needs a quantity.'),
          string('item', 'Ingredient', true),
        ]),
      ]),
      {
        name: 'steps',
        label: 'Method',
        widget: 'list',
        required: true,
        min: 1,
        max: RECIPE_LIMITS.steps,
        collapsed: false,
        hint: 'One step at a time, in order.',
        field: { name: 'step', label: 'Step', widget: 'text' },
      },
      { name: 'notes', label: 'Notes', widget: 'text', required: false },
    ],
    keys: {
      name: null,
      id: null,
      image: null,
      alt: null,
      servings: null,
      prepMinutes: null,
      cookMinutes: null,
      ingredients: { group: null, items: ['quantity', 'unit', 'item'] },
      steps: null,
      notes: null,
    },
    numbers: ['servings', 'prepMinutes', 'cookMinutes'],
    fill: (values) =>
      empty(values.id) && typeof values.name === 'string'
        ? { ...values, id: recipeIdFrom(values.name) }
        : values,
  },
  event: {
    label: 'Event',
    icon: 'event',
    summary: '{{title}}',
    fields: [
      string('title', 'Title', true),
      moment('start', 'Starts', 'In the event’s time zone.'),
      moment('end', 'Ends'),
      string(
        'timezone',
        'Time zone',
        false,
        'Such as Europe/London. Leave it empty to use the saved place’s, or the site’s.',
      ),
      string(
        'place',
        'Place',
        false,
        'A saved place’s short name, such as hall, or an address. Leave it empty if there is none.',
      ),
      string('price', 'Price', false, 'As readers should see it, such as £30 or Free.'),
      string('tickets', 'Tickets link', false, 'An address starting with https://.'),
      { name: 'description', label: 'Description', widget: 'text', required: false },
      // Sveltia's uuid field stays empty inside an insert dialog, so toBlock fills one.
      string(
        'id',
        'Calendar id',
        false,
        'Made for you when you save. Keep it the same, so calendars that added the event update.',
      ),
    ],
    keys: {
      id: null,
      title: null,
      start: null,
      end: null,
      timezone: null,
      place: null,
      price: null,
      tickets: null,
      description: null,
    },
    fill: (values) => (empty(values.id) ? { ...values, id: newEventId() } : values),
  },
  place: {
    label: 'Place',
    icon: 'storefront',
    summary: '{{place}}',
    fields: [
      string(
        'place',
        'Place',
        true,
        'A saved place’s short name, such as hall. Places are kept under Settings → Features → Post blocks.',
      ),
    ],
    keys: { place: null },
  },
  simulation: {
    label: 'Simulation',
    icon: 'science',
    summary: '{{description}}',
    fields: [
      {
        name: 'file',
        label: 'HTML file',
        widget: 'file',
        accept: '.html,.htm,text/html',
        choose_url: false,
        required: true,
        hint: 'One web page with its code, pictures and data all inside it, up to 10 MB. It can’t load anything from the internet.',
      },
      {
        name: 'still',
        label: 'Picture',
        widget: 'image',
        required: true,
        hint: 'What readers see until they start it, and what email and feed readers get.',
      },
      string(
        'description',
        'Description',
        true,
        'Describe the picture and what readers can try, for someone who cannot see it.',
      ),
      {
        name: 'height',
        label: 'Height, in pixels',
        widget: 'number',
        value_type: 'int',
        min: SIMULATION_HEIGHT.min,
        max: SIMULATION_HEIGHT.max,
        default: SIMULATION_HEIGHT.usual,
        required: true,
      },
    ],
    keys: { file: null, still: null, description: null, height: null },
    numbers: ['height'],
  },
};

/** Keys in writing order: null for a value, a list for rows of values, an object for nesting. */
interface Order {
  [key: string]: null | string[] | Order;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const empty = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** The values in canonical order, empty optional values left out, unknown keys kept last. */
function canonical(value: Record<string, unknown>, keys: Order): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(keys)) {
    const item = value[key];
    if (empty(item)) continue;
    if (inner === null) out[key] = typeof item === 'string' ? item.trimEnd() : item;
    else if (Array.isArray(item)) {
      const order: Order = Array.isArray(inner)
        ? Object.fromEntries(inner.map((k) => [k, null]))
        : inner;
      out[key] = (item as unknown[]).map((row: unknown) =>
        isRecord(row) ? canonical(row, order) : row,
      );
    } else if (isRecord(item) && !Array.isArray(inner)) out[key] = canonical(item, inner);
    else out[key] = item;
  }
  for (const [key, item] of Object.entries(value)) {
    if (!(key in keys) && !empty(item)) out[key] = item;
  }
  return out;
}

function component(kind: Kind) {
  const form = FORMS[kind];
  const known = Object.keys(form.keys);
  return {
    id: kind,
    label: form.label,
    icon: form.icon,
    mode: 'dialog',
    summary: form.summary,
    fields: [
      ...form.fields,
      { name: 'extra', widget: 'hidden', required: false },
      { name: 'original', widget: 'hidden', required: false },
    ],
    pattern: new RegExp(
      '^```block[ \\t]+' + kind + '[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n```[ \\t]*$',
      'm',
    ),
    fromBlock: (match: RegExpMatchArray): Record<string, unknown> => {
      const source = match[1] ?? '';
      const raw = blockSettings(source);
      if (raw === null || !readable(kind, source)) return { original: match[0] };
      const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !known.includes(key)));
      return {
        ...Object.fromEntries(
          Object.entries(raw)
            .filter(([key]) => known.includes(key))
            .map(([key, value]) => [key, form.numbers?.includes(key) ? Number(value) : value]),
        ),
        extra: Object.keys(extra).length ? stringify(extra, { lineWidth: 0 }) : '',
      };
    },
    toBlock: ({ extra, original, ...values }: Record<string, unknown>): string => {
      if (typeof original === 'string' && known.every((key) => empty(values[key]))) return original;
      return (
        '```block ' +
        kind +
        '\n' +
        stringify(canonical(form.fill ? form.fill(values) : values, form.keys), {
          lineWidth: 0,
        }) +
        (typeof extra === 'string' ? extra : '') +
        '```'
      );
    },
  };
}

export const blockComponents = [
  component('details'),
  component('button'),
  component('menu'),
  component('gallery'),
  component('stepper'),
  component('contents'),
  component('compare'),
  component('recipe'),
  component('event'),
  component('place'),
  component('simulation'),
];

/** One field of a block file (CP-0008) as the editor draws it. */
function fileField(field: BlockField): Field {
  const { name, label, required, hint, min, max } = field;
  const base: Field = {
    name,
    label,
    required,
    ...(hint === undefined ? {} : { hint }),
    ...(field.default === undefined ? {} : { default: typed(field, field.default) }),
  };
  const range = { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
  switch (field.widget) {
    case 'markdown':
      // A rich-text editor doesn't fit inside a dialog's row; the text is still Markdown.
      return {
        ...base,
        widget: 'text',
        hint: hint ?? 'Markdown works here: **bold**, links and lists.',
      };
    case 'number':
      return { ...base, widget: 'number', value_type: field.valueType ?? 'float', ...range };
    case 'select':
      return { ...base, widget: 'select', options: field.options ?? [] };
    case 'datetime':
      return field.dayOnly === true
        ? { ...base, widget: 'datetime', format: 'YYYY-MM-DD', time_format: false }
        : { ...base, widget: 'datetime', format: 'YYYY-MM-DDTHH:mm' };
    case 'list':
      return {
        ...base,
        widget: 'list',
        collapsed: false,
        ...range,
        fields: (field.fields ?? []).map(fileField),
      };
    case 'object':
      return { ...base, widget: 'object', fields: (field.fields ?? []).map(fileField) };
    default:
      return { ...base, widget: field.widget };
  }
}

/** The fence holds text; the form's number and switch need their own types. */
function typed(field: BlockField, value: unknown): unknown {
  if (field.widget === 'number') return empty(value) ? undefined : Number(value);
  if (field.widget === 'boolean') return value === 'true';
  if (field.widget === 'list' && Array.isArray(value))
    return value.map((item: unknown) => (isRecord(item) ? typedAll(field.fields, item) : item));
  if (field.widget === 'object' && isRecord(value)) return typedAll(field.fields, value);
  return value;
}
const typedAll = (
  fields: readonly BlockField[] | undefined,
  value: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      const field = fields?.find((f) => f.name === key);
      return [key, field === undefined ? item : typed(field, item)];
    }),
  );

/** Whether the form can show the settings: a list where a list goes, and text where text goes. */
const shaped = (fields: readonly BlockField[] | undefined, raw: Record<string, unknown>): boolean =>
  (fields ?? []).every((field) => {
    const value = raw[field.name];
    if (empty(value)) return true;
    if (field.widget === 'list')
      return Array.isArray(value) && value.every((v) => isRecord(v) && shaped(field.fields, v));
    if (field.widget === 'object') return isRecord(value) && shaped(field.fields, value);
    return typeof value === 'string' && !(field.widget === 'number' && isNaN(Number(value)));
  });

const orderOf = (fields: readonly BlockField[] | undefined): Order =>
  Object.fromEntries(
    (fields ?? []).map((f) => [f.name, f.fields === undefined ? null : orderOf(f.fields)]),
  );

/** The fields core adds to every sealed block's form (CP-0008, tier 2). */
const SEALED_FORM = FORMS.simulation.fields.filter((f) => SEALED_FIELDS.includes(f.name as string));

/** The form of a block from the site's own files: its fields, and the same canonical YAML. */
export function fileBlockComponent(info: BlockInfo) {
  const sealed = info.tier === 'sealed';
  const known = [...(sealed ? SEALED_FIELDS : []), ...info.fields.map((f) => f.name)];
  const order: Order = {
    ...(sealed ? Object.fromEntries(SEALED_FIELDS.map((name) => [name, null])) : {}),
    ...orderOf(info.fields),
  };
  return {
    id: info.name,
    label: info.title,
    icon: sealed ? 'lock' : 'widgets',
    mode: 'dialog',
    summary: info.title,
    fields: [
      ...(sealed ? SEALED_FORM : []),
      ...info.fields.map(fileField),
      { name: 'extra', widget: 'hidden', required: false },
      { name: 'original', widget: 'hidden', required: false },
    ],
    pattern: new RegExp(
      '^```block[ \\t]+' + info.name + '[ \\t]*\\r?\\n((?:(?!```).*\\r?\\n)*)```[ \\t]*$',
      'm',
    ),
    fromBlock: (match: RegExpMatchArray): Record<string, unknown> => {
      const raw = blockSettings(match[1] ?? '');
      if (raw === null || !shaped(info.fields, raw)) return { original: match[0] };
      const entries = Object.entries(raw);
      const extra = Object.fromEntries(entries.filter(([key]) => !known.includes(key)));
      const own = Object.fromEntries(entries.filter(([key]) => known.includes(key)));
      return {
        ...typedAll(info.fields, own),
        ...(sealed && !empty(own.height) ? { height: Number(own.height) } : {}),
        extra: Object.keys(extra).length ? stringify(extra, { lineWidth: 0 }) : '',
      };
    },
    toBlock: ({ extra, original, ...values }: Record<string, unknown>): string => {
      if (typeof original === 'string' && known.every((key) => empty(values[key]))) return original;
      const written = canonical(values, order);
      return (
        '```block ' +
        info.name +
        '\n' +
        (Object.keys(written).length === 0 ? '' : stringify(written, { lineWidth: 0 })) +
        (typeof extra === 'string' ? extra : '') +
        '```'
      );
    },
  };
}
