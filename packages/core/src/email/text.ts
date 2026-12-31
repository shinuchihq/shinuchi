// The plain-text part (Build tab, Email rendering), built from the Markdown tree after core's remark
// stage. Paragraphs are separated by blank lines and never hard-wrapped; headings keep their ## marks;
// emphasis marks are dropped; struck text is `[crossed out: text]`; a link is `text (url)`, or the URL
// alone when they match, wherever its address is written; an image is `[Image: alt]` with any caption
// on the next line; lists use `- ` and `1. `, indented 4 spaces per level; code blocks are indented 4
// spaces; math is its TeX between $ signs; footnotes are `[1]` with a Notes list at the end.
import type { FootnoteDefinition, Nodes, Root, RootContent } from 'mdast';
import { visit } from 'unist-util-visit';

export interface TextOptions {
  postUrl: string;
  embeds: Record<string, { provider: 'youtube' | 'vimeo'; title: string }>;
}

interface Placeholder {
  type: string;
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const prop = (node: Placeholder, key: string): string => {
  const value = node.data?.hProperties?.[key];
  return typeof value === 'string' ? value : '';
};

export function emailText(tree: Root, options: TextOptions): string {
  const absolute = (href: string): string => {
    try {
      return new URL(href, options.postUrl).href;
    } catch {
      return href;
    }
  };

  const definitions = new Map<string, FootnoteDefinition>();
  for (const node of tree.children) {
    if (node.type === 'footnoteDefinition') definitions.set(node.identifier, node);
  }
  // The addresses of links written as [text][name]. The first definition of a name counts.
  const addresses = new Map<string, string>();
  visit(tree, 'definition', (node) => {
    if (!addresses.has(node.identifier)) addresses.set(node.identifier, node.url);
  });
  const numbers = new Map<string, number>();
  const numberOf = (identifier: string): number => {
    let n = numbers.get(identifier);
    if (n === undefined) {
      n = numbers.size + 1;
      numbers.set(identifier, n);
    }
    return n;
  };

  const linkText = (label: string, href: string): string => {
    const url = absolute(href);
    return label === url || label === href ? url : `${label} (${url})`;
  };

  const inline = (nodes: readonly Nodes[]): string => nodes.map(inlineOne).join('');

  const inlineOne = (node: Nodes): string => {
    const placeholder = node as Placeholder;
    if (placeholder.data?.hName === 'shell-img') return `[Image: ${prop(placeholder, 'alt')}]`;
    switch (node.type) {
      case 'text':
        return node.value.replace(/\s*\n\s*/g, ' ');
      case 'break':
        return '\n';
      case 'inlineCode':
        return node.value;
      case 'inlineMath':
        return `$${node.value}$`;
      case 'link':
        return linkText(inline(node.children), node.url);
      case 'linkReference': {
        const label = inline(node.children);
        const href = addresses.get(node.identifier);
        return href === undefined ? label : linkText(label, href);
      }
      case 'delete':
        return `[crossed out: ${inline(node.children)}]`;
      case 'footnoteReference':
        return `[${String(numberOf(node.identifier))}]`;
      case 'html':
        return node.value.replace(/<[^>]*>/g, '');
      case 'image':
        return `[Image: ${node.alt ?? ''}]`;
      default:
        return 'children' in node ? inline(node.children as Nodes[]) : '';
    }
  };

  const indent = (value: string, by: string): string =>
    value
      .split('\n')
      .map((line) => (line === '' ? line : `${by}${line}`))
      .join('\n');

  const blocks = (nodes: readonly RootContent[], depth: number): string =>
    nodes
      .map((node) => block(node, depth))
      .filter((part) => part !== '')
      .join('\n\n');

  const block = (node: RootContent, depth: number): string => {
    const placeholder = node as Placeholder;
    switch (placeholder.data?.hName) {
      case 'shell-figure': {
        const caption = prop(placeholder, 'dataCaption');
        const image = `[Image: ${prop(placeholder, 'alt')}]`;
        return caption === '' ? image : `${image}\n${caption}`;
      }
      case 'shell-embed': {
        const url = prop(placeholder, 'dataUrl');
        const embed = options.embeds[url];
        const provider =
          (embed?.provider ?? prop(placeholder, 'dataProvider')) === 'vimeo' ? 'Vimeo' : 'YouTube';
        return `Watch on ${provider}: ${embed?.title ?? `Video on ${provider}`} (${url})`;
      }
      case 'shell-callout': {
        const title = prop(placeholder, 'dataTitle');
        const content = 'children' in node ? blocks(node.children, depth) : '';
        return content === '' ? title : `${title}\n${content}`;
      }
      default:
        break;
    }
    switch (node.type) {
      case 'paragraph':
        return inline(node.children).trim();
      case 'heading':
        return `${'#'.repeat(node.depth)} ${inline(node.children).trim()}`;
      case 'blockquote':
        return blocks(node.children, depth)
          .split('\n')
          .map((line) => (line === '' ? '>' : `> ${line}`))
          .join('\n');
      case 'list': {
        const start = node.start ?? 1;
        return node.children
          .map((item, i) => {
            const marker = node.ordered === true ? `${String(start + i)}. ` : '- ';
            const box = item.checked === true ? '☑ ' : item.checked === false ? '☐ ' : '';
            const [first, ...rest] = item.children;
            const head = first === undefined ? '' : block(first, depth + 1);
            const tail = rest
              .map((child) => indent(block(child, depth + 1), '    '))
              .filter((part) => part !== '');
            return [`${marker}${box}${head}`, ...tail].join('\n');
          })
          .join('\n');
      }
      case 'code':
        return indent(node.value, '    ');
      case 'math':
        return `$$\n${node.value}\n$$`;
      case 'table':
        return node.children
          .map((row) => row.children.map((cell) => inline(cell.children).trim()).join(' | '))
          .join('\n');
      case 'thematicBreak':
        return '* * *';
      case 'html':
        if (node.data?.shellPlain) return blocks(node.data.shellPlain, depth);
        return node.data?.shellText ?? node.value.replace(/<[^>]*>/g, '').trim();
      case 'footnoteDefinition':
      case 'definition':
      case 'yaml':
        return '';
      default:
        return 'children' in node ? inline(node.children).trim() : '';
    }
  };

  const body = blocks(tree.children, 0);
  // Notes in the order their references first appear.
  const notes = [...numbers.keys()].flatMap((identifier, i) => {
    const definition = definitions.get(identifier);
    if (definition === undefined) return [];
    return [`${String(i + 1)}. ${blocks(definition.children, 1)}`];
  });
  return notes.length === 0 ? body : `${body}\n\n## Notes\n\n${notes.join('\n')}`;
}
