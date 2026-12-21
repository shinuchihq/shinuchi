// remarkHeadingLevels (Build tab, Markdown pipeline, remark step 3): the page title is the only h1,
// so `#` becomes `##`, and `#####` and `######` become `####`.
import type { Root } from 'mdast';
import { visit } from 'unist-util-visit';

export function remarkHeadingLevels() {
  return (tree: Root): void => {
    visit(tree, 'heading', (node) => {
      if (node.depth === 1) node.depth = 2;
      else if (node.depth > 4) node.depth = 4;
    });
  };
}
