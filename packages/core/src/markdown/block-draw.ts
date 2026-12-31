// A template block, from its file to a post (CP-0008). readBlockSource() reads a file and says what
// the cleaning took out of it; drawTemplateBlock() draws one use, for the page, or as ordinary
// Markdown nodes for email and feeds, which have no styles. Browser-safe: the build, the preview and
// the Blocks page share it, so what the preview shows is what readers get.
import { scopeCss } from './block-css.js';
import {
  parseBlockFile,
  type BlockFile,
  type BlockInfo,
  type FileError,
  type Values,
} from './block-file.js';
import { cleanHtml, type CleanNode } from './block-html.js';
import { readSealed } from './block-sealed.js';
import {
  el,
  image,
  link,
  paragraph,
  strong,
  text,
  type Channel,
  type Node,
  type Props,
} from './block-kinds.js';
import { drawAll, drawTemplate, parseTemplate, type TemplateNode } from './block-template.js';
import { INTERACTIVE_LINK } from './compare.js';

export interface ReadBlock {
  info: BlockInfo;
  file: BlockFile;
  /** What the cleaning took out, for the build's warnings and the Blocks page. */
  removed: FileError[];
}

const STYLE = /<style(?=[\s/>])([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const lineBreaks = (text: string): string => text.replace(/[^\n]+/g, '');

/** A block file, ready to draw. Its errors and removals carry lines of the file. */
export function readBlockSource(
  source: string,
): { ok: true; block: ReadBlock } | { ok: false; errors: FileError[] } {
  const read = parseBlockFile(source);
  if (!read.ok) return read;
  const { file } = read;
  const { name, title, description, author, license, tier, fields } = file;
  const info: BlockInfo = { name, title, description, author, license, tier, fields };
  if (tier === 'sealed') {
    const document = readSealed(file.body, fields.length > 0);
    if ('problem' in document)
      return { ok: false, errors: [{ line: file.bodyLine, message: document.problem }] };
    const removed =
      document.loads === null
        ? []
        : [
            {
              line: null,
              message: `the document loads ${document.loads}, which its sealed frame blocks. Its maker must put it inside the file`,
            },
          ];
    return { ok: true, block: { info, file, removed } };
  }

  const errors: FileError[] = [];
  const removed: FileError[] = [];
  const styles = [...file.body.matchAll(STYLE)];
  const lineAt = (index: number) =>
    file.bodyLine + file.body.slice(0, index).split('\n').length - 1;
  const [style, second] = styles;
  if (second !== undefined)
    errors.push({
      line: lineAt(second.index),
      message: 'the file has a second <style>. Put all of its CSS in one',
    });
  let html = file.body;
  let css = '';
  if (style !== undefined) {
    const [whole, attributes = '', written = ''] = style;
    html =
      file.body.slice(0, style.index) +
      lineBreaks(whole) +
      file.body.slice(style.index + whole.length);
    if (attributes.trim() !== '')
      removed.push({
        line: lineAt(style.index),
        message: 'the attributes of <style> are removed. Use @media inside the CSS',
      });
    const scoped = scopeCss(written, name, lineAt(style.index + whole.indexOf('>') + 1));
    css = scoped.css;
    removed.push(...scoped.removed);
  }
  const template = parseTemplate(html, fields, file.bodyLine);
  errors.push(...template.errors);
  if (errors.length === 0) {
    const all = drawAll(template.nodes, fields);
    const clean = cleanHtml(all.html, all.placed, {
      mode: 'check',
      prefix: 'shell-b0-',
      language: 'en',
      timeZone: 'UTC',
    });
    if (clean === null)
      errors.push({
        line: file.bodyLine,
        message:
          'the template can’t be read: check that every element is closed, in order, and inside one that can hold it',
      });
    else
      removed.push(
        ...clean.reports.map(({ line, message }) => ({
          line: line === null ? null : line + file.bodyLine - 1,
          message,
        })),
      );
  }
  if (errors.length > 0) return { ok: false, errors };
  removed.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { ok: true, block: { info: { ...info, html, css }, file, removed } };
}

export interface DrawUse {
  channel: Channel;
  line: number | null;
  /** Which use in the post this is, from 1: it goes into every id. */
  number: number;
  language: string;
  timeZone: string;
  /** The post's address, for the link in email and feeds; null when the post isn't live. */
  postUrl: string | null;
  /** A markdown field's text, read by the page's own processor. */
  fragment: (markdown: string) => Node[];
}

const templates = new WeakMap<BlockInfo, TemplateNode[]>();

/** One use, drawn; null when it would hold too much to show. */
export function drawTemplateBlock(
  info: BlockInfo,
  values: Values,
  use: DrawUse,
): { nodes: Node[]; problems: string[] } | null {
  if (info.html === undefined) return null;
  let template = templates.get(info);
  if (template === undefined) {
    const read = parseTemplate(info.html, info.fields);
    if (read.errors.length > 0) return null;
    template = read.nodes;
    templates.set(info, template);
  }
  const drawn = drawTemplate(template, info.fields, values);
  if (drawn === null) return null;
  const clean = cleanHtml(drawn.html, drawn.placed, {
    mode: 'draw',
    prefix: `shell-b${String(use.number)}-`,
    language: use.language,
    timeZone: use.timeZone,
  });
  if (clean === null) return null;
  const problems = [...new Set(clean.reports.map((r) => r.message))];
  const fragment = (markdown: string): Node[] => {
    const nodes = use.fragment(markdown);
    if (dropHtml(nodes)) {
      const message = 'HTML written in a Markdown field is left out';
      if (!problems.includes(message)) problems.push(message);
    }
    return nodes;
  };
  if (use.channel === 'web')
    return {
      nodes: [
        el(
          'div',
          { className: ['shell-block'], dataShellKind: info.name },
          clean.nodes.flatMap((node) => webNodes(node, use.line, fragment)),
        ),
      ],
      problems,
    };
  const nodes = plainNodes(clean.nodes, use.line, fragment);
  const live = use.postUrl !== null && holdsInput(clean.nodes);
  return {
    nodes: [...nodes, ...(live ? [paragraph(link(use.postUrl ?? '', INTERACTIVE_LINK))] : [])],
    problems,
  };
}

type Parent = { type: string; children?: Node[] };

/**
 * Raw HTML in a markdown field would get past the block's list of elements, so its tags go and
 * the words between them stay. True when there were any.
 */
function dropHtml(nodes: Node[]): boolean {
  let found = false;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i] as Parent | undefined;
    if (node?.type === 'html') {
      nodes.splice(i, 1);
      found = true;
    } else if (node?.children !== undefined && dropHtml(node.children)) found = true;
  }
  return found;
}

const plainText = (node: Node): string => {
  if ('value' in node) return node.value;
  if (node.type === 'break') return ' ';
  return 'children' in node ? (node.children as Node[]).map(plainText).join('') : '';
};

/** A markdown field's nodes where only part of a line fits. */
const inlineNodes = (nodes: readonly Node[], bare: boolean): Node[] =>
  nodes.flatMap((node, i) => [
    ...(i === 0 ? [] : [bare ? text(' ') : ({ type: 'break' } as Node)]),
    ...(node.type === 'paragraph' && !bare ? (node.children as Node[]) : [text(plainText(node))]),
  ]);

// ---- The page ----

function webNodes(
  node: CleanNode,
  line: number | null,
  fragment: (markdown: string) => Node[],
): Node[] {
  switch (node.type) {
    case 'text':
      return [text(node.value)];
    case 'image': {
      const { src, alt, className } = node;
      if (src.startsWith('data:'))
        return [
          el('img', {
            src,
            alt,
            loading: 'lazy',
            decoding: 'async',
            ...(className.length > 0 ? { className } : {}),
          }),
        ];
      const drawn = image({ image: src, alt, caption: '' }, line) as unknown as {
        data: { hProperties: Props };
      };
      if (className.length > 0) drawn.data.hProperties.dataClass = className.join(' ');
      return [drawn as unknown as Node];
    }
    case 'markdown': {
      const nodes = fragment(node.value);
      return node.as === 'flow' ? nodes : inlineNodes(nodes, node.as === 'text');
    }
    case 'element': {
      const inside = node.children.flatMap((child) => webNodes(child, line, fragment));
      if (node.tag !== 'pre') return [el(node.tag, node.props, inside)];
      // Markdown trims the ends of lines, which <pre> must keep.
      const drawn = el('pre', node.props, []) as unknown as { data: Record<string, unknown> };
      drawn.data.hChildren = node.children.map(preNode);
      return [drawn as unknown as Node];
    }
  }
}

const preNode = (node: CleanNode): unknown =>
  node.type === 'element'
    ? {
        type: 'element',
        tagName: node.tag,
        properties: node.props,
        children: node.children.map(preNode),
      }
    : { type: 'text', value: node.type === 'image' ? node.alt : node.value };

// ---- Email and feeds ----

const holdsInput = (nodes: readonly CleanNode[]): boolean =>
  nodes.some((n) => n.type === 'element' && (n.tag === 'input' || holdsInput(n.children)));

const HEADINGS: Record<string, number | undefined> = { h2: 2, h3: 3, h4: 4 };
const BLOCKS = new Set(
  'p div section ul ol dl dt dd li table blockquote pre figure figcaption details summary hr h2 h3 h4'.split(
    ' ',
  ),
);
const isBlock = (node: CleanNode): boolean =>
  node.type === 'element'
    ? BLOCKS.has(node.tag) || (node.tag !== 'svg' && node.children.some(isBlock))
    : node.type === 'markdown' && node.as === 'flow';
const mdast = (node: object): Node => node as unknown as Node;
const cleanText = (node: CleanNode): string =>
  node.type === 'text' || node.type === 'markdown'
    ? node.value
    : node.type === 'image'
      ? node.alt
      : node.children.map(cleanText).join('');

function plainNodes(
  nodes: readonly CleanNode[],
  line: number | null,
  fragment: (markdown: string) => Node[],
): Node[] {
  const inline = (node: CleanNode): Node[] => {
    switch (node.type) {
      case 'text':
        return [text(node.value.replace(/\s+/g, ' '))];
      case 'image':
        // Mail apps rarely show a picture held in the page itself, so its words stand in.
        return node.src.startsWith('data:')
          ? node.alt === ''
            ? []
            : [text(node.alt)]
          : [image({ image: node.src, alt: node.alt, caption: '' }, line)];
      case 'markdown':
        return inlineNodes(fragment(node.value), node.as === 'text');
      case 'element':
        break;
    }
    const { tag, props } = node;
    if (tag === 'svg' || props.ariaHidden === 'true' || props.hidden === true) return [];
    const inside = () => node.children.flatMap(inline);
    switch (tag) {
      case 'br':
        return [mdast({ type: 'break' })];
      case 'wbr':
      case 'rp':
        return [];
      case 'strong':
      case 'b':
        return wrap('strong', inside());
      case 'em':
      case 'i':
      case 'cite':
      case 'dfn':
        return wrap('emphasis', inside());
      case 's':
      case 'del':
        return wrap('delete', inside());
      case 'code':
      case 'kbd':
      case 'samp':
        return [mdast({ type: 'inlineCode', value: cleanText(node) })];
      case 'a':
        // A link inside the block has nowhere to go without the page.
        return typeof props.href === 'string' && !props.href.startsWith('#')
          ? [mdast({ type: 'link', url: props.href, children: inside() })]
          : inside();
      case 'input':
        return [text(props.type === 'radio' ? '○ ' : '☐ ')];
      case 'meter':
      case 'progress': {
        const words = cleanText(node).trim();
        const value = typeof props.value === 'string' ? props.value : '';
        const max = typeof props.max === 'string' ? ` / ${props.max}` : '';
        return [text(words !== '' ? words : value === '' ? '' : value + max)];
      }
      default:
        return inside();
    }
  };
  const wrap = (type: string, children: Node[]): Node[] =>
    children.length === 0 ? [] : [mdast({ type, children })];

  /** Without the spaces HTML ignores at the ends of a line; null when nothing is left. */
  const lineOf = (found: Node[]): Node[] | null => {
    const out: Node[] = [];
    for (const node of found) {
      const before = out.at(-1);
      // Two spaces that met, such as a choice's mark and the space after its <input>.
      if (node.type === 'text' && before?.type === 'text') {
        before.value += before.value.endsWith(' ') ? node.value.trimStart() : node.value;
      } else out.push(node);
    }
    const blank = (node: Node | undefined) =>
      node?.type === 'break' || (node?.type === 'text' && node.value.trim() === '');
    while (blank(out[0])) out.shift();
    while (blank(out.at(-1))) out.pop();
    const [first] = out;
    const last = out.at(-1);
    if (first?.type === 'text') first.value = first.value.trimStart();
    if (last?.type === 'text') last.value = last.value.trimEnd();
    return out.length === 0 ? null : out;
  };
  const words = (list: readonly CleanNode[]): Node[] | null => lineOf(list.flatMap(inline));

  const flow = (list: readonly CleanNode[]): Node[] => {
    const out: Node[] = [];
    let run: CleanNode[] = [];
    const close = () => {
      const found = words(run);
      run = [];
      if (found !== null) out.push(paragraph(...found));
    };
    for (const node of list) {
      if (!isBlock(node)) {
        run.push(node);
        // Each choice of a quiz reads best on a line of its own.
        if (node.type === 'element' && node.tag === 'label') run.push(BREAK);
        continue;
      }
      close();
      for (const one of block(node)) out.push(one);
    }
    close();
    return out;
  };

  const block = (node: CleanNode): Node[] => {
    if (node.type === 'markdown') return fragment(node.value);
    if (node.type !== 'element') return [];
    const { tag, props, children } = node;
    if (props.ariaHidden === 'true' || props.hidden === true) return [];
    const depth = HEADINGS[tag];
    if (depth !== undefined) {
      const found = words(children);
      return found === null ? [] : [mdast({ type: 'heading', depth, children: found })];
    }
    switch (tag) {
      case 'ul':
      case 'ol': {
        const items = children
          .filter((c) => c.type !== 'text' || c.value.trim() !== '')
          .map((c) => (c.type === 'element' && c.tag === 'li' ? flow(c.children) : flow([c])))
          .filter((item) => item.length > 0)
          .map((item) => ({ type: 'listItem', spread: false, children: item }));
        if (items.length === 0) return [];
        const start = typeof props.start === 'string' ? Number(props.start) : 1;
        return [
          mdast({
            type: 'list',
            ordered: tag === 'ol',
            ...(tag === 'ol' ? { start: Number.isInteger(start) ? start : 1 } : {}),
            spread: false,
            children: items,
          }),
        ];
      }
      case 'dt':
      case 'summary': {
        const found = words(children);
        return found === null
          ? []
          : found.every((w) => w.type === 'text')
            ? [paragraph(strong(found.map(plainText).join('')))]
            : [paragraph(...found)];
      }
      case 'blockquote': {
        const inside = flow(children);
        return inside.length === 0 ? [] : [mdast({ type: 'blockquote', children: inside })];
      }
      case 'pre':
        return [
          mdast({ type: 'code', value: children.map(cleanText).join('').replace(/\n$/, '') }),
        ];
      case 'hr':
        return [mdast({ type: 'thematicBreak' })];
      case 'table':
        return table(node);
      default:
        return flow(children);
    }
  };

  const table = (node: CleanNode & { type: 'element' }): Node[] => {
    const rows: Node[] = [];
    const before: Node[] = [];
    const walk = (list: readonly CleanNode[]): void => {
      for (const one of list) {
        if (one.type !== 'element') continue;
        if (one.tag === 'caption') before.push(...flow(one.children));
        else if (one.tag === 'tr')
          rows.push(
            mdast({
              type: 'tableRow',
              children: one.children
                .filter((c) => c.type === 'element')
                .map((c) => ({
                  type: 'tableCell',
                  children: lineOf(flow(c.children).flatMap((n) => inlineNodes([n], false))) ?? [],
                })),
            }),
          );
        else walk(one.children);
      }
    };
    walk(node.children);
    return rows.length === 0 ? before : [...before, mdast({ type: 'table', children: rows })];
  };

  return flow(nodes);
}

const BREAK: CleanNode = { type: 'element', tag: 'br', props: {}, children: [] };
