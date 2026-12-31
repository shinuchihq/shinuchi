// CP-0007, phase 3: the contents block. remarkBlocks leaves a placeholder where the fence was;
// remarkContents, after every block is drawn, gives each heading of such a post its id and fills
// each placeholder with links to them. Astro keeps an id a heading already has
// (rehypeHeadingIds in @astrojs/markdown-remark), so the page, the email and the feed all use these
// ids, and no step has to guess the suffixes Astro would give repeated headings.
// Browser-safe: the preview worker uses it too.
import Slugger from 'github-slugger';
import type { Heading, Root, RootContent } from 'mdast';
import type { Parent } from 'unist';
import { visit } from 'unist-util-visit';
import { blockSettings } from './block-kinds.js';
import { warn, type VFileLike } from './shared.js';

export interface ContentsBlock {
  kind: 'contents';
  /** The deepest heading level listed. Post bodies hold h2 to h4 (remarkHeadingLevels). */
  depth: 2 | 3 | 4;
}

export const CONTENTS_DEPTH = 3;

export function readContents(source: string): ContentsBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  if (Object.keys(raw).some((key) => key !== 'depth')) return null;
  const depth = raw.depth === undefined ? String(CONTENTS_DEPTH) : raw.depth;
  if (depth !== '2' && depth !== '3' && depth !== '4') return null;
  return { kind: 'contents', depth: Number(depth) as 2 | 3 | 4 };
}

export const CONTENTS_UNAVAILABLE = {
  notice: 'This contents list is unavailable.',
  warning:
    'This contents list could not be drawn. Leave its settings empty, or set depth to 2, 3 or 4.',
};

const EMPTY_WARNING =
  'This contents list has no headings to link to, so it is left out. Add headings, or remove the list.';

/** The node remarkBlocks puts where a contents fence was. */
export interface ContentsPlaceholder {
  type: 'shellContents';
  data: { depth: 2 | 3 | 4; line: number | null };
}

export const contentsPlaceholder = (
  block: ContentsBlock,
  line: number | null,
): ContentsPlaceholder => ({
  type: 'shellContents',
  data: { depth: block.depth, line },
});

/** Marks a heading the contents leaves out, such as one inside a closed details answer. */
export const unlisted = (heading: Heading): void => {
  (heading.data ??= {}).shellUnlisted = true;
};

declare module 'mdast' {
  interface HeadingData {
    shellUnlisted?: boolean;
  }
}

/** A heading's text as readers see it: link markup and footnote marks left out. */
function headingText(node: { type: string; value?: unknown; children?: unknown[] }): string {
  if (node.type === 'footnoteReference' || node.type === 'html') return '';
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? [])
    .map((child) => headingText(child as { type: string; value?: unknown; children?: unknown[] }))
    .join('');
}

interface Entry {
  depth: number;
  id: string;
  text: string;
}

type Node = RootContent;

/** Entries as a list nested by level; a skipped level nests one step, never leaving a gap. */
function nest(entries: Entry[], link: (entry: Entry) => Node): Node {
  const list = (): Node & { children: Node[] } =>
    ({ type: 'list', ordered: false, spread: false, children: [] }) as unknown as Node & {
      children: Node[];
    };
  const root = list();
  const stack: { depth: number; item: Node & { children: Node[] } }[] = [];
  for (const entry of entries) {
    while (stack.length > 0 && (stack.at(-1)?.depth ?? 0) >= entry.depth) stack.pop();
    const parent = stack.at(-1);
    let target = root;
    if (parent !== undefined) {
      const last = parent.item.children.at(-1);
      if (last?.type === 'list') target = last;
      else {
        target = list();
        parent.item.children.push(target);
      }
    }
    const item = {
      type: 'listItem',
      spread: false,
      children: [{ type: 'paragraph', children: [link(entry)] }],
    } as unknown as Node & { children: Node[] };
    target.children.push(item);
    stack.push({ depth: entry.depth, item });
  }
  return root;
}

export function remarkContents(channel: 'web' | 'feed' | 'email') {
  return () =>
    (tree: Root, file: VFileLike): void => {
      const places: { parent: Parent; node: ContentsPlaceholder }[] = [];
      visit(tree, (node, _index, parent) => {
        if (node.type === ('shellContents' as never) && parent)
          places.push({ parent, node: node as unknown as ContentsPlaceholder });
      });
      if (places.length === 0) return;

      // Ids for every heading, in page order, as Astro would give them: one slugger per page.
      const slugger = new Slugger();
      const entries: Entry[] = [];
      visit(tree, 'heading', (heading) => {
        const text = headingText(heading).replace(/\s+/g, ' ').trim();
        // hProperties is mdast-util-to-hast's field (https://github.com/syntax-tree/mdast-util-to-hast).
        const data = (heading.data ??= {}) as {
          hProperties?: Record<string, unknown>;
          shellUnlisted?: boolean;
        };
        const props = (data.hProperties ??= {});
        const id = typeof props.id === 'string' ? props.id : slugger.slug(text);
        props.id = id;
        if (text !== '' && id !== '' && data.shellUnlisted !== true)
          entries.push({ depth: heading.depth, id, text });
      });

      for (const { parent, node } of places) {
        const index = parent.children.indexOf(node);
        const shown = entries.filter((entry) => entry.depth <= node.data.depth);
        if (shown.length === 0) {
          warn(file, node.data.line, EMPTY_WARNING);
          parent.children.splice(index, 1);
          continue;
        }
        const link = (entry: Entry): Node =>
          ({
            type: 'link',
            url: '#' + entry.id,
            children: [{ type: 'text', value: entry.text }],
            // The feed keeps same-page links relative for its footnotes; these name the post.
            ...(channel === 'feed' ? { data: { hProperties: { dataShellAbsolute: '' } } } : {}),
          }) as unknown as Node;
        const list = nest(shown, link);
        const title = 'Contents';
        const drawn: Node =
          channel === 'web'
            ? ({
                type: 'shellBlockPart',
                data: {
                  hName: 'nav',
                  hProperties: {
                    className: ['shell-block', 'shell-block-contents'],
                    ariaLabel: title,
                  },
                },
                children: [
                  {
                    type: 'paragraph',
                    data: { hProperties: { className: ['shell-contents-title'] } },
                    children: [{ type: 'text', value: title }],
                  },
                  list,
                ],
              } as unknown as Node)
            : list;
        const nodes =
          channel === 'web'
            ? [drawn]
            : [
                {
                  type: 'paragraph',
                  children: [{ type: 'strong', children: [{ type: 'text', value: title }] }],
                } as unknown as Node,
                drawn,
              ];
        parent.children.splice(index, 1, ...(nodes as never[]));
      }
    };
}
