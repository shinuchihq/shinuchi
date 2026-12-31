// The email stage (Build tab, Email rendering): the same Markdown as the page, turned into a 600 px
// email with every style inline, plus its plain-text part. It runs through Astro's own Markdown
// processor, so GFM and SmartyPants match the web pages, without Shiki. Core's rehype step styles
// the Markdown's own elements before raw HTML is parsed, so raw HTML keeps no added styles; then
// raw HTML gets the web stage's cleaning, and every relative link and image address is made
// absolute. It runs in astro:build:done, on core's side.
import { type createMarkdownProcessor, unified } from '@astrojs/markdown-remark';
import type { Element, ElementContent, Root, Text } from 'hast';
import type { Root as MdastRoot } from 'mdast';
import rehypeRaw from 'rehype-raw';
import { SKIP, visit } from 'unist-util-visit';
import type { ChartOutput } from '../markdown/remark-blocks.js';
import { remarkStage } from '../markdown/pipeline.js';
import { rehypeCleanRaw } from '../markdown/rehype-clean-raw.js';
import { bodyStyles, FONTS, type BodyStyles, type EmailColors } from './styles.js';
import { emailText } from './text.js';

/** An email image: absolute URL of its `/_astro/email/` file, with that file's size. */
export interface EmailImage {
  url: string;
  width: number;
  height: number;
}

export interface EmailEmbed {
  provider: 'youtube' | 'vimeo';
  title: string;
  image: EmailImage | null;
}

export interface EmailBodyOptions extends ChartOutput {
  /** The post's absolute URL, which relative links resolve against. */
  postUrl: string;
  colors: EmailColors;
  /** Email images by the src written in the Markdown. */
  images: Record<string, EmailImage>;
  /** Embeds by their video URL. */
  embeds: Record<string, EmailEmbed>;
}

type MarkdownRenderer = Awaited<ReturnType<typeof createMarkdownProcessor>>;

const text = (value: string): Text => ({ type: 'text', value });
const el = (
  tagName: string,
  properties: Element['properties'],
  children: ElementContent[] = [],
): Element => ({ type: 'element', tagName, properties, children });

export function absoluteUrl(href: string, base: string): string {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/** The `<img>` of an email image, at 600 px or, when narrower, its own width. */
function emailImg(image: EmailImage, alt: string, styles: BodyStyles): Element {
  const wide = image.width >= 600;
  const width = wide ? 600 : image.width;
  const height = wide ? Math.round((image.height * 600) / image.width) : image.height;
  return el('img', {
    src: image.url,
    width,
    height,
    alt,
    style: wide ? styles.img : styles.narrowImg,
  });
}

const classes = (node: Element): string[] => {
  const value: unknown = node.properties.className;
  if (Array.isArray(value)) return value.map(String);
  return typeof value === 'string' ? value.split(' ') : [];
};

const textOf = (node: ElementContent | Root): string => {
  if (node.type === 'text') return node.value;
  if ('children' in node) return (node.children as ElementContent[]).map(textOf).join('');
  return '';
};

/**
 * Turns core's placeholders, math and footnotes into email markup, then styles the Markdown's own
 * elements. It runs before raw HTML is parsed, so raw HTML is left without added styles.
 */
function rehypeEmailBlocks(options: EmailBodyOptions) {
  const styles = bodyStyles(options.colors);
  const link = (href: string, label: string): Element =>
    el('a', { href, style: styles.a }, [text(label)]);

  const imageOr = (src: string, alt: string): Element => {
    const image = options.images[src];
    if (image !== undefined) return emailImg(image, alt, styles);
    // An image on another site, or one without an email copy, becomes a link (Body rendering).
    return link(absoluteUrl(src, options.postUrl), `Image: ${alt}`);
  };

  const replace = (node: Element): Element | ElementContent[] | null => {
    const p = node.properties;
    const str = (key: string) => (typeof p[key] === 'string' ? p[key] : '');
    switch (node.tagName) {
      case 'shell-img':
        return imageOr(str('src'), str('alt'));
      case 'shell-figure': {
        const caption = str('dataCaption');
        const image = imageOr(str('src'), str('alt'));
        return caption === ''
          ? el('div', { style: styles.figure }, [image])
          : el('div', {}, [image, el('p', { style: styles.caption }, [text(caption)])]);
      }
      case 'shell-button': {
        // A button block (CP-0007): a link in a coloured cell, which mail apps that drop styles
        // still show as an underlined link.
        const anchor = el('a', { href: str('href'), style: styles.buttonLink }, [
          text(str('label')),
        ]);
        const cell = el('td', { style: styles.buttonCell }, [anchor]);
        return el(
          'table',
          {
            role: 'presentation',
            cellPadding: '0',
            cellSpacing: '0',
            border: '0',
            style: styles.button,
          },
          [el('tr', {}, [cell])],
        );
      }
      case 'shell-embed': {
        const url = str('dataUrl');
        const embed = options.embeds[url];
        const provider = (embed?.provider ?? str('dataProvider')) === 'vimeo' ? 'Vimeo' : 'YouTube';
        const title = embed?.title ?? `Video on ${provider}`;
        const watch = el('p', { style: styles.p }, [link(url, `Watch on ${provider}: ${title}`)]);
        if (embed?.image === undefined || embed.image === null) return [watch];
        const thumbnail = el('a', { href: url }, [emailImg(embed.image, title, styles)]);
        return [el('div', { style: styles.figure }, [thumbnail]), watch];
      }
      case 'shell-callout': {
        // The cell holds the callout's own children array, which visit walks next, so a formula
        // inside is replaced in the cell and not in a detached copy.
        const cell = el('td', { style: styles.calloutCell }, node.children);
        node.children.unshift(
          el('p', { style: styles.calloutTitle }, [el('strong', {}, [text(str('dataTitle'))])]),
        );
        return el(
          'table',
          {
            role: 'presentation',
            width: '100%',
            cellPadding: '0',
            cellSpacing: '0',
            border: '0',
            style: styles.callout,
          },
          [el('tr', {}, [cell])],
        );
      }
      case 'pre': {
        const code = node.children.find(
          (c): c is Element => c.type === 'element' && c.tagName === 'code',
        );
        if (code !== undefined && classes(code).includes('math-display')) {
          return [
            el('pre', { style: styles.pre }, [text(textOf(code).trim())]),
            el('p', { style: styles.p }, [link(options.postUrl, 'See this formula on the web')]),
          ];
        }
        return null;
      }
      case 'section':
        if (p.dataFootnotes === undefined) return null;
        return footnotes(node);
      case 'sup': {
        const ref = node.children.find(
          (c): c is Element => c.type === 'element' && c.properties.dataFootnoteRef !== undefined,
        );
        return ref === undefined ? null : el('sup', {}, [text(textOf(ref))]);
      }
      case 'input':
        if (p.type !== 'checkbox') return null;
        return [text(p.checked === true ? '☑' : '☐')];
      default:
        return null;
    }
  };

  // Footnotes become endnotes: an h2 Notes, then a numbered list without back links.
  const footnotes = (section: Element): ElementContent[] => {
    const list = section.children.find(
      (c): c is Element => c.type === 'element' && c.tagName === 'ol',
    );
    if (list === undefined) return [];
    visit(list, 'element', (node: Element, index, parent) => {
      if (parent === undefined || index === undefined) return undefined;
      if (node.properties.dataFootnoteBackref !== undefined) {
        parent.children.splice(index, 1);
        const before = parent.children[index - 1];
        if (before?.type === 'text') before.value = before.value.replace(/\s+$/, '');
        return [SKIP, index];
      }
      delete node.properties.id;
      return undefined;
    });
    delete list.properties.id;
    return [el('h2', {}, [text('Notes')]), list];
  };

  const STYLE: Record<string, string | undefined> = {
    p: styles.p,
    h2: styles.h2,
    h3: styles.h3,
    h4: styles.h4,
    a: styles.a,
    ul: styles.list,
    ol: styles.list,
    li: styles.li,
    blockquote: styles.quote,
    pre: styles.pre,
    table: styles.table,
    th: styles.cell,
    td: styles.cell,
  };

  return (tree: Root): void => {
    // 1. Structure: placeholders, math, footnotes and task-list boxes.
    visit(tree, 'element', (node: Element, index, parent) => {
      if (parent === undefined || index === undefined) return undefined;
      const replacement = replace(node);
      if (replacement === null) return undefined;
      const nodes = Array.isArray(replacement) ? replacement : [replacement];
      parent.children.splice(index, 1, ...nodes);
      // Callouts keep their content, which the next pass styles; everything else is final.
      return node.tagName === 'shell-callout' ? undefined : [SKIP, index + nodes.length];
    });
    // 2. Styles on the Markdown's own elements; anything already styled keeps its style.
    visit(tree, 'element', (node: Element, _index, parent) => {
      if (node.properties.style !== undefined) return;
      if (node.tagName === 'code') {
        const inPre = parent?.type === 'element' && parent.tagName === 'pre';
        node.properties.style = inPre ? styles.preCode : styles.code;
        delete node.properties.className;
        return;
      }
      const style = STYLE[node.tagName];
      if (style !== undefined) node.properties.style = style;
      if (['ul', 'ol', 'li'].includes(node.tagName)) delete node.properties.className;
      // Whitespace between table rows would be moved before the table when raw HTML is parsed.
      if (TABLE_PARTS.has(node.tagName)) {
        node.children = node.children.filter((c) => !(c.type === 'text' && c.value.trim() === ''));
      }
    });
  };
}

/** Makes every relative link and image address absolute, raw HTML's included. */
function rehypeEmailUrls(options: { postUrl: string }) {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      for (const key of ['href', 'src']) {
        const value = node.properties[key];
        if (typeof value === 'string' && value !== '') {
          node.properties[key] = absoluteUrl(value, options.postUrl);
        }
      }
    });
  };
}

const TABLE_PARTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr']);

const processors = new Map<boolean, Promise<MarkdownRenderer>>();

interface EmailFrontmatter {
  shellEmail?: EmailBodyOptions;
  shellEmailText?: string;
}

function emailProcessor(math: boolean): Promise<MarkdownRenderer> {
  let processor = processors.get(math);
  if (processor === undefined) {
    // Astro's processor passes only the front matter through to plugins, so the per-post options
    // travel in it, and the text part comes back in it.
    type File = { data: { astro?: { frontmatter?: EmailFrontmatter } } };
    processor = unified({
      remarkPlugins: [
        ...remarkStage({ math }, 'email'),
        () => (tree: MdastRoot, file: File) => {
          const front = file.data.astro?.frontmatter;
          if (front?.shellEmail) front.shellEmailText = emailText(tree, front.shellEmail);
        },
      ] as never,
      rehypePlugins: [
        () => (tree: Root, file: File) => {
          const options = file.data.astro?.frontmatter?.shellEmail;
          if (options) rehypeEmailBlocks(options)(tree);
        },
        rehypeRaw,
        [rehypeCleanRaw, { frameOrigins: [] }],
        () => (tree: Root, file: File) => {
          const options = file.data.astro?.frontmatter?.shellEmail;
          if (options) rehypeEmailUrls(options)(tree);
        },
      ] as never,
    }).createRenderer({ syntaxHighlight: false });
    processors.set(math, processor);
  }
  return processor;
}

/** A post's body as email HTML and as plain text. Every iframe becomes a link. */
export async function emailBody(
  markdown: string,
  options: EmailBodyOptions & { math: boolean },
): Promise<{ html: string; text: string }> {
  const { math, ...rest } = options;
  const processor = await emailProcessor(math);
  const frontmatter: EmailFrontmatter = { shellEmail: rest };
  const result = await processor.render(markdown, { frontmatter: frontmatter as never });
  const front = result.metadata.frontmatter as EmailFrontmatter;
  return {
    // Astro's heading ids mean nothing in an email.
    html: result.code.replace(/<(h[2-4])([^>]*?) id="[^"]*"/g, '<$1$2'),
    text: front.shellEmailText ?? '',
  };
}

// The template (Build tab, Email rendering, Template).

export interface EmailDocument {
  language: string;
  subject: string;
  preheader: string;
  url: string;
  siteTitle: string;
  siteUrl: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  /** The post's date, already formatted. */
  date: string;
  cover: (EmailImage & { alt: string }) | null;
  bodyHtml: string;
  bodyText: string;
  postalAddress: string;
  colors: EmailColors;
  bodySerif: boolean;
}

const UNSUBSCRIBE_PLACEHOLDER = '%%UNSUBSCRIBE_URL%%';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const byline = (doc: EmailDocument): string =>
  doc.authors.length === 0 ? doc.date : `${doc.authors.join(', ')} · ${doc.date}`;

export function emailHtml(doc: EmailDocument): string {
  const c = doc.colors;
  const e = escapeHtml;
  const styles = bodyStyles(c);
  const bodyFont = doc.bodySerif ? FONTS.serif : FONTS.sans;
  const cover =
    doc.cover === null
      ? ''
      : `<tr><td style="padding-top:24px;">${imgHtml(emailImg(doc.cover, doc.cover.alt, styles))}</td></tr>\n`;
  const subtitle =
    doc.subtitle === null || doc.subtitle === ''
      ? ''
      : `<tr><td style="padding-top:8px;font-family:${FONTS.serif};font-size:19px;line-height:1.4;color:${c.muted};">${e(doc.subtitle)}</td></tr>\n`;
  const postal =
    doc.postalAddress.trim() === ''
      ? ''
      : `<br>\n${doc.postalAddress.trim().split(/\r?\n/).map(e).join('<br>\n')}`;
  return `<!doctype html>
<html lang="${e(doc.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(doc.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:${c.background};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(doc.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(20)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${c.background};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td align="right" style="font-family:${FONTS.sans};font-size:13px;line-height:1.5;"><a href="${e(doc.url)}" style="color:${c.muted};">View in browser</a></td></tr>
<tr><td style="padding-top:16px;font-family:${FONTS.sans};font-size:15px;font-weight:600;color:${c.muted};">${e(doc.siteTitle)}</td></tr>
<tr><td style="padding-top:8px;"><h1 style="margin:0;font-family:${FONTS.sans};font-size:30px;line-height:1.2;font-weight:700;color:${c.text};">${e(doc.title)}</h1></td></tr>
${subtitle}<tr><td style="padding-top:12px;font-family:${FONTS.sans};font-size:14px;color:${c.muted};">${e(byline(doc))}</td></tr>
${cover}<tr><td style="padding-top:24px;font-family:${bodyFont};font-size:18px;line-height:1.6;color:${c.text};">${doc.bodyHtml}</td></tr>
<!--shell:footer-->
<tr><td style="padding-top:24px;border-top:1px solid ${c.border};font-family:${FONTS.sans};font-size:13px;line-height:1.6;color:${c.muted};">
You're receiving this because you subscribed to ${e(doc.siteTitle)} at ${e(doc.siteUrl)}.<br>
<a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${c.muted};">Unsubscribe</a>${postal}
</td></tr>
<!--/shell:footer-->
</table>
</td></tr>
</table>
</body>
</html>
`;
}

function imgHtml(node: Element): string {
  const p = node.properties;
  const attr = (name: string, value: unknown) => ` ${name}="${escapeHtml(String(value))}"`;
  return `<img${attr('src', p.src)}${attr('width', p.width)}${attr('height', p.height)}${attr('alt', p.alt)}${attr('style', p.style)}>`;
}

export function emailPlainText(doc: EmailDocument): string {
  const lines = [doc.title];
  if (doc.subtitle !== null && doc.subtitle !== '') lines.push(doc.subtitle);
  lines.push(byline(doc), `View in browser: ${doc.url}`, '', doc.bodyText, '', '--');
  lines.push(
    `You're receiving this because you subscribed to ${doc.siteTitle} at ${doc.siteUrl}.`,
    `Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`,
  );
  if (doc.postalAddress.trim() !== '') lines.push(doc.postalAddress.trim());
  return `${lines.join('\n')}\n`;
}
