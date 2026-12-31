// A template block's HTML, cleaned (CP-0008, What makes tier 1 safe). The drawn template is parsed
// once, with a mark where each value goes, and a new tree is written from the elements and
// attributes on short lists. The values go into that tree as text, so none is ever read as markup.
// The same step runs once over the whole template when its file is read, to report what is removed.
// Nothing here touches a document, so the editor can clean a file no one has looked at. Browser-safe.
import type { Element, ElementContent, Root } from 'hast';
import rehypeRaw from 'rehype-raw';
import { plainCssValue } from './block-css.js';
import { DATA_IMAGE, numberOf, type FileError } from './block-file.js';
import { safeHref } from './block-kinds.js';
import { hasMark, MARK, type Placed } from './block-template.js';
import { isoSeconds, resolveDateTime } from './dates.js';

export type CleanNode =
  | { type: 'text'; value: string }
  | { type: 'element'; tag: string; props: CleanProps; children: CleanNode[] }
  /** A picture of the writer's, or one inside the block file itself. */
  | { type: 'image'; src: string; alt: string; className: string[] }
  /** A markdown field: whole paragraphs, words inside a line, or words without links. */
  | { type: 'markdown'; value: string; as: 'flow' | 'inline' | 'text' };
export type CleanProps = Record<string, string | boolean | string[]>;

export interface CleanOptions {
  /**
   * check: the whole template once, reporting all that is removed. draw: one use, reporting only
   * what its values caused, since the file's own report has the rest.
   */
  mode: 'check' | 'draw';
  /** Goes before every id and group name, so two uses on a page don't meet. */
  prefix: string;
  language: string;
  timeZone: string;
}

export const HTML_LIMITS = { nodes: 10_000, depth: 100, id: 200 } as const;

const words = (list: string): Set<string> => new Set(list.split(' '));

const ELEMENTS = words(
  'p span div section h2 h3 h4 strong em b i s u small sub sup mark abbr cite q dfn code kbd samp var pre blockquote br wbr hr bdi bdo ruby rt rp del ins ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td figure figcaption img a details summary time data meter progress label input svg',
);
const SVG_ELEMENTS = words(
  'svg g path rect circle ellipse line polyline polygon text tspan title desc',
);
const SHAPES = words('g path rect circle ellipse line polyline polygon text tspan');
/** Left out with everything inside; any other unknown element leaves its content behind. */
const GONE = words(
  'script style iframe frame frameset object embed applet param link meta base template slot noscript noembed noframes audio video source track canvas textarea select datalist option optgroup math title head portal fencedframe xmp plaintext map area',
);
const FLOW = words('div section li dd td th blockquote figure figcaption details');

const GLOBAL = words('class id lang dir title style role hidden');
const ARIA = words(
  'aria-label aria-labelledby aria-describedby aria-details aria-hidden aria-level aria-valuemin aria-valuemax aria-valuenow aria-valuetext',
);
const REFERENCES = words('for headers aria-labelledby aria-describedby aria-details');
const ROLES = words(
  'img group list listitem note figure presentation none radiogroup term definition table row cell columnheader rowheader rowgroup meter progressbar separator',
);
const OWN: Record<string, Set<string> | undefined> = {
  a: words('href'),
  img: words('src alt'),
  time: words('datetime'),
  data: words('value'),
  meter: words('value min max low high optimum'),
  progress: words('value max'),
  td: words('colspan rowspan headers'),
  th: words('colspan rowspan headers scope abbr'),
  col: words('span'),
  colgroup: words('span'),
  ol: words('start reversed type'),
  li: words('value'),
  details: words('open name'),
  label: words('for'),
  input: words('type name checked'),
};
const SVG_ATTRIBUTES = words(
  'viewbox width height x y x1 y1 x2 y2 cx cy r rx ry d points dx dy rotate pathlength textlength lengthadjust transform preserveaspectratio fill fillopacity fillrule cliprule stroke strokewidth strokelinecap strokelinejoin strokedasharray strokedashoffset strokemiterlimit strokeopacity opacity color textanchor dominantbaseline fontsize fontweight fontstyle vectoreffect',
);
/** Written often, and either set by core or without a use here, so leaving them out isn't news. */
const QUIET: Record<string, Set<string> | undefined> = {
  img: words('width height loading decoding'),
  input: words('value'),
  svg: words('xmlns focusable version'),
};
const BOOLEANS = words('checked open reversed hidden');
const COUNTS: Record<string, number | undefined> = { colspan: 100, rowspan: 1000, span: 100 };

/** Every attribute the parser hands over, by its written name. */
const attributeName = (property: string): string => {
  if (property === 'className') return 'class';
  if (property === 'htmlFor') return 'for';
  if (/^aria[A-Z]/.test(property)) return `aria-${property.slice(4).toLowerCase()}`;
  if (/^data[A-Z]/.test(property)) return property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return property.toLowerCase();
};
const written = (value: unknown): string =>
  Array.isArray(value) ? value.join(' ') : value === true ? '' : String(value);
const article = (tag: string): string => `${/^[aeiou]/.test(tag) ? 'an' : 'a'} <${tag}>`;
const brief = (text: string): string => {
  const shown = text.replace(MARK, '…');
  return shown.length > 60 ? `${shown.slice(0, 60)}…` : shown;
};

/** What a value shows as in a text or an attribute. */
export function shownValue(
  { field, value, iso }: Placed,
  { language, timeZone }: Pick<CleanOptions, 'language' | 'timeZone'>,
): string {
  if (value === null) return '';
  if (typeof value === 'boolean') return String(value);
  if (field.widget !== 'datetime') return value;
  const day = value.length === 10;
  const instant = resolveDateTime(value, timeZone);
  if (instant === null) return value;
  if (iso) return day ? value : isoSeconds(instant);
  return new Intl.DateTimeFormat(language, {
    timeZone,
    dateStyle: 'long',
    ...(day ? {} : { timeStyle: 'short' }),
  }).format(instant);
}

// Elements HTML may leave open, and those with nothing inside.
const LOOSE = words(
  'p li dt dd tr td th thead tbody tfoot colgroup caption rt rp option optgroup br wbr hr img input col area base embed link meta param source track',
);
/** Their content is text to a browser, whatever it looks like. */
const RAW = /<(script|style|textarea|xmp|iframe|noembed|noframes|noscript|plaintext)(?=[\s/>])/gi;
const TAG_START = /<\/?[a-z]/gi;
const lineBreaks = (text: string): string => text.replace(/[^\n]+/g, '');

/**
 * The template without comments and without the elements whose content isn't markup, so what is
 * left reads the same way here and in the parser. Null when it holds something that can't be read.
 */
export function prepareHtml(
  source: string,
): { html: string; gone: { tag: string; line: number }[] } | null {
  let html = '';
  let from = 0;
  for (;;) {
    const start = source.indexOf('<!--', from);
    if (start === -1) break;
    html += source.slice(from, start);
    const end = source.indexOf('-->', start + 4);
    const stop = end === -1 ? source.length : end + 3;
    html += lineBreaks(source.slice(start, stop));
    from = stop;
  }
  html += source.slice(from);
  const gone: { tag: string; line: number }[] = [];
  const lower = html.toLowerCase();
  let out = '';
  from = 0;
  let line = 1;
  let counted = 0;
  RAW.lastIndex = 0;
  for (let match = RAW.exec(html); match !== null; match = RAW.exec(html)) {
    const tag = (match[1] ?? '').toLowerCase();
    for (; counted < match.index; counted++) if (html.charCodeAt(counted) === 10) line++;
    gone.push({ tag, line });
    out += html.slice(from, match.index);
    const close = tag === 'plaintext' ? -1 : lower.indexOf(`</${tag}`, match.index);
    const end = close === -1 ? -1 : lower.indexOf('>', close);
    from = end === -1 ? html.length : end + 1;
    out += lineBreaks(html.slice(match.index, from));
    RAW.lastIndex = from;
  }
  out += html.slice(from);
  return /<[!?]|<\/(?![a-z])/i.test(out) || RAW.test(out) ? null : { html: out, gone };
}

/** The end of a tag that starts before `i`, past every quoted value; -1 when it never ends. */
function tagEnd(html: string, i: number): number {
  const at = (): string => html.charAt(i);
  const space = (c: string) => /^[\s/]$/.test(c);
  while (i < html.length) {
    while (space(at())) i++;
    if (at() === '>') return i;
    i++; // a name may start with any character, even =
    while (i < html.length && !/^[\s/>=]$/.test(at())) i++;
    while (/^\s$/.test(at())) i++;
    if (at() !== '=') continue;
    i++;
    while (/^\s$/.test(at())) i++;
    const quote = at();
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, i + 1);
      if (close === -1) return -1;
      i = close + 1;
    } else while (i < html.length && !/^[\s>]$/.test(at())) i++;
  }
  return -1;
}

/**
 * Whether elements are left open too many deep. A browser reopens each unclosed <b> in every later
 * paragraph, so a short template with thousands of them would grow without end. The count only
 * errs towards too many: a closing tag counts when it closes the element opened last, and a tag
 * inside a quoted value counts as open. It expects prepareHtml()'s text.
 */
export function tooDeep(html: string): boolean {
  const open: string[] = [];
  let i = 0;
  for (;;) {
    TAG_START.lastIndex = i;
    const match = TAG_START.exec(html);
    if (match === null) return false;
    const start = match.index;
    const closing = html.charAt(start + 1) === '/';
    let j = start + (closing ? 2 : 1);
    while (j < html.length && !/^[\s/>]$/.test(html.charAt(j))) j++;
    const name = html.slice(start + (closing ? 2 : 1), j).toLowerCase();
    const end = tagEnd(html, j);
    if (end === -1) return false;
    if (closing) {
      if (open.at(-1) === name) open.pop();
    } else {
      // Only shapes close themselves (<path/>); on an HTML element the slash means nothing.
      const closed = html.charAt(end - 1) === '/' && SHAPES.has(name);
      if (!LOOSE.has(name) && !closed) open.push(name);
    }
    for (const inner of html.slice(j, end).matchAll(/<([a-z][^\s/>]*)/gi))
      open.push(inner[1] ?? '');
    if (open.length > HTML_LIMITS.depth) return true;
    i = end + 1;
  }
}

const parseHtml = rehypeRaw() as unknown as (tree: Root, file: { value: string }) => Root;

interface Place {
  svg: boolean;
  flow: boolean;
  link: boolean;
  depth: number;
}

export function cleanHtml(
  source: string,
  placed: readonly Placed[],
  options: CleanOptions,
): { nodes: CleanNode[]; reports: FileError[] } | null {
  const ready = prepareHtml(source);
  if (ready === null || tooDeep(ready.html)) return null;
  const { html } = ready;
  const position = {
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 1, offset: html.length },
  };
  const tree = parseHtml(
    { type: 'root', children: [{ type: 'raw', value: html, position }] } as unknown as Root,
    { value: html },
  );
  const checking = options.mode === 'check';
  const reports: FileError[] = [];
  /** `byValue`: whether a use's values decided it, and so only that use can report it. */
  const report = (line: number | null, message: string, byValue: boolean) => {
    if (checking !== byValue) reports.push({ line, message });
  };
  const removal = (tag: string): string =>
    tag === 'script'
      ? 'blocks never run code'
      : tag === 'style'
        ? 'the CSS goes in one <style> of its own, outside the other elements'
        : 'it isn’t an element a block may use';
  for (const { tag, line } of ready.gone)
    report(line, `${article(tag)} is removed: ${removal(tag)}`, false);
  const fill = (text: string, each: (value: string) => string = (v) => v): string =>
    text.replace(MARK, (_, index: string) => {
      const value = placed[Number(index)];
      return value === undefined || value.field.widget === 'markdown'
        ? ''
        : each(shownValue(value, options));
    });

  const ids = new Map<string, string>();
  let openIds = false;
  const references: (() => void)[] = [];
  let count = 0;
  let headings = 0;

  const props = (node: Element, place: Place, line: number | null): CleanProps => {
    const tag = node.tagName;
    const out: CleanProps = {};
    for (const [property, given] of Object.entries(node.properties)) {
      if (given === null || given === undefined || given === false) continue;
      const name = attributeName(property);
      const raw = written(given);
      const marked = hasMark(raw);
      const drop = (reason: string, byValue = false) => {
        report(line, `${brief(name)} on ${article(brief(tag))} is removed: ${reason}`, byValue);
      };
      if (QUIET[tag]?.has(name) === true) continue;
      const own = place.svg ? SVG_ATTRIBUTES.has(name) : OWN[tag]?.has(name) === true;
      if (!own && !GLOBAL.has(name) && !ARIA.has(name)) {
        drop(
          name.startsWith('on')
            ? 'blocks never run code'
            : 'it isn’t an attribute a block may use here',
        );
        continue;
      }
      if (
        marked &&
        [...raw.matchAll(MARK)].some((m) => placed[Number(m[1])]?.field.widget === 'markdown')
      ) {
        drop('a markdown field can only go in the text');
        continue;
      }
      if (tag === 'img' && !place.svg && (name === 'src' || name === 'alt')) continue;
      if (name === 'type' && tag === 'input') continue;
      if (BOOLEANS.has(name)) {
        out[property] = true;
        continue;
      }
      if (name === 'class') {
        const all = fill(raw, (value) => value.trim().replace(/\s+/g, '-'))
          .split(/\s+/)
          .filter((c) => c !== '');
        const kept = all.filter((c) => !c.toLowerCase().startsWith('shell-'));
        if (kept.length < all.length)
          drop('classes that start with shell- belong to the site', marked);
        if (kept.length > 0) out.className = kept;
        continue;
      }
      if (name === 'id') {
        const id = fill(raw).trim().replace(/\s+/g, '-');
        if (checking && marked) {
          openIds = true;
          continue;
        }
        if (id === '' || id.length > HTML_LIMITS.id) drop('it is empty or too long', marked);
        else if (ids.has(id)) {
          if (!checking) report(line, `a second id="${brief(id)}" in the block is removed`, true);
        } else {
          ids.set(id, `${options.prefix}${id}`);
          out.id = `${options.prefix}${id}`;
        }
        continue;
      }
      if (REFERENCES.has(name)) {
        // Resolved once every id in the block is known.
        const asked = fill(raw)
          .split(/\s+/)
          .filter((id) => id !== '');
        const several = name !== 'for';
        out[property] = '';
        references.push(() => {
          const known = asked.map((id) => ids.get(id)).filter((id) => id !== undefined);
          if (known.length > 0 && (known.length === asked.length || several))
            out[property] = known.join(' ');
          else Reflect.deleteProperty(out, property);
          if (known.length < asked.length && !(checking && (marked || openIds)))
            drop('it names an id the block doesn’t have', marked || openIds);
        });
        continue;
      }
      if (name === 'name') {
        if (tag === 'input' && node.properties.type !== 'radio') continue;
        const group = fill(raw).trim();
        if (group !== '') out.name = `${options.prefix}${group}`;
        continue;
      }
      if (name === 'style') {
        const kept: string[] = [];
        // Split before the values go in, so a value can't start a second declaration.
        for (const declaration of raw.split(';')) {
          if (declaration.trim() === '') continue;
          const [, key, written] = /^\s*(--[a-z][\w-]*)\s*:([\s\S]*)$/i.exec(declaration) ?? [];
          const byValue = hasMark(declaration);
          if (key === undefined || written === undefined) {
            drop(
              `“${brief(declaration.trim())}” isn’t allowed. A style attribute can only set custom properties, such as --share: 40%`,
            );
            continue;
          }
          if (checking && byValue) continue;
          const value = plainCssValue(fill(written));
          if (value === null) {
            if (fill(written).trim() !== '')
              drop(`${key} must be one plain number, length, percentage or colour`, byValue);
          } else kept.push(`${key}:${value}`);
        }
        if (kept.length > 0) out.style = kept.join(';');
        continue;
      }
      if (name === 'href') {
        if (raw.startsWith('#')) {
          const id = fill(raw.slice(1)).trim().replace(/\s+/g, '-');
          references.push(() => {
            const known = ids.get(id);
            if (known !== undefined) out.href = `#${known}`;
            else if (!(checking && (marked || openIds)))
              drop('it names an id the block doesn’t have', marked || openIds);
          });
          continue;
        }
        if (checking && marked) continue;
        const whole = /^\uE000\d+\uE001$/.test(raw);
        const href = safeHref(whole ? fill(raw) : fill(raw, (v) => v.trim().replace(/\s/g, '%20')));
        if (href !== null) out.href = href;
        else if (fill(raw).trim() !== '')
          drop('a link can be a page of the site, or a web, email or phone address', marked);
        continue;
      }
      if (checking && marked) continue;
      const value = fill(raw);
      const refuse = () => {
        if (value.trim() !== '') drop(`“${brief(value)}” isn’t a value it can have`, marked);
      };
      if (place.svg && SVG_ATTRIBUTES.has(name)) {
        // These are read as CSS, where url() would load a file.
        if (
          /^[\w\s#%(),.+-]*$/.test(value) &&
          !/url|image|src|element|expression/i.test(value) &&
          value.length <= 20_000
        )
          out[property] = value;
        else refuse();
        continue;
      }
      const max = COUNTS[name];
      const fine =
        name === 'role'
          ? ROLES.has(value)
          : name === 'lang'
            ? /^[a-z]{1,8}(?:-[a-z0-9]{1,8})*$/i.test(value)
            : name === 'dir'
              ? /^(?:ltr|rtl|auto)$/i.test(value)
              : name === 'scope'
                ? /^(?:row|col)(?:group)?$/i.test(value)
                : name === 'type'
                  ? /^[1aAiI]$/.test(value)
                  : name === 'datetime'
                    ? /^[-+:.\d\sTWZPYMDHS]{1,40}$/i.test(value)
                    : name === 'aria-hidden'
                      ? /^(?:true|false)$/.test(value)
                      : max !== undefined
                        ? /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= max
                        : (name === 'value' && tag !== 'data') ||
                            /^(?:min|max|low|high|optimum|start|aria-(?:level|value(?:min|max|now)))$/.test(
                              name,
                            )
                          ? numberOf(value) !== null
                          : value.length <= 1000;
      if (fine) out[property] = value;
      else refuse();
    }
    return out;
  };

  const picture = (node: Element, line: number | null): CleanNode[] => {
    const src = written(node.properties.src ?? '');
    const alt = fill(written(node.properties.alt ?? ''))
      .replace(/\s+/g, ' ')
      .trim();
    const className = props(node, { svg: false, flow: false, link: false, depth: 0 }, line)
      .className as string[] | undefined;
    const drawn = (address: string): CleanNode[] => [
      { type: 'image', src: address, alt, className: className ?? [] },
    ];
    if (DATA_IMAGE.test(src)) return drawn(src);
    const only = /^\uE000(\d+)\uE001$/.exec(src);
    const from = only === null ? undefined : placed[Number(only[1])];
    if (from?.field.widget === 'image')
      return typeof from.value === 'string' ? drawn(from.value) : [];
    report(
      line,
      'an <img> is removed: its picture must be one of the block’s image fields, or a data: picture in the file',
      false,
    );
    return [];
  };

  const texts = (value: string, as: 'flow' | 'inline' | 'text'): CleanNode[] => {
    const out: CleanNode[] = [];
    const add = (text: string) => {
      const before = out.at(-1);
      if (text === '') return;
      if (before?.type === 'text') before.value += text;
      else out.push({ type: 'text', value: text });
    };
    let last = 0;
    for (const match of value.matchAll(MARK)) {
      add(value.slice(last, match.index));
      last = match.index + match[0].length;
      const one = placed[Number(match[1])];
      if (one === undefined) continue;
      if (one.field.widget === 'markdown') {
        if (typeof one.value === 'string' || checking)
          out.push({ type: 'markdown', value: String(one.value ?? ''), as });
      } else add(shownValue(one, options));
    }
    add(value.slice(last));
    return out;
  };

  const children = (list: readonly ElementContent[], place: Place): CleanNode[] => {
    const out: CleanNode[] = [];
    for (const node of list) {
      if (++count > HTML_LIMITS.nodes || place.depth > HTML_LIMITS.depth * 3) throw new TooMuch();
      if (node.type === 'text') {
        for (const one of texts(
          node.value,
          place.svg || place.link ? 'text' : place.flow ? 'flow' : 'inline',
        ))
          out.push(one);
        continue;
      }
      if (node.type !== 'element') continue;
      const tag = node.tagName;
      const line = node.position?.start.line ?? null;
      const known = place.svg ? SVG_ELEMENTS.has(tag) : ELEMENTS.has(tag);
      if (!known) {
        const gone = place.svg || GONE.has(tag);
        report(
          line,
          `${article(brief(tag))} is removed${gone ? '' : ', and what it holds stays'}: ${removal(tag)}`,
          false,
        );
        if (!gone)
          for (const one of children(node.children, { ...place, depth: place.depth + 1 }))
            out.push(one);
        continue;
      }
      if (tag === 'img') {
        for (const one of picture(node, line)) out.push(one);
        continue;
      }
      if (
        tag === 'input' &&
        node.properties.type !== 'radio' &&
        node.properties.type !== 'checkbox'
      ) {
        report(line, 'an <input> is removed: only type="radio" and type="checkbox" are', false);
        continue;
      }
      const svg = place.svg || tag === 'svg';
      const attributes = props(node, { ...place, svg }, line);
      if (tag === 'input') attributes.type = node.properties.type as string;
      if (/^h[2-4]$/.test(tag) && attributes.id === undefined)
        attributes.id = `${options.prefix}h-${String(++headings)}`;
      const inside = children(node.children, {
        svg,
        flow: FLOW.has(tag),
        link: place.link || tag === 'a' || tag === 'label' || tag === 'summary',
        depth: place.depth + 1,
      });
      // A paragraph that is only a markdown field holds paragraphs, which HTML can't nest.
      const real = inside.filter((n) => n.type !== 'text' || n.value.trim() !== '');
      const only = real[0];
      const box = tag === 'p' && real.length === 1 && only?.type === 'markdown' && !place.link;
      if (box) only.as = 'flow';
      out.push({
        type: 'element',
        tag: box ? 'div' : tag,
        props: attributes,
        children:
          tag === 'title' || tag === 'desc' ? inside.filter((n) => n.type === 'text') : inside,
      });
    }
    return out;
  };

  try {
    const nodes = children(tree.children as ElementContent[], {
      svg: false,
      flow: true,
      link: false,
      depth: 0,
    });
    if (!settled(nodes)) return null;
    for (const settle of references) settle();
    return { nodes, reports };
  } catch (error) {
    if (error instanceof TooMuch || error instanceof RangeError) return null;
    throw error;
  }
}

class TooMuch extends Error {}

/**
 * Whether the tree stays as it is when it is parsed once more, as the page and then the browser
 * do. Broken nesting, such as a list item moved out of a table, can parse differently the second
 * time and end up outside the block's box, so it isn't used at all.
 */
function settled(nodes: readonly CleanNode[]): boolean {
  const element = (tagName: string, children: ElementContent[]): Element => ({
    type: 'element',
    tagName,
    properties: {},
    children,
  });
  const word: ElementContent = { type: 'text', value: 'x' };
  const again = (node: CleanNode): ElementContent => {
    if (node.type === 'element') return element(node.tag, node.children.map(again));
    if (node.type === 'image') return element('img', []);
    if (node.type === 'markdown' && node.as === 'flow') return element('p', [word]);
    return { type: 'text', value: node.value.trim() === '' ? ' ' : 'x' };
  };
  const box = element('div', nodes.map(again));
  const shape = (node: ElementContent | Root): string => {
    if (node.type === 'text') return node.value.trim() === '' ? '' : '.';
    if (!('children' in node)) return '';
    const inside = (node.children as ElementContent[]).map(shape).join('').replace(/\.+/g, '.');
    return node.type === 'root' ? inside : `<${node.tagName}>${inside}</>`;
  };
  const before = shape(box);
  const after = parseHtml({ type: 'root', children: [box, element('p', [])] }, { value: '' });
  return shape(after) === `${before}<p></>`;
}
