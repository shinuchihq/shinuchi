// The template of a block file (CP-0008): a small subset of Mustache
// (https://mustache.github.io/mustache.5.html), read into a tree and checked against the block's
// fields, so a wrong name is found when the file is read and not in a post. Drawing gives HTML with
// a mark where each value goes; block-html.ts puts the values in once the HTML is parsed, so no
// value can ever be read as markup. Browser-safe.
import type { BlockField, FileError, Value, Values } from './block-file.js';

export type TemplateNode =
  | { type: 'text'; text: string }
  | { type: 'value'; name: string; iso: boolean }
  | {
      type: 'section';
      name: string;
      inverted: boolean;
      children: TemplateNode[];
    };

/** A value's mark: its number between two private-use characters, which no template may hold. */
export const MARK = /\uE000(\d+)\uE001/g;
export const hasMark = (text: string): boolean => /\uE000\d+\uE001/.test(text);
const mark = (index: number): string => `\uE000${String(index)}\uE001`;

export interface Placed {
  field: BlockField;
  /** The value as written, or null when it isn't set. */
  value: string | boolean | null;
  /** Whether the template asked for a date's machine-readable form, `<name>_iso`. */
  iso: boolean;
}

export const TEMPLATE_LIMITS = { depth: 12, chars: 400_000, values: 20_000 } as const;

const TAG = /\{\{([\s\S]*?)\}\}/g;

/** The fields a name can mean here: the innermost first, as Mustache looks them up. */
type Scope = readonly (readonly BlockField[])[];
const lookUp = (scope: Scope, name: string): BlockField | undefined => {
  for (let i = scope.length - 1; i >= 0; i--) {
    const field = scope[i]?.find((f) => f.name === name);
    if (field !== undefined) return field;
  }
  return undefined;
};

export function parseTemplate(
  source: string,
  fields: readonly BlockField[],
  firstLine = 1,
): { nodes: TemplateNode[]; errors: FileError[] } {
  const errors: FileError[] = [];
  const root: TemplateNode[] = [];
  const stack: { nodes: TemplateNode[]; name: string; line: number; scope: Scope }[] = [
    { nodes: root, name: '', line: firstLine, scope: [fields] },
  ];
  const lineAt = (index: number): number => {
    let line = firstLine;
    for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
    return line;
  };
  if (/[\uE000\uE001]/.test(source))
    errors.push({
      line: firstLine,
      message: 'the template holds a character it may not use (U+E000)',
    });
  let last = 0;
  for (const match of source.matchAll(TAG)) {
    const top = stack.at(-1);
    if (top === undefined) break;
    const line = lineAt(match.index);
    if (match.index > last) top.nodes.push({ type: 'text', text: source.slice(last, match.index) });
    last = match.index + match[0].length;
    const inner = (match[1] ?? '').trim();
    const fail = (message: string) => {
      errors.push({ line, message });
    };
    if (inner.startsWith('{') || source.charAt(last) === '}') {
      fail('{{{…}}} is not supported. Use {{…}}, which always shows a value as text');
      continue;
    }
    const sigil = /^[#^/&>!=]/.exec(inner)?.[0] ?? '';
    const name = inner.slice(sigil.length).trim();
    if (['&', '>', '!', '='].includes(sigil)) {
      fail(`{{${sigil}…}} is not supported. A template has values, {{#…}}, {{^…}} and {{/…}} only`);
      continue;
    }
    if (sigil === '/') {
      if (stack.length === 1 || top.name !== name) {
        fail(
          stack.length === 1
            ? `{{/${name}}} closes a section that was never opened`
            : `{{/${name}}} closes a section, but {{#${top.name}}} from line ${String(top.line)} is still open`,
        );
        return { nodes: root, errors };
      }
      stack.pop();
      continue;
    }
    let field = lookUp(top.scope, name);
    let iso = false;
    if (field === undefined && sigil === '' && name.endsWith('_iso')) {
      field = lookUp(top.scope, name.slice(0, -'_iso'.length));
      if (field?.widget !== 'datetime') field = undefined;
      iso = field !== undefined;
    }
    if (field === undefined) {
      fail(`{{${sigil}${name}}} names no field of the block`);
      if (sigil === '') continue;
    }
    if (sigil === '') {
      if (field?.widget === 'list' || field?.widget === 'object')
        fail(
          `{{${name}}} holds other values. Open it with {{#${name}}} and close it with {{/${name}}}`,
        );
      else top.nodes.push({ type: 'value', name: field?.name ?? name, iso });
      continue;
    }
    if (stack.length > TEMPLATE_LIMITS.depth) {
      fail(`sections nest more than ${String(TEMPLATE_LIMITS.depth)} levels deep`);
      return { nodes: root, errors };
    }
    const section: TemplateNode = { type: 'section', name, inverted: sigil === '^', children: [] };
    top.nodes.push(section);
    const enters = sigil === '#' && field?.fields !== undefined;
    stack.push({
      nodes: section.children,
      name,
      line,
      scope: enters ? [...top.scope, field?.fields ?? []] : top.scope,
    });
  }
  const open = stack.at(-1);
  if (stack.length > 1 && open !== undefined)
    errors.push({ line: open.line, message: `{{#${open.name}}} is never closed` });
  const rest = source.slice(last);
  if (/\{\{/.test(rest))
    errors.push({ line: lineAt(last + rest.indexOf('{{')), message: '{{ is never closed with }}' });
  if (rest !== '') stack[0]?.nodes.push({ type: 'text', text: rest });
  return { nodes: root, errors };
}

const isSet = (value: Value | undefined): boolean =>
  value !== undefined &&
  value !== false &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0);

/**
 * The template with its sections opened and a mark for each value. A list repeats its section once
 * for each item; a number, zero included, a text or an object that is set shows it once, and false,
 * an empty text or an empty list don't. Null when it would grow past the limits.
 */
export function drawTemplate(
  nodes: readonly TemplateNode[],
  fields: readonly BlockField[],
  values: Values,
): { html: string; placed: Placed[] } | null {
  const placed: Placed[] = [];
  let html = '';
  type Frame = { fields: readonly BlockField[]; values: Values };
  const find = (
    stack: readonly Frame[],
    name: string,
  ): { field: BlockField; value: Value | undefined } | null => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const frame = stack[i];
      const field = frame?.fields.find((f) => f.name === name);
      if (frame !== undefined && field !== undefined)
        return {
          field,
          value: Object.hasOwn(frame.values, name) ? frame.values[name] : undefined,
        };
    }
    return null;
  };
  const draw = (list: readonly TemplateNode[], stack: readonly Frame[]): boolean => {
    for (const node of list) {
      if (html.length > TEMPLATE_LIMITS.chars || placed.length > TEMPLATE_LIMITS.values)
        return false;
      if (node.type === 'text') {
        html += node.text;
        continue;
      }
      const found = find(stack, node.name);
      if (found === null) continue;
      const { field, value } = found;
      if (node.type === 'value') {
        placed.push({
          field,
          value: typeof value === 'string' || typeof value === 'boolean' ? value : null,
          iso: node.iso,
        });
        html += mark(placed.length - 1);
        continue;
      }
      if (node.inverted ? isSet(value) : !isSet(value)) continue;
      const inner = node.inverted ? undefined : value;
      const frames: Frame[] =
        inner !== undefined && typeof inner === 'object'
          ? (Array.isArray(inner) ? inner : [inner]).map((item) => ({
              fields: field.fields ?? [],
              values: item,
            }))
          : [];
      if (frames.length === 0) {
        if (!draw(node.children, stack)) return false;
      } else for (const frame of frames) if (!draw(node.children, [...stack, frame])) return false;
    }
    return true;
  };
  return draw(nodes, [{ fields, values }]) ? { html, placed } : null;
}

/** Every part of the template once, whatever the values, so all its markup can be checked. */
export function drawAll(
  nodes: readonly TemplateNode[],
  fields: readonly BlockField[],
): { html: string; placed: Placed[] } {
  const placed: Placed[] = [];
  let html = '';
  const draw = (list: readonly TemplateNode[], scope: Scope): void => {
    for (const node of list) {
      if (node.type === 'text') html += node.text;
      else {
        const field = lookUp(scope, node.name);
        if (field === undefined) continue;
        if (node.type === 'value') {
          placed.push({ field, value: null, iso: node.iso });
          html += mark(placed.length - 1);
        } else
          draw(
            node.children,
            !node.inverted && field.fields !== undefined ? [...scope, field.fields] : scope,
          );
      }
    }
  };
  draw(nodes, [fields]);
  return { html, placed };
}
