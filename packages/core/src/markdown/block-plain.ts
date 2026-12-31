// The plain list a block's values show as when the block itself can't be drawn (CP-0008, Names and
// fallbacks): its file is missing, a value doesn't fit, or Post blocks are off. Ordinary Markdown
// nodes, so pages, email, plain text and feeds all read well, and nothing written is lost.
import type { BlockField } from './block-file.js';
import {
  el,
  image,
  isRecord,
  link,
  paragraph,
  strong,
  text,
  type Channel,
  type Node,
} from './block-kinds.js';

export const BLOCK_UNAVAILABLE = 'This block is unavailable.';

export const BLOCK_WARNINGS = {
  unknown: (name: string) =>
    `The site has no block called ${name}, so its values show as a plain list. Add its file under src/blocks, or remove the block`,
  unreadable: (name: string) =>
    `The settings of the block ${name} can't be read, so it is left out. Give each setting once, as name: value`,
  values: (name: string, problem: string) =>
    `The block ${name} shows as a plain list, because ${problem}`,
  cleaned: (name: string, message: string) => `In the block ${name}, ${message}`,
  large: (name: string) =>
    `The block ${name} shows as a plain list, because it would hold too much. Give it fewer items`,
  long: (name: string) =>
    `The block ${name} holds too much to show, so its plain list is cut short`,
} as const;

/** Bounds for a use no block's fields describe. */
const MAX_DEPTH = 6;
const MAX_NODES = 1500;

/** flower_name → Flower name: a label for a key no field describes. */
const labelOf = (key: string): string => {
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return words === '' ? key : words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
};

const WEB = /^https?:\/\/[^\s<>"]+$/i;

export function drawPlain(
  raw: Record<string, unknown>,
  fields: readonly BlockField[] | null,
  context: {
    channel: Channel;
    line: number | null;
    /** A markdown field's text, read by the page's own processor. */
    fragment: (markdown: string) => Node[];
  },
): { nodes: Node[]; cut: boolean } {
  let left = MAX_NODES;
  let cut = false;
  const spend = (): boolean => {
    if (left <= 0) cut = true;
    return left-- > 0;
  };

  const words = (value: string): Node[] => {
    if (WEB.test(value.trim())) return [link(value.trim(), value.trim())];
    return value
      .trim()
      .split(/\r?\n/)
      .flatMap((part, i) => [...(i === 0 ? [] : [{ type: 'break' } as Node]), text(part)]);
  };
  const list = (items: Node[]): Node =>
    ({ type: 'list', ordered: false, spread: false, children: items }) as unknown as Node;
  const item = (children: Node[]): Node =>
    ({ type: 'listItem', spread: false, children }) as unknown as Node;

  /** Each value in the block's order: short ones as lines of one paragraph, longer ones after it. */
  const entries = (
    value: Record<string, unknown>,
    known: readonly BlockField[] | null,
    depth: number,
  ): { short: Node[][]; long: Node[] } => {
    const short: Node[][] = [];
    const long: Node[] = [];
    const keys = known === null ? Object.keys(value) : known.map((f) => f.name);
    for (const key of keys) {
      const inner = Object.hasOwn(value, key) ? value[key] : undefined;
      if (inner === undefined || inner === null || inner === '') continue;
      if (!spend()) break;
      const field = known?.find((f) => f.name === key);
      const label = field?.label ?? labelOf(key);
      if (typeof inner === 'string') {
        if (inner.trim() === '') continue;
        if (field?.widget === 'image') {
          const alt = known?.find((f) => f.name === 'alt' || f.name === `${key}_alt`)?.name;
          const said = alt === undefined ? undefined : value[alt];
          if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(inner.trim()))
            long.push(
              paragraph(
                image(
                  {
                    image: inner.trim(),
                    alt: typeof said === 'string' && said.trim() !== '' ? said : label,
                    caption: '',
                  },
                  context.line,
                ),
              ),
            );
        } else if (field?.widget === 'markdown') {
          long.push(paragraph(strong(label)), ...context.fragment(inner));
        } else {
          const shown =
            field?.widget === 'boolean'
              ? inner === 'true'
                ? 'Yes'
                : 'No'
              : (field?.options?.find((o) => o.value === inner)?.label ?? inner);
          short.push([strong(`${label}:`), text(' '), ...words(shown)]);
        }
      } else if (depth < MAX_DEPTH) {
        const drawn = nested(inner, field?.fields ?? null, depth + 1);
        if (drawn !== null) long.push(paragraph(strong(label)), drawn);
      } else cut = true;
    }
    return { short, long };
  };

  const body = ({ short, long }: { short: Node[][]; long: Node[] }): Node[] => [
    ...(short.length === 0
      ? []
      : [
          paragraph(
            ...short.flatMap((line, i) => [
              ...(i === 0 ? [] : [{ type: 'break' } as Node]),
              ...line,
            ]),
          ),
        ]),
    ...long,
  ];

  const nested = (
    value: unknown,
    known: readonly BlockField[] | null,
    depth: number,
  ): Node | null => {
    const rows: Node[] = [];
    if (Array.isArray(value)) {
      for (const row of value as unknown[]) {
        if (!spend()) break;
        const children =
          typeof row === 'string'
            ? row.trim() === ''
              ? []
              : [paragraph(...words(row))]
            : isRecord(row)
              ? body(entries(row, known, depth))
              : depth < MAX_DEPTH
                ? [nested(row, null, depth + 1)].filter((n) => n !== null)
                : [];
        if (children.length > 0) rows.push(item(children));
      }
    } else if (isRecord(value)) {
      const children = body(entries(value, known, depth));
      if (children.length > 0) rows.push(item(children));
    }
    return rows.length === 0 ? null : list(rows);
  };

  const { short, long } = entries(raw, fields, 1);
  // At the top each value is an item of its own, with the lists it holds under its label.
  const top: Node[] = short.map((line) => item([paragraph(...line)]));
  let open: Node[] | null = null;
  for (const node of long) {
    const label =
      node.type === 'paragraph' &&
      node.children.length === 1 &&
      node.children[0]?.type === 'strong';
    if (label || open === null) top.push(item((open = [node])));
    else open.push(node);
  }
  if (top.length === 0) return { nodes: [], cut };
  return {
    nodes:
      context.channel === 'web'
        ? [el('div', { className: ['shell-block'] }, [list(top)])]
        : [list(top)],
    cut,
  };
}
