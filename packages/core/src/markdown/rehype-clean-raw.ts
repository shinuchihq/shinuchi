// rehypeCleanRaw (Build tab, Markdown pipeline, web rehype step 2). Removes script, style, base,
// link, meta, object and embed elements, every on… attribute, and javascript: or vbscript: URLs.
// An iframe stays only when its origin is in features.frameOrigins, and gains loading="lazy"; any
// other becomes a paragraph with a link to its src. Each removal logs a warning with its line.
// The CSP would block all of these anyway; removing them keeps the page honest.
import type { Element, ElementContent, Root } from 'hast';
import type { Parent } from 'unist';
import { visit, SKIP } from 'unist-util-visit';
import { lineOf, warn, type VFileLike } from './shared.js';

const REMOVED = new Set(['script', 'style', 'base', 'link', 'meta', 'object', 'embed']);

/** `a <script>` or `an <iframe>`, for the warnings writers read. */
const withArticle = (tag: string): string => `${/^[aeiou]/.test(tag) ? 'an' : 'a'} <${tag}>`;
const URL_PROPERTIES = [
  'href',
  'src',
  'action',
  'formAction',
  'poster',
  'cite',
  'background',
  'xLinkHref',
  'data',
];

export interface CleanRawOptions {
  frameOrigins: readonly string[];
}

export function rehypeCleanRaw(options: CleanRawOptions) {
  const allowed = new Set(options.frameOrigins);
  return (tree: Root, file: VFileLike): void => {
    visit(tree, 'element', (node: Element, index, parent: Parent | undefined) => {
      if (parent === undefined || index === undefined) return;
      const line = lineOf(node);

      if (REMOVED.has(node.tagName)) {
        parent.children.splice(index, 1);
        warn(
          file,
          line,
          `${withArticle(node.tagName)} in the HTML is removed, because published pages don't run or load it`,
        );
        return [SKIP, index];
      }

      for (const name of Object.keys(node.properties)) {
        if (/^on/i.test(name)) {
          Reflect.deleteProperty(node.properties, name);
          warn(
            file,
            line,
            `the ${name.toLowerCase()} attribute on ${withArticle(node.tagName)} is removed, because published pages don't run scripts`,
          );
        }
      }
      for (const name of URL_PROPERTIES) {
        const value = node.properties[name];
        if (typeof value === 'string' && isScriptUrl(value)) {
          Reflect.deleteProperty(node.properties, name);
          warn(
            file,
            line,
            `the javascript: address in ${name} on ${withArticle(node.tagName)} is removed, because published pages don't run scripts`,
          );
        }
      }

      if (node.tagName === 'iframe') {
        const src = typeof node.properties.src === 'string' ? node.properties.src : '';
        const origin = originOf(src);
        if (origin !== null && allowed.has(origin)) {
          node.properties.loading = 'lazy';
          return;
        }
        const replacement: ElementContent[] =
          src === ''
            ? []
            : [
                {
                  type: 'element',
                  tagName: 'p',
                  properties: {},
                  children: [
                    {
                      type: 'element',
                      tagName: 'a',
                      properties: { href: src },
                      children: [{ type: 'text', value: src }],
                    },
                  ],
                },
              ];
        parent.children.splice(index, 1, ...replacement);
        warn(
          file,
          line,
          src === ''
            ? 'a frame with no address is removed'
            : origin === null
              ? `the frame from ${src} shows as a link, because its address isn't a web address`
              : `the frame from ${origin} shows as a link; to show the frame itself, add ${origin} under Site settings → Features → Allowed embeds`,
        );
        return [SKIP, index + replacement.length];
      }
      return undefined;
    });
  };
}

/** Browsers ignore ASCII whitespace and control characters inside a URL's scheme. */
export function isScriptUrl(value: string): boolean {
  const compact = Array.from(value)
    .filter((char) => char.charCodeAt(0) > 0x20)
    .join('')
    .toLowerCase();
  return compact.startsWith('javascript:') || compact.startsWith('vbscript:');
}

function originOf(src: string): string | null {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}
