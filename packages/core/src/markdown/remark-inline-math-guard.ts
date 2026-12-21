// remarkInlineMathGuard (Build tab, Markdown pipeline, remark step 2). An inline formula turns back
// into its source text unless the character after the opening `$` is not a space, the one before
// the closing `$` is not a space, and the one after the closing `$` is not a digit. So
// `$5 and $10` stays prose (§7.3).
import type { Root } from 'mdast';
import type { Parent } from 'unist';
import { visit } from 'unist-util-visit';
import { sourceText, type Positioned, type VFileLike } from './shared.js';

export function remarkInlineMathGuard() {
  return (tree: Root, file: VFileLike): void => {
    const source = sourceText(file);
    visit(tree, (node, index, parent: Parent | undefined) => {
      if (node.type !== 'inlineMath' || parent === undefined || index === undefined) return;
      const start = (node as Positioned).position?.start.offset;
      const end = (node as Positioned).position?.end.offset;
      if (start === undefined || end === undefined) return;
      const raw = source.slice(start, end);
      if (keepsMath(raw, source.charAt(end))) return;
      parent.children.splice(index, 1, { type: 'text', value: raw } as Root['children'][number]);
    });
  };
}

/** `raw` is the formula with its dollar signs, as written; `next` is the character after it. */
export function keepsMath(raw: string, next: string): boolean {
  const open = /^\$+/.exec(raw)?.[0].length ?? 1;
  const close = /\$+$/.exec(raw)?.[0].length ?? 1;
  const afterOpen = raw.charAt(open);
  const beforeClose = raw.charAt(raw.length - close - 1);
  return !/\s/.test(afterOpen) && !/\s/.test(beforeClose) && !/[0-9]/.test(next);
}
