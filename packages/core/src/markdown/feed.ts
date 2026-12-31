// The feed stage (Build tab, Markdown pipeline): the remark stage, then raw HTML, rehypeCleanRaw,
// KaTeX as MathML only (feed readers drop KaTeX's CSS), and rehypeFeedBlocks. It runs through Astro's
// own processor, so GFM and SmartyPants match the web pages, but without Shiki: code blocks stay plain
// pre and code. It runs in astro:build:done, on core's side.
import { type createMarkdownProcessor, unified } from '@astrojs/markdown-remark';

type MarkdownRenderer = Awaited<ReturnType<typeof createMarkdownProcessor>>;
import type { Element, ElementContent, Root } from 'hast';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import { visit } from 'unist-util-visit';
import type { ChartOutput } from './remark-blocks.js';
import { remarkStage } from './pipeline.js';
import { rehypeCleanRaw } from './rehype-clean-raw.js';

/** An image's 960 px variant, absolute, keyed by the src written in the Markdown. */
export type FeedImages = Record<string, { url: string; width: number; height: number }>;

export interface FeedBlocksOptions extends ChartOutput {
  /** The post's absolute URL, which relative links resolve against. */
  postUrl: string;
  images: FeedImages;
}

const text = (value: string): ElementContent => ({ type: 'text', value });
const el = (
  tagName: string,
  properties: Element['properties'],
  children: ElementContent[] = [],
): Element => ({ type: 'element', tagName, properties, children });

/**
 * Images become the absolute URL of their 960 px variant with width, height and alt; figures become
 * figure and figcaption; embeds a plain link; callouts a plain quote whose first line is the title in
 * bold; every relative link an absolute URL.
 */
function rehypeFeedBlocks(options: FeedBlocksOptions) {
  const absolute = (href: string) => {
    try {
      return new URL(href, options.postUrl).href;
    } catch {
      return href;
    }
  };
  const image = (src: string, alt: string): Element => {
    const known = options.images[src];
    return el('img', {
      src: known?.url ?? absolute(src),
      ...(known ? { width: known.width, height: known.height } : {}),
      alt,
    });
  };
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (parent === undefined || index === undefined) return;
      const p = node.properties;
      const str = (key: string) => (typeof p[key] === 'string' ? p[key] : '');
      let replacement: Element | null = null;
      if (node.tagName === 'shell-img') replacement = image(str('src'), str('alt'));
      else if (node.tagName === 'shell-figure') {
        const caption = str('dataCaption');
        replacement = el('figure', {}, [
          image(str('src'), str('alt')),
          ...(caption ? [el('figcaption', {}, [text(caption)])] : []),
        ]);
      } else if (node.tagName === 'shell-embed') {
        const url = str('dataUrl');
        replacement = el('p', {}, [el('a', { href: url }, [text(url)])]);
      } else if (node.tagName === 'shell-callout') {
        replacement = el('blockquote', {}, [
          el('p', {}, [el('strong', {}, [text(str('dataTitle'))])]),
          ...node.children,
        ]);
      } else if (node.tagName === 'a' && typeof p.href === 'string') {
        // Same-page links stay relative for footnotes; a contents list's links name the post.
        if (!p.href.startsWith('#') || 'dataShellAbsolute' in p) p.href = absolute(p.href);
        Reflect.deleteProperty(p, 'dataShellAbsolute');
      }
      if (replacement !== null) parent.children[index] = replacement;
    });
  };
}

const processors = new Map<boolean, Promise<MarkdownRenderer>>();

/** The feed stage's processor; the image map and post URL arrive per post through file data. */
function feedProcessor(math: boolean): Promise<MarkdownRenderer> {
  let processor = processors.get(math);
  if (processor === undefined) {
    processor = unified({
      remarkPlugins: remarkStage({ math }, 'feed'),
      rehypePlugins: [
        rehypeRaw,
        [rehypeCleanRaw, { frameOrigins: [] }],
        ...(math
          ? [[rehypeKatex, { output: 'mathml', throwOnError: false, strict: 'ignore' }]]
          : []),
        // Astro's processor passes only the front matter through to plugins, so the per-post
        // options travel in it.
        () =>
          (
            tree: Root,
            file: { data: { astro?: { frontmatter?: { shellFeed?: FeedBlocksOptions } } } },
          ) => {
            const options = file.data.astro?.frontmatter?.shellFeed;
            if (options) rehypeFeedBlocks(options)(tree);
          },
      ] as never,
    }).createRenderer({ syntaxHighlight: false });
    processors.set(math, processor);
  }
  return processor;
}

/** A post's body as feed HTML. With no allowed frame origins, every iframe becomes a link. */
export async function feedHtml(
  markdown: string,
  options: FeedBlocksOptions & { math: boolean },
): Promise<string> {
  const processor = await feedProcessor(options.math);
  const result = await processor.render(markdown, {
    frontmatter: { shellFeed: options },
  });
  return result.code;
}
