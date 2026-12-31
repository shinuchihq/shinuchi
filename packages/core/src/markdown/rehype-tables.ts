// rehypeTables, rehypeTaskLists, rehypeBareLinks and rehypeFootnoteTitle (Build tab, Markdown
// pipeline, web rehype steps 4 to 7).
import type { Element, Root } from 'hast';
import type { Parent } from 'unist';
import { visit, SKIP } from 'unist-util-visit';

/** Wraps each table so a wide one scrolls inside itself and keyboards can reach it. */
export function rehypeTables() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element, index, parent: Parent | undefined) => {
      if (node.tagName !== 'table' || parent === undefined || index === undefined) return undefined;
      const wrapper: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['shell-table'], role: 'region', ariaLabel: 'Table', tabIndex: 0 },
        children: [node],
      };
      parent.children[index] = wrapper;
      return [SKIP, index + 1];
    });
  };
}

/**
 * Gives each task-list checkbox a name that says whether it is done. GFM's are disabled; a menu
 * block's filters are live controls with labels of their own (CP-0007), so they keep those.
 */
export function rehypeTaskLists() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'input' || node.properties.type !== 'checkbox') return;
      if (node.properties.disabled !== true) return;
      node.properties.ariaLabel = node.properties.checked === true ? 'Done' : 'Not done';
    });
  };
}

/**
 * Marks a link whose text is its own address, as GFM's autolinks are, with the internal class
 * shell-bare-link, so the print stylesheet doesn't print the address a second time after it.
 */
export function rehypeBareLinks() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      const href = node.properties.href;
      if (node.tagName !== 'a' || typeof href !== 'string' || node.children.length !== 1) return;
      const only = node.children[0];
      if (only?.type !== 'text') return;
      const text = only.value.trim();
      if (![text, `http://${text}`, `https://${text}`, `mailto:${text}`].includes(href)) return;
      const classes = Array.isArray(node.properties.className) ? node.properties.className : [];
      node.properties.className = [...classes, 'shell-bare-link'];
    });
  };
}

/**
 * Shows the footnotes' heading, which the Markdown step writes for screen readers only, as a small
 * label: its sr-only class gives way to the internal class shell-footnotes-title (prose.css).
 */
export function rehypeFootnoteTitle() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'h2' && node.properties.id === 'footnote-label') {
        node.properties.className = ['shell-footnotes-title'];
      }
    });
  };
}
