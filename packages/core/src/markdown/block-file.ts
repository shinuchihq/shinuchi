// The block file (CP-0008; Interfaces tab, Block files): a plain-text format anyone can write, kept
// at src/blocks/<maker>/<kind>.block.html. This file reads one, and reads a post's values against
// its fields. It never runs or draws anything. Browser-safe: the build, the preview and the Blocks
// page share it, so they give the same answers.
import { isMap, LineCounter, parseDocument } from 'yaml';
import { blockSettings, isRecord, line, path } from './block-kinds.js';
import { parseDateTimeText } from './dates.js';

/** Limits chosen for 1.1 (CP-0008 slice 1, build log). */
export const BLOCK_FILE_LIMITS = {
  /** A template block's whole file. A sealed document follows §7.4 instead. */
  templateBytes: 64 * 1024,
  sealedBytes: 10 * 1024 * 1024,
  /** The front matter alone, whichever the tier. */
  headerChars: 32 * 1024,
  /** Fields in a file, at every level together, and how deep they nest. */
  fields: 60,
  depth: 4,
  options: 50,
  /** Items in one list, and in every list of one use together. */
  items: 200,
  allItems: 1000,
  text: 10_000,
} as const;

export const WIDGETS = [
  'string',
  'text',
  'markdown',
  'number',
  'boolean',
  'select',
  'datetime',
  'image',
  'list',
  'object',
] as const;
export type Widget = (typeof WIDGETS)[number];

export interface BlockField {
  name: string;
  label: string;
  widget: Widget;
  required: boolean;
  hint?: string;
  /** select */
  options?: { label: string; value: string }[];
  /** number: its range. list: how many items. */
  min?: number;
  max?: number;
  /** number */
  valueType?: 'int' | 'float';
  /** datetime: a day without a time. */
  dayOnly?: boolean;
  default?: string;
  /** list and object */
  fields?: BlockField[];
}

export type Tier = 'template' | 'sealed';
/** A block of the site: a file's, or a module's, which the site's own build draws (tier 3). */
export type BlockTier = Tier | 'module';
/** One value: text as written, a switch, the items of a list, or an object's values. */
export type Value = string | boolean | Values | Values[];
export interface Values {
  [name: string]: Value;
}

/** What a site knows of a block once its file is read; plain data, so it can travel to the preview. */
export interface BlockInfo {
  name: string;
  title: string;
  description: string;
  author: string;
  license: string;
  tier: BlockTier;
  fields: BlockField[];
  /** A module's block: whether its module is switched off, so its uses show as plain lists. */
  off?: boolean;
  /** A template block's HTML, and its CSS already limited to the block (block-draw.ts). */
  html?: string;
  css?: string;
}

export interface BlockFile extends BlockInfo {
  tier: Tier;
  example: Values;
  /** Everything after the front matter, and the line of the file it starts on. */
  body: string;
  bodyLine: number;
}

export interface FileError {
  line: number | null;
  message: string;
}

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
/** `maker/kind`, each part up to 40 characters. */
export const BLOCK_NAME = new RegExp(`^(?=[^/]{1,40}/[^/]{1,40}$)${SLUG}/${SLUG}$`);
/** A block's file in its site. */
export const blockFilePath = (name: string): string => `src/blocks/${name}.block.html`;
const FIELD_NAME = /^[a-z][a-zA-Z0-9_]{0,39}$/;
/** Names JavaScript objects already have, and two the editor's form keeps for itself. */
const RESERVED = ['constructor', 'prototype', 'extra', 'original'];
/** A sealed block's own fields, which core adds to its form (CP-0008, tier 2). */
const SEALED: BlockField[] = [
  { name: 'still', label: 'Picture', widget: 'image', required: true },
  { name: 'description', label: 'Description', widget: 'string', required: true },
  {
    name: 'height',
    label: 'Height, in pixels',
    widget: 'number',
    required: false,
    valueType: 'int',
    min: 100,
    max: 2000,
  },
];
export const SEALED_FIELDS = SEALED.map((field) => field.name);
/** Every field a use of the block may fill in: its own, after the ones core adds. */
export const allFields = (info: Pick<BlockInfo, 'tier' | 'fields'>): BlockField[] =>
  info.tier === 'sealed' ? [...SEALED, ...info.fields] : info.fields;
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}$/;
const HEADER_KEYS = [
  'format',
  'version',
  'name',
  'title',
  'description',
  'author',
  'license',
  'tier',
  'fields',
  'example',
];
const FIELD_KEYS = [
  'name',
  'label',
  'widget',
  'required',
  'hint',
  'default',
  'options',
  'min',
  'max',
  'value_type',
  'time_format',
  'fields',
];

const FENCE = /^---[ \t]*$/;

/** A file's text with one kind of line end and no byte order mark, as every reader expects. */
export const normalText = (source: string): string =>
  source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/**
 * Reads a block file. Every value of the front matter is read as text, as a post's block is, so a
 * price of 4.50 in the example stays 4.50; aliases and repeated keys are refused.
 */
export function parseBlockFile(
  source: string,
): { ok: true; file: BlockFile } | { ok: false; errors: FileError[] } {
  const errors: FileError[] = [];
  const fail = (message: string, at: number | null = null) => ({
    ok: false as const,
    errors: [{ line: at, message }],
  });
  if (source.length > BLOCK_FILE_LIMITS.sealedBytes) return fail('the file is over 10 MB');
  const text = normalText(source);
  const lines = text.split('\n', 1);
  if (!FENCE.test(lines[0] ?? ''))
    return fail('the file must start with a line of three hyphens (---)', 1);
  const start = text.indexOf('\n') + 1;
  const end = /^---[ \t]*$/m.exec(start === 0 ? '' : text.slice(start));
  if (end === null) return fail('the front matter has no second line of three hyphens (---)', 1);
  const header = text.slice(start, start + end.index);
  if (header.length > BLOCK_FILE_LIMITS.headerChars) return fail('the front matter is over 32 KB');
  const body = text.slice(start + end.index + end[0].length).replace(/^\n+/, '');
  const bodyLine = text.slice(0, text.length - body.length).split('\n').length;

  // A second reading by position, only to name lines.
  const counter = new LineCounter();
  let place: (...keys: (string | number)[]) => number | null = () => null;
  let raw: unknown;
  try {
    const doc = parseDocument(header, {
      schema: 'failsafe',
      uniqueKeys: true,
      lineCounter: counter,
      logLevel: 'error',
    });
    const broken = doc.errors[0];
    if (broken !== undefined)
      return fail(
        `the front matter can't be read: ${(broken.message.split(' at line')[0] ?? '').trim()}. Check the quotes and indentation on that line`,
        (broken.linePos?.[0].line ?? 0) + 1,
      );
    place = (...keys) => {
      let node: unknown = doc.contents;
      let offset: number | undefined;
      for (const key of keys) {
        if (isMap(node)) {
          const pair = node.items.find((p) => (p.key as { value?: unknown } | null)?.value === key);
          offset = (pair?.key as { range?: number[] } | undefined)?.range?.[0] ?? offset;
          node = pair?.value;
        } else {
          node = (node as { items?: unknown[] } | null)?.items?.[key as number];
          offset = (node as { range?: number[] } | undefined)?.range?.[0] ?? offset;
        }
      }
      return offset === undefined ? null : counter.linePos(offset).line + 1;
    };
    raw = blockSettings(header);
  } catch {
    return fail("the front matter can't be read: it nests too deeply", 1);
  }
  if (!isRecord(raw) || Object.keys(raw).length === 0)
    return fail(
      "the front matter can't be read. Give each setting once, as name: value, without aliases",
      1,
    );

  const problem = (message: string, ...at: (string | number)[]) => {
    errors.push({ line: place(...at), message });
  };
  if (raw.format !== 'shell-block') problem('format must be shell-block', 'format');
  if (raw.version !== '1')
    problem(
      typeof raw.version === 'string' && /^\d+$/.test(raw.version)
        ? `this file is version ${raw.version}, and this site reads version 1. Update Shinuchi, or use an older file`
        : 'version must be 1',
      'version',
    );
  if (errors.length > 0) return { ok: false, errors };

  for (const key of Object.keys(raw))
    if (!HEADER_KEYS.includes(key))
      problem(`${short(key)} is not a setting of a block file. Remove it`, key);
  const words = (key: string, max: number): string => {
    const value = line(raw[key], max, true);
    if (value === null)
      problem(`${key} is missing, or is longer than ${String(max)} characters`, key);
    return value ?? '';
  };
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!BLOCK_NAME.test(name))
    problem(
      'name must be maker/kind, each part lowercase letters, digits and single hyphens, up to 40 characters, such as rosehip/in-season',
      'name',
    );
  const tier = raw.tier === 'sealed' ? 'sealed' : 'template';
  if (raw.tier !== 'sealed' && raw.tier !== 'template')
    problem('tier must be template or sealed', 'tier');
  if (typeof raw.license !== 'string' || !LICENSE.test(raw.license))
    problem('license must be an SPDX identifier, such as CC0-1.0 or MIT-0', 'license');
  const info: BlockInfo & { tier: Tier } = {
    name,
    title: words('title', 80),
    description: words('description', 300),
    author: words('author', 120),
    license: typeof raw.license === 'string' ? raw.license : '',
    tier,
    fields: [],
  };

  const count = { fields: 0 };
  info.fields = readFields(raw.fields, ['fields'], 1, count, problem, tier);
  if (count.fields > BLOCK_FILE_LIMITS.fields)
    problem(`the block has over ${String(BLOCK_FILE_LIMITS.fields)} fields`, 'fields');

  let example: Values = {};
  if (errors.length === 0) {
    if (raw.example !== undefined && raw.example !== '' && !isRecord(raw.example))
      problem('example must hold a value for each field, by its name', 'example');
    else {
      const read = readValues(info.fields, isRecord(raw.example) ? raw.example : {}, {
        example: true,
      });
      for (const message of read.problems) problem(`example: ${message}`, 'example');
      example = read.values;
    }
  }
  if (body.trim() === '')
    problem(
      tier === 'sealed'
        ? 'the HTML document is missing after the front matter'
        : 'the template is missing after the front matter',
    );
  if (tier === 'template' && text.length > BLOCK_FILE_LIMITS.templateBytes)
    problem(
      `a template block's file may be up to ${String(BLOCK_FILE_LIMITS.templateBytes / 1024)} KB`,
    );
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, file: { ...info, example, body, bodyLine } };
}

const short = (value: string): string => (value.length > 40 ? `${value.slice(0, 40)}…` : value);

type Report = (message: string, ...at: (string | number)[]) => void;

/** A module's field settings as a file would write them: every value as text. */
const asWritten = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(asWritten)
    : isRecord(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, inner]) => inner !== undefined)
            .map(([key, inner]) => [key, asWritten(inner)]),
        )
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : value;

/**
 * The fields of a module's block (CP-0008, tier 3), held to the same rules as a file's, so the
 * editor's form, the checks on a post's values and the plain list all treat the two alike.
 */
export function readModuleFields(raw: unknown): { fields: BlockField[]; problems: string[] } {
  const problems: string[] = [];
  const count = { fields: 0 };
  const written = asWritten(raw);
  const fields = readFields(written, [], 1, count, (message) => problems.push(message), 'module');
  if (count.fields > BLOCK_FILE_LIMITS.fields)
    problems.push(`the block has over ${String(BLOCK_FILE_LIMITS.fields)} fields`);
  return { fields, problems };
}

/** A block's values as its module's component gets them: a number as a number. */
export function componentValues(
  fields: readonly BlockField[],
  values: Values,
): Record<string, unknown> {
  return Object.fromEntries(
    fields.flatMap((field): [string, unknown][] => {
      const value = values[field.name];
      if (value === undefined) return [];
      if (field.widget === 'number') return [[field.name, Number(value)]];
      const inner = (item: Values) => componentValues(field.fields ?? [], item);
      if (Array.isArray(value)) return [[field.name, value.map(inner)]];
      return [[field.name, typeof value === 'object' ? inner(value) : value]];
    }),
  );
}

function readFields(
  raw: unknown,
  at: (string | number)[],
  depth: number,
  count: { fields: number },
  problem: Report,
  tier: BlockTier,
): BlockField[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    // A sealed block may need nothing but its picture and description.
    if (tier === 'sealed' && depth === 1 && (raw === undefined || raw === '' || Array.isArray(raw)))
      return [];
    problem('fields must list at least one field', ...at);
    return [];
  }
  if (depth > BLOCK_FILE_LIMITS.depth) {
    problem(`fields nest more than ${String(BLOCK_FILE_LIMITS.depth)} levels deep`, ...at);
    return [];
  }
  const names = new Set<string>();
  const fields: BlockField[] = [];
  count.fields += raw.length;
  if (count.fields > BLOCK_FILE_LIMITS.fields) return [];
  for (const [i, entry] of raw.entries()) {
    const here = [...at, i];
    if (!isRecord(entry)) {
      problem('each field needs a name, a label and a widget', ...here);
      continue;
    }
    const name = typeof entry.name === 'string' ? entry.name : '';
    const say = (message: string, key?: string) => {
      problem(
        `${name === '' ? 'a field' : `field ${short(name)}`}: ${message}`,
        ...here,
        ...(key === undefined ? [] : [key]),
      );
    };
    if (!FIELD_NAME.test(name) || RESERVED.includes(name)) {
      say(
        'a field name starts with a lowercase letter and uses only letters, digits and _, and constructor, prototype, extra and original are taken',
        'name',
      );
      continue;
    }
    if (depth === 1 && tier === 'sealed' && SEALED_FIELDS.includes(name))
      say('every sealed block already has still, description and height. Use another name', 'name');
    if (tier === 'sealed' && entry.widget === 'image')
      say(
        'a sealed block can’t show the writer’s pictures, because its frame loads nothing. Remove the field',
        'widget',
      );
    if (tier === 'module' && (entry.widget === 'image' || entry.widget === 'markdown'))
      say(
        `a module’s block can’t have a field of the widget ${entry.widget}. Use text, or an address in a string`,
        'widget',
      );
    if (names.has(name)) say('two fields side by side have this name', 'name');
    names.add(name);
    for (const key of Object.keys(entry))
      if (!FIELD_KEYS.includes(key)) say(`${short(key)} is not a setting of a field`, key);
    const label = line(entry.label, 80, true);
    if (label === null) say('label is missing, or is longer than 80 characters', 'label');
    const widget = (WIDGETS as readonly unknown[]).includes(entry.widget)
      ? (entry.widget as Widget)
      : null;
    if (widget === null) {
      say(
        `the widget ${typeof entry.widget === 'string' ? short(entry.widget) : 'is missing or'} isn't one of ${WIDGETS.join(', ')}`,
        'widget',
      );
      continue;
    }
    const field: BlockField = {
      name,
      label: label ?? name,
      widget,
      required: entry.required !== 'false',
    };
    if (entry.required !== undefined && entry.required !== 'true' && entry.required !== 'false')
      say('required must be true or false', 'required');
    if (entry.hint !== undefined) {
      const hint = line(entry.hint, 300, false);
      if (hint === null) say('hint is longer than 300 characters', 'hint');
      else if (hint !== '') field.hint = hint;
    }
    readOptions(entry, field, say);
    for (const key of ['min', 'max'] as const) {
      const value = entry[key];
      if (value === undefined) continue;
      const number = typeof value === 'string' ? numberOf(value) : null;
      if (!(widget === 'number' || widget === 'list') || number === null)
        say(`${key} must be a number, on a number or a list`, key);
      else field[key] = number;
    }
    if (entry.value_type !== undefined) {
      if (widget !== 'number' || !['int', 'float'].includes(entry.value_type as string))
        say('value_type must be int or float, on a number', 'value_type');
      else field.valueType = entry.value_type as 'int' | 'float';
    }
    if (entry.time_format !== undefined) {
      if (widget !== 'datetime' || entry.time_format !== 'false')
        say(
          'time_format can only be false, on a datetime, for a day without a time',
          'time_format',
        );
      else field.dayOnly = true;
    }
    if (widget === 'list' || widget === 'object')
      field.fields = readFields(entry.fields, [...here, 'fields'], depth + 1, count, problem, tier);
    else if (entry.fields !== undefined) say('only a list or an object has fields', 'fields');
    if (entry.default !== undefined) {
      if (widget === 'list' || widget === 'object' || widget === 'image')
        say('default can’t be set on this widget', 'default');
      else if (
        readValues([{ ...field, required: false }], { [name]: entry.default }).problems.length > 0
      )
        say('default doesn’t fit the field', 'default');
      else field.default = entry.default as string;
    }
    fields.push(field);
  }
  for (const field of fields)
    if (field.widget === 'datetime' && names.has(`${field.name}_iso`))
      problem(
        `field ${field.name}_iso: the datetime ${field.name} already gives the template this name. Use another`,
        ...at,
      );
  return fields;
}

function readOptions(
  entry: Record<string, unknown>,
  field: BlockField,
  say: (message: string, key?: string) => void,
): void {
  if (field.widget !== 'select') {
    if (entry.options !== undefined) say('only a select has options', 'options');
    return;
  }
  const rows = Array.isArray(entry.options) ? entry.options : [];
  const options = rows.map((row: unknown) => {
    const value = line(isRecord(row) ? row.value : row, 200, true);
    const label = isRecord(row) ? line(row.label, 200, true) : value;
    return value === null || label === null ? null : { label, value };
  });
  if (
    options.length === 0 ||
    options.length > BLOCK_FILE_LIMITS.options ||
    options.includes(null) ||
    new Set(options.map((o) => o?.value)).size !== options.length
  )
    say(
      `a select needs 1 to ${String(BLOCK_FILE_LIMITS.options)} different options, each some text, or a label and a value`,
      'options',
    );
  field.options = options.filter((o) => o !== null);
}

/** A plain decimal number, or null. Its text is what a template shows. */
export function numberOf(text: string): number | null {
  const written = text.trim();
  if (!/^[+-]?(?:\d{1,15})(?:\.\d{1,15})?(?:[eE][+-]?\d{1,3})?$/.test(written)) return null;
  const value = Number(written);
  return Number.isFinite(value) ? value : null;
}

const missing = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** Keeps a message's place: the labels a writer sees in the form, such as `Flowers 2 → Price`. */
const at = (where: string, label: string) => (where === '' ? label : `${where} → ${label}`);

/**
 * A use's values, checked against the block's fields: only the fields it knows, each of the type it
 * asks for. The problems name the field as the editor labels it. A value that doesn't fit is left
 * out, so the caller can still show the rest.
 */
export function readValues(
  fields: readonly BlockField[],
  raw: Record<string, unknown>,
  options: { example?: boolean } = {},
): { values: Values; problems: string[] } {
  const problems: string[] = [];
  const count = { items: 0 };
  const scalar = (field: BlockField, value: unknown): string | boolean | null => {
    if (typeof value !== 'string') return null;
    switch (field.widget) {
      case 'string':
        return line(value, 1000, true);
      case 'text':
      case 'markdown':
        return plainText(value);
      case 'number': {
        const number = numberOf(value);
        if (number === null) return null;
        if (field.valueType === 'int' && !Number.isInteger(number)) return null;
        if (number < (field.min ?? -Infinity) || number > (field.max ?? Infinity)) return null;
        return value.trim();
      }
      case 'boolean':
        return value === 'true' ? true : value === 'false' ? false : null;
      case 'select':
        return field.options?.some((o) => o.value === value) === true ? value : null;
      case 'datetime': {
        const written = value.trim();
        if (field.dayOnly === true && written.length !== 10) return null;
        return parseDateTimeText(written).ok ? written : null;
      }
      case 'image': {
        const file = path(value);
        if (file === null) return null;
        if (options.example === true && DATA_IMAGE.test(file)) return file;
        return /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(file) ? null : file;
      }
      default:
        return null;
    }
  };
  const read = (
    list: readonly BlockField[],
    from: Record<string, unknown>,
    where: string,
  ): Values => {
    const out: Values = {};
    for (const field of list) {
      const value = Object.hasOwn(from, field.name) ? from[field.name] : undefined;
      const here = at(where, field.label);
      if (missing(value)) {
        if (field.required) problems.push(`${here} is missing`);
        continue;
      }
      if (field.widget === 'list') {
        if (!Array.isArray(value)) {
          problems.push(`${here} must be a list`);
          continue;
        }
        const max = Math.min(field.max ?? BLOCK_FILE_LIMITS.items, BLOCK_FILE_LIMITS.items);
        count.items += value.length;
        if (value.length > max || count.items > BLOCK_FILE_LIMITS.allItems) {
          problems.push(
            `${here} has ${String(value.length)} items, and may have at most ${String(max)}`,
          );
          continue;
        }
        if (value.length < (field.min ?? 0))
          problems.push(`${here} needs at least ${String(field.min)} items`);
        const items: Values[] = [];
        for (const [i, item] of value.entries()) {
          const row = `${here} ${String(i + 1)}`;
          if (isRecord(item)) items.push(read(field.fields ?? [], item, row));
          else problems.push(`${row} doesn't hold the fields it needs`);
        }
        out[field.name] = items;
      } else if (field.widget === 'object') {
        if (isRecord(value)) out[field.name] = read(field.fields ?? [], value, here);
        else problems.push(`${here} doesn't hold the fields it needs`);
      } else {
        const known = scalar(field, value);
        if (known === null) problems.push(`${here} ${EXPECTED[field.widget]}`);
        else out[field.name] = known;
      }
    }
    return out;
  };
  return { values: read(fields, raw, ''), problems };
}

/** A picture inside the file itself, of a type that can't run: only a block's example may use one. */
export const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/;

const EXPECTED: Record<Exclude<Widget, 'list' | 'object'>, string> = {
  string: 'must be one line of text, up to 1,000 characters',
  text: 'must be text, up to 10,000 characters',
  markdown: 'must be text, up to 10,000 characters',
  number: "must be a number in the block's range",
  boolean: 'must be true or false',
  select: "must be one of the block's choices",
  datetime: 'must be a date, such as 2027-03-12 or 2027-03-12T19:00',
  image: 'must be a picture beside the post or under /media/',
};

/** Text over several lines, as written apart from the space around it. */
function plainText(value: string): string | null {
  const text = value.replace(/^\s*\n|\s+$/g, '');
  if (text.length > BLOCK_FILE_LIMITS.text) return null;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d))
      return null;
  }
  return text;
}
