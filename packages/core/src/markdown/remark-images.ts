// remarkImages (Build tab, Markdown pipeline, remark step 6). Every image becomes a `shell-img`
// element with src, alt, title and its source line, so Astro's own image handling never sees it.
// A top-level paragraph holding one image and nothing else becomes a `shell-figure` element, with
// the title as its caption. ProseBody resolves both at render time (Build tab, Body rendering).
import type { Definition, Image, ImageReference, Root, RootContent } from 'mdast';
import type { Parent } from 'unist';
import { visit } from 'unist-util-visit';
import { lineOf } from './shared.js';

interface ImageFacts {
  src: string;
  alt: string;
  title: string | null;
  line: number | null;
}

export function remarkImages() {
  return (tree: Root): void => {
    const definitions = new Map<string, Definition>();
    visit(tree, 'definition', (node) => {
      definitions.set(node.identifier.toLowerCase(), node);
    });

    const factsOf = (node: Image | ImageReference): ImageFacts | null => {
      if (node.type === 'image') {
        return {
          src: node.url,
          alt: node.alt ?? '',
          title: node.title ?? null,
          line: lineOf(node),
        };
      }
      const definition = definitions.get(node.identifier.toLowerCase());
      if (!definition) return null;
      return {
        src: definition.url,
        alt: node.alt ?? '',
        title: definition.title ?? null,
        line: lineOf(node),
      };
    };

    // Figures first: a top-level paragraph holding one image and nothing else.
    tree.children = tree.children.map((node): RootContent => {
      if (node.type !== 'paragraph') return node;
      const content = node.children.filter(
        (child) => !(child.type === 'text' && child.value.trim() === ''),
      );
      const only = content[0];
      if (content.length !== 1 || (only?.type !== 'image' && only?.type !== 'imageReference'))
        return node;
      const facts = factsOf(only);
      if (!facts) return node;
      return {
        type: 'shellFigure',
        data: {
          hName: 'shell-figure',
          hProperties: {
            src: facts.src,
            alt: facts.alt,
            ...(facts.title === null ? {} : { dataCaption: facts.title }),
            dataLine: facts.line,
          },
        },
        ...(node.position ? { position: node.position } : {}),
      } as unknown as RootContent;
    });

    // Then every other image, wherever it sits.
    visit(tree, (node, index, parent: Parent | undefined) => {
      if (
        (node.type !== 'image' && node.type !== 'imageReference') ||
        parent === undefined ||
        index === undefined
      ) {
        return;
      }
      const facts = factsOf(node);
      if (!facts) return;
      parent.children[index] = {
        type: 'shellImage',
        data: {
          hName: 'shell-img',
          hProperties: {
            src: facts.src,
            alt: facts.alt,
            ...(facts.title === null ? {} : { title: facts.title }),
            dataLine: facts.line,
          },
        },
        ...(node.position ? { position: node.position } : {}),
      };
    });
  };
}
