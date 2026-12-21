// A Substack post's HTML to Markdown in the canonical spelling (§7.3; Tooling and release tab, The
// Substack importer): rehype-parse, then the Substack steps below on the HTML tree, then
// rehype-remark and remark-stringify. The canonical spelling is what T-CMS-1's fixture holds:
// _emphasis_, **strong**, *** for a break, - bullets with four-space nesting, bare autolinks,
// > [!NOTE] callouts and $$ math.
//
// The Substack steps work from the markup Substack's editor writes, as seen in public posts in
// November 2026: captioned images (Image2ToDOM), footnotes (FootnoteAnchorToDOM, FootnoteToDOM),
// subscribe widgets and buttons, embedded posts, YouTube and Vimeo frames, pull quotes, callout
// blocks, LaTeX blocks (LatexBlockToDOM, whose data-attrs keep the expression) and mentions.
import type { Element, ElementContent, Root as HastRoot, RootContent, Text } from 'hast';
import type { Blockquote, Link, List, Nodes as MdastNodes, Parents as MdastParents } from 'mdast';
import rehypeParse from 'rehype-parse';
import rehypeRemark from 'rehype-remark';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

/** An image the post shows, in document order; `src` is the full-size original. */
export interface FoundImage {
  src: string;
  alt: string;
}

export interface ConvertContext {
  /**
   * Where each image ended up: `./image-1.webp`, or its original address when the download failed.
   * null leaves the address out, for one that may grant access, and the image becomes a placeholder
   * with its description.
   */
  imagePath: (src: string) => string | null;
  /** The publication's address, such as https://example.substack.com, when it is known. */
  publication: string | null;
  /** Substack slugs that this import brings over, so links between them become site links. */
  slugs: ReadonlyMap<string, string>;
  /** The post's original address, for parts that can't come along. */
  original: string | null;
}

export interface Converted {
  markdown: string;
  /** The post's headings, in order, as their text reads on the page. */
  headings: string[];
  /** What the importer changed or left out, by kind, such as "Substack video": 2. */
  notes: Map<string, number>;
}

const isElement = (node: unknown): node is Element =>
  typeof node === 'object' && node !== null && (node as { type?: unknown }).type === 'element';

const classes = (node: Element): string[] => {
  const value = node.properties.className;
  return Array.isArray(value) ? value.map(String) : [];
};
const hasClass = (node: Element, name: string) => classes(node).includes(name);
const component = (node: Element) => String(node.properties.dataComponentName ?? '');

/** The JSON Substack keeps in data-attrs, or an empty object. */
export function attrs(node: Element): Record<string, unknown> {
  const raw = node.properties.dataAttrs;
  if (typeof raw !== 'string') return {};
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function textOf(node: ElementContent | RootContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') return node.children.map(textOf).join('');
  return '';
}

function find(node: Element, test: (el: Element) => boolean): Element | undefined {
  for (const child of node.children) {
    if (!isElement(child)) continue;
    if (test(child)) return child;
    const deeper = find(child, test);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

const el = (
  tagName: string,
  properties: Element['properties'],
  children: ElementContent[] = [],
): Element => ({ type: 'element', tagName, properties, children });
const text = (value: string): Text => ({ type: 'text', value });
/** What stands in for an image whose address is left out: its description, to upload it again. */
const placeholder = (alt: string): Element =>
  el('span', {}, [
    text(alt.trim() === '' ? '[Image to upload again]' : `[Image to upload again: ${alt.trim()}]`),
  ]);
const paragraphLink = (url: string, label: string) =>
  el('p', {}, [el('a', { href: url }, [text(label)])]);

/** The image's full-size original: Substack's data-attrs keep it, beside a resized CDN copy. */
function imageSource(img: Element): string {
  return str(attrs(img).src) || str(img.properties.src);
}

/**
 * Every image a post shows, in the order the converter meets them: the conversion runs once with
 * each address kept as it is, so an image inside an embed or widget it drops or turns into a link
 * is never downloaded.
 */
export function findImages(html: string): FoundImage[] {
  const tree = unified().use(rehypeParse, { fragment: true }).parse(html);
  substackSteps(
    tree,
    { imagePath: (src) => src, publication: null, slugs: new Map(), original: null },
    new Map(),
  );
  const found: FoundImage[] = [];
  const walk = (node: HastRoot | Element) => {
    for (const child of node.children) {
      if (!isElement(child)) continue;
      const src = str(child.properties.src);
      if (child.tagName === 'img' && /^https?:/.test(src))
        found.push({ src, alt: str(child.properties.alt) });
      walk(child);
    }
  };
  walk(tree);
  return found;
}

/** Buttons and widgets that only make sense on Substack: subscribe, share, comment, the app. */
const SUBSTACK_ONLY =
  /\/subscribe\b|%%[a-z_]+%%|[?&]action=share|\/account\b|\/comments?\b|\/app\b/i;

const DROPPED_COMPONENTS = new Set([
  'SubscribeWidgetToDOM',
  'InstallSubstackAppToDOM',
  'CommentPlaceholder',
  'ShareButton',
  'PaywallToDOM',
]);

const INLINE = new Set(['em', 'i', 'strong', 'b', 's', 'del', 'strike', 'a', 'u', 'mark', 'span']);

/**
 * Substack often keeps a space inside the formatting, as in <strong>9: </strong>The. Markdown can't
 * close emphasis after a space, so the serializer would fall back to character references such as
 * &#x20;; the space moves outside instead, and formatting left empty goes.
 */
function hoistWhitespace(parent: HastRoot | Element): void {
  const children = parent.children as (ElementContent | RootContent)[];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (!isElement(child)) continue;
    hoistWhitespace(child);
    if (!INLINE.has(child.tagName)) continue;
    let before = '';
    let after = '';
    const first = child.children[0];
    if (first?.type === 'text') {
      before = /^\s+/.exec(first.value)?.[0] ?? '';
      first.value = first.value.slice(before.length);
    }
    const last = child.children.at(-1);
    if (last?.type === 'text') {
      after = /\s+$/.exec(last.value)?.[0] ?? '';
      last.value = last.value.slice(0, last.value.length - after.length);
    }
    const empty = child.children.every((c) => c.type === 'text' && c.value === '');
    const around: (ElementContent | RootContent)[] = [
      ...(before === '' ? [] : [text(before)]),
      ...(empty && child.tagName !== 'a' ? [] : [child]),
      ...(after === '' ? [] : [text(after)]),
    ];
    children.splice(i, 1, ...around);
    i += around.length - 1;
  }
}

function substackSteps(tree: HastRoot, ctx: ConvertContext, notes: Map<string, number>): void {
  const note = (kind: string) => notes.set(kind, (notes.get(kind) ?? 0) + 1);
  const ownPost = (href: string): string | null => {
    if (ctx.publication === null) return null;
    const match = /^(https?:\/\/[^/]+)\/p\/([^/?#]+)\/?(?:[?#].*)?$/.exec(href);
    if (match === null || match[1] !== ctx.publication) return null;
    const folder = ctx.slugs.get(match[2] ?? '');
    return folder === undefined ? null : `/${folder}/`;
  };

  // The smallest heading level the post uses becomes ##, the next ### and the rest ####.
  const levels = new Set<number>();
  const collect = (node: HastRoot | Element) => {
    for (const child of node.children) {
      if (!isElement(child)) continue;
      const level = /^h([1-6])$/.exec(child.tagName)?.[1];
      if (level !== undefined) levels.add(Number(level));
      collect(child);
    }
  };
  collect(tree);
  const order = [...levels].sort();
  const headingFor = (level: number) => `h${String(Math.min(4, 2 + order.indexOf(level)))}`;

  const image = (img: Element, caption: string): Element => {
    const alt = str(attrs(img).alt) || str(img.properties.alt);
    const src = ctx.imagePath(imageSource(img));
    return el('p', {}, [
      src === null
        ? placeholder(alt)
        : el('img', {
            src,
            alt,
            ...(caption.trim() === '' ? {} : { title: caption.trim().replace(/\s+/g, ' ') }),
          }),
    ]);
  };

  /** The replacement for one node: nothing, one node, or several. */
  const replace = (node: Element): ElementContent[] | null => {
    const name = component(node);
    const data = attrs(node);
    if (
      hasClass(node, 'captioned-image-container') ||
      (node.tagName === 'figure' && find(node, (e) => e.tagName === 'img'))
    ) {
      const img = find(node, (e) => e.tagName === 'img');
      if (img === undefined) return [];
      const caption = find(node, (e) => e.tagName === 'figcaption');
      return [image(img, caption === undefined ? '' : textOf(caption))];
    }
    if (hasClass(node, 'image-gallery-embed')) {
      const gallery = data.gallery as { images?: { src?: unknown }[] } | undefined;
      return (gallery?.images ?? []).flatMap((entry) =>
        str(entry.src) ? [image(el('img', { src: str(entry.src), alt: '' }), '')] : [],
      );
    }
    if (hasClass(node, 'footnote-anchor') || name === 'FootnoteAnchorToDOM') {
      return [el('shell-fn-ref', { identifier: textOf(node).trim() })];
    }
    if ((node.tagName === 'div' && hasClass(node, 'footnote')) || name === 'FootnoteToDOM') {
      const number = find(node, (e) => hasClass(e, 'footnote-number'));
      const content = find(node, (e) => hasClass(e, 'footnote-content'));
      return [
        el(
          'shell-fn-def',
          { identifier: number === undefined ? '' : textOf(number).trim() },
          content?.children ?? [],
        ),
      ];
    }
    if (
      DROPPED_COMPONENTS.has(name) ||
      hasClass(node, 'subscription-widget-wrap-editor') ||
      hasClass(node, 'subscription-widget-wrap') ||
      hasClass(node, 'subscription-widget')
    ) {
      note('Substack subscribe widget, removed');
      return [];
    }
    if (hasClass(node, 'button-wrapper') || name === 'ButtonCreateButton') {
      const link = find(node, (e) => e.tagName === 'a');
      const url = str(data.url) || str(link?.properties.href);
      const label = str(data.text) || (link === undefined ? '' : textOf(link)).trim();
      if (url === '' || SUBSTACK_ONLY.test(url)) {
        note('Substack button, removed');
        return [];
      }
      return [paragraphLink(url, label || url)];
    }
    if (hasClass(node, 'youtube-wrap') || name === 'Youtube2ToDOM') {
      const id = str(data.videoId);
      if (id === '') return [];
      const url = `https://www.youtube.com/watch?v=${id}`;
      return [paragraphLink(url, url)];
    }
    if (hasClass(node, 'vimeo-wrap') || name === 'VimeoToDOM') {
      const id = str(data.videoId);
      if (id === '') return [];
      const url = `https://vimeo.com/${id}`;
      return [paragraphLink(url, url)];
    }
    if (hasClass(node, 'embedded-post-wrap') || name === 'EmbeddedPostToDOM') {
      const url = str(data.url);
      if (url === '') return [];
      return [paragraphLink(ownPost(url) ?? url, str(data.title) || url)];
    }
    if (hasClass(node, 'tweet') || name === 'Twitter2ToDOM') {
      const url = str(data.url);
      note('Embedded post from another site, as a link');
      return url === '' ? [] : [paragraphLink(url, url)];
    }
    if (hasClass(node, 'pullquote')) return [el('blockquote', {}, node.children)];
    if (hasClass(node, 'callout-block')) return [el('shell-callout', {}, node.children)];
    if (hasClass(node, 'latex-rendered') || name === 'LatexBlockToDOM') {
      const expression = str(data.persistentExpression) || str(data.expression);
      return expression.trim() === '' ? [] : [el('shell-math', { value: expression.trim() })];
    }
    if (hasClass(node, 'mention-wrap') || name === 'MentionToDOM') {
      return [text(str(data.name) || textOf(node))];
    }
    if (
      hasClass(node, 'native-video-embed') ||
      hasClass(node, 'native-audio-embed') ||
      name === 'VideoPlaceholder' ||
      name === 'AudioPlaceholder'
    ) {
      note('Substack-hosted video or audio, as a link to the original post');
      const kind =
        hasClass(node, 'native-audio-embed') || name === 'AudioPlaceholder' ? 'audio' : 'video';
      return ctx.original === null
        ? []
        : [paragraphLink(ctx.original, `The ${kind} is on the original post`)];
    }
    if (node.tagName === 'iframe') {
      const src = str(node.properties.src);
      note('Embedded frame, as a link');
      return src === '' ? [] : [paragraphLink(src, src)];
    }
    if (['button', 'form', 'input', 'svg', 'script', 'style', 'source'].includes(node.tagName))
      return [];
    if (name !== '' && node.tagName === 'div') {
      const url = str(data.url);
      note(`Substack block "${name}", ${url === '' ? 'removed' : 'as a link'}`);
      return url === '' ? [] : [paragraphLink(url, str(data.title) || url)];
    }
    return null;
  };

  const walk = (node: HastRoot | Element) => {
    const next: (ElementContent | RootContent)[] = [];
    for (const child of node.children) {
      if (!isElement(child)) {
        next.push(child);
        continue;
      }
      const replaced = replace(child);
      if (replaced !== null) {
        for (const item of replaced) {
          if (isElement(item)) walk(item);
          next.push(item);
        }
        continue;
      }
      const level = /^h([1-6])$/.exec(child.tagName)?.[1];
      if (level !== undefined) {
        child.tagName = headingFor(Number(level));
        // Substack's editor leaves non-breaking spaces between words, which a heading's id drops.
        spaceOut(child);
      }
      if (child.tagName === 'img') {
        const title = str(child.properties.title);
        const alt = str(attrs(child).alt) || str(child.properties.alt);
        const src = ctx.imagePath(imageSource(child));
        if (src === null) Object.assign(child, placeholder(alt));
        else child.properties = { src, alt, ...(title === '' ? {} : { title }) };
      }
      if (child.tagName === 'a' && typeof child.properties.href === 'string') {
        child.properties = { href: ownPost(child.properties.href) ?? child.properties.href };
      }
      if (child.tagName === 'picture') {
        walk(child);
        next.push(...child.children.filter(isElement));
        continue;
      }
      walk(child);
      next.push(child);
    }
    node.children = next;
  };
  walk(tree);
}

function spaceOut(node: Element): void {
  for (const child of node.children) {
    if (child.type === 'text') child.value = child.value.replace(/\u00a0/g, ' ');
    else if (isElement(child)) spaceOut(child);
  }
}

/** A heading's text as Astro reads it for its id: every text and code value inside it. */
function headingText(node: { value?: unknown; children?: unknown[] }): string {
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? []).map((c) => headingText(c as typeof node)).join('');
}

// hast to mdast: the placeholder elements the steps above leave.
const toMdastHandlers = {
  'shell-fn-ref': (_state: unknown, node: Element) => {
    const id = str(node.properties.identifier);
    return id === '' ? undefined : { type: 'footnoteReference', identifier: id, label: id };
  },
  'shell-fn-def': (
    state: { all: (n: Element) => MdastNodes[]; toFlow: (n: MdastNodes[]) => MdastNodes[] },
    node: Element,
  ) => {
    const id = str(node.properties.identifier);
    if (id === '') return undefined;
    return {
      type: 'footnoteDefinition',
      identifier: id,
      label: id,
      children: state.toFlow(state.all(node)),
    };
  },
  'shell-math': (_state: unknown, node: Element) => ({
    type: 'math',
    value: str(node.properties.value),
  }),
  'shell-callout': (
    state: { all: (n: Element) => MdastNodes[]; toFlow: (n: MdastNodes[]) => MdastNodes[] },
    node: Element,
  ) => ({
    type: 'blockquote',
    data: { callout: 'NOTE' },
    children: state.toFlow(state.all(node)),
  }),
};

// mdast to Markdown: the canonical spellings remark-stringify has no option for.
interface StringifyState {
  enter: (name: string) => () => void;
  containerFlow: (node: MdastParents, info: unknown) => string;
  safe: (value: string, config: { before: string; after: string }) => string;
  containerPhrasing: (node: MdastParents, info: unknown) => string;
}

/**
 * `- item`, with nested content four spaces in, as Sveltia writes lists. Substack wraps every item
 * in a paragraph, which reads as a loose list; a list is loose here only when an item holds more
 * than one block besides a nested list.
 */
function list(node: List, _parent: unknown, state: StringifyState, info: unknown): string {
  const loose = node.children.some(
    (item) => item.children.filter((child) => child.type !== 'list').length > 1,
  );
  node.spread = loose;
  for (const item of node.children) item.spread = loose;
  const exit = state.enter('list');
  const items = node.children.map((item, index) => {
    const marker = node.ordered === true ? `${String((node.start ?? 1) + index)}.` : '-';
    const exitItem = state.enter('listItem');
    const value = state.containerFlow(item, info);
    exitItem();
    return value
      .split('\n')
      .map((line, i) => (i === 0 ? `${marker} ${line}` : line === '' ? '' : `    ${line}`))
      .join('\n');
  });
  exit();
  return items.join(loose ? '\n\n' : '\n');
}

/** A quote, or a `> [!NOTE]` callout for Substack's callout blocks. */
function blockquote(
  node: Blockquote,
  _parent: unknown,
  state: StringifyState,
  info: unknown,
): string {
  const exit = state.enter('blockquote');
  const value = state.containerFlow(node, info);
  exit();
  const callout = (node.data as { callout?: string } | undefined)?.callout;
  const lines = [...(callout === undefined ? [] : [`[!${callout}]`]), ...value.split('\n')];
  return lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
}

/** A link whose text is its address is written bare, as an autolink, which Sveltia keeps. */
function link(node: Link, _parent: unknown, state: StringifyState, info: unknown): string {
  const only = node.children.length === 1 ? node.children[0] : undefined;
  if (
    only?.type === 'text' &&
    only.value === node.url &&
    (node.title ?? '') === '' &&
    /^https?:\/\/[^\s<>()]+$/.test(node.url)
  )
    return node.url;
  const exit = state.enter('link');
  const label = state.containerPhrasing(node, info);
  exit();
  const title = node.title ? ` "${node.title.replace(/"/g, '\\"')}"` : '';
  const url = /[\s()<>]/.test(node.url) ? `<${node.url}>` : node.url;
  return `[${label}](${url}${title})`;
}

const math = (node: { value: string }) => `$$\n${node.value}\n$$`;

export function convertHtml(html: string, ctx: ConvertContext): Converted {
  const notes = new Map<string, number>();
  const tree = unified().use(rehypeParse, { fragment: true }).parse(html);
  substackSteps(tree, ctx, notes);
  hoistWhitespace(tree);
  const mdast = unified()
    .use(rehypeRemark, { handlers: toMdastHandlers as never })
    .runSync(tree);
  const headings: string[] = [];
  const collect = (node: { type: string; children?: unknown[] }) => {
    if (node.type === 'heading') headings.push(headingText(node));
    else for (const child of node.children ?? []) collect(child as typeof node);
  };
  collect(mdast);
  const markdown = unified()
    .use(remarkGfm, { tablePipeAlign: false })
    .use(remarkStringify, {
      bullet: '-',
      emphasis: '_',
      strong: '*',
      rule: '*',
      ruleRepetition: 3,
      ruleSpaces: false,
      fence: '`',
      fences: true,
      listItemIndent: 'one',
      handlers: { list, blockquote, link, math } as never,
    })
    .stringify(mdast);
  return { markdown: `${markdown.trim()}\n`, headings, notes };
}
