// CP-0007, phase 3: the code extras. With Post blocks on, a fenced code block takes the spelling
// Expressive Code uses after the language (https://expressive-code.com/key-features/text-markers/):
// title="app.js" names the file, {2,4-6} or mark={…} marks lines, ins={…} and del={…} mark added
// and removed lines. Shinuchi adds tab="…": consecutive fences with tabs become one set of tabs, made
// of radio buttons and CSS. The remark step wraps such fences; rehypeCodeExtras marks the lines
// after Shiki has drawn them. Nothing here adds a dependency or a Shiki transformer, so the Markdown
// cache keeps its fingerprint. Browser-safe for the preview worker.
import type { Code, Root, RootContent } from 'mdast';
import type { Element, Root as HastRoot } from 'hast';
import type { Parent } from 'unist';
import { SKIP, visit } from 'unist-util-visit';
import { frontmatterOf, lineOf, warn, type VFileLike } from './shared.js';

export interface CodeExtras {
  title: string;
  tab: string;
  mark: number[];
  ins: number[];
  del: number[];
}

/** The most tabs in one set: each needs a rule in the shared stylesheet (prose.css). */
export const MAX_TABS = 8;
const MAX_LINE = 100_000;

const WARNING =
  'The title, tab or line marks after this code block’s language could not be read, so the code shows without them. Write them like title="app.js" {2,4-6} ins={3} del={5} tab="npm", with each line number inside the code.';

/** Ranges such as `2,4-6`, 1-based and in order; null when any part doesn't read. */
function ranges(text: string): [number, number][] | null {
  const parts = text.split(',').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === '')) return null;
  const out: [number, number][] = [];
  for (const part of parts) {
    const match = /^(\d{1,6})(?:\s*-\s*(\d{1,6}))?$/.exec(part);
    if (!match) return null;
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (start < 1 || end < start || end > MAX_LINE) return null;
    out.push([start, end]);
  }
  return out;
}

const plain = (text: string, max: number): string | null => {
  const value = text.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 0x20) return null;
  return value === '' || value.length > max ? null : value;
};

/**
 * The extras a fence's meta string asks for, checked against the code's line count. `null` when
 * it asks for none; `'invalid'` when a recognised part doesn't read. Unknown words are ignored, as
 * other Markdown tools may use them.
 */
export function readCodeExtras(
  meta: string | null | undefined,
  lineCount: number,
): CodeExtras | null | 'invalid' {
  if (!meta?.trim()) return null;
  const seen = new Set<string>();
  const extras: CodeExtras = { title: '', tab: '', mark: [], ins: [], del: [] };
  const token = /([A-Za-z]+)=(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})|\{([^}]*)\}|\S+/g;
  for (const match of meta.matchAll(token)) {
    const [word, key, double, single, braced, bare] = match;
    // A known key written without quotes or braces, such as title=app.js, is a mistake to report.
    if (key === undefined && bare === undefined && /^(?:title|tab|mark|ins|del)=/i.test(word))
      return 'invalid';
    const name = bare !== undefined ? 'mark' : key?.toLowerCase();
    if (name !== 'title' && name !== 'tab' && name !== 'mark' && name !== 'ins' && name !== 'del')
      continue;
    if (seen.has(name)) return 'invalid';
    seen.add(name);
    if (name === 'title' || name === 'tab') {
      const text = double ?? single;
      const value = text === undefined ? null : plain(text, name === 'title' ? 200 : 40);
      if (value === null) return 'invalid';
      extras[name] = value;
      continue;
    }
    const list = ranges(bare ?? braced ?? '');
    if (list === null) return 'invalid';
    const lines = new Set<number>();
    for (const [start, end] of list) {
      if (start > lineCount) return 'invalid';
      for (let n = start; n <= Math.min(end, lineCount); n++) lines.add(n);
    }
    extras[name] = [...lines].sort((a, b) => a - b);
  }
  if (seen.size === 0) return null;
  if (extras.ins.some((n) => extras.del.includes(n))) return 'invalid';
  return extras;
}

const lineCountOf = (code: Code) => code.value.split('\n').length;

type Node = RootContent;
const el = (tag: string, props: Record<string, unknown>, children: Node[]): Node =>
  ({
    type: 'shellCodePart',
    data: { hName: tag, hProperties: props },
    children,
  }) as unknown as Node;
const text = (value: string): Node => ({ type: 'text', value });
const label = (value: string): Node =>
  ({ type: 'paragraph', children: [{ type: 'strong', children: [text(value)] }] }) as Node;

/** A fence with a title or marks, wrapped so rehypeCodeExtras can find its lines after Shiki. */
function webCode(code: Code, extras: CodeExtras): Node {
  const marks: Record<string, string> = {};
  for (const [key, property] of [
    ['mark', 'dataShellMark'],
    ['ins', 'dataShellIns'],
    ['del', 'dataShellDel'],
  ] as const)
    if (extras[key].length > 0) marks[property] = extras[key].join(',');
  if (extras.title === '' && Object.keys(marks).length === 0) return code;
  return el('figure', { className: ['shell-code'], ...marks }, [
    ...(extras.title === '' ? [] : [el('figcaption', {}, [text(extras.title)])]),
    code,
  ]);
}

/**
 * The code extras, after the blocks. On the web with Post blocks on, titles and marks wrap their
 * fence and runs of tabbed fences become a set of tabs. In email and feeds, a fence's tab and title
 * become a bold line above it, and the code stays plain.
 */
export function remarkCodeExtras(enabled: boolean, channel: 'web' | 'feed' | 'email') {
  return () =>
    (tree: Root, file: VFileLike): void => {
      if (channel === 'web' && !enabled) return;
      let sets = 0;
      // Shiki draws every fence but math, and each drawn fence gets a Copy button on the web.
      if (channel === 'web') {
        let code = false;
        visit(tree, 'code', (node) => {
          if (node.lang !== 'math') code = true;
        });
        frontmatterOf(file).shellCode = code;
      }
      visit(tree, 'code', (node, index, parent: Parent | undefined) => {
        if (parent === undefined || index === undefined) return undefined;
        if (node.lang === 'block' || node.lang === 'math') return undefined;
        const extras = readCodeExtras(node.meta, lineCountOf(node));
        if (extras === 'invalid') {
          warn(file, lineOf(node), WARNING);
          return undefined;
        }
        if (extras === null) return undefined;
        if (channel !== 'web') {
          const name = [extras.tab, extras.title].filter((part) => part !== '').join(' — ');
          if (name === '') return undefined;
          parent.children.splice(index, 1, label(name), node);
          return [SKIP, index + 2];
        }
        if (extras.tab === '') {
          parent.children[index] = webCode(node, extras);
          return [SKIP, index + 1];
        }
        // A run of tabbed fences side by side in the same parent, up to MAX_TABS.
        const run: [Code, CodeExtras][] = [[node, extras]];
        while (run.length < MAX_TABS) {
          const next = parent.children[index + run.length] as Node | undefined;
          if (next?.type !== 'code' || next.lang === 'block' || next.lang === 'math') break;
          const more = readCodeExtras(next.meta, lineCountOf(next));
          if (more === null || more === 'invalid' || more.tab === '') break;
          run.push([next, more]);
        }
        if (run.length === 1) {
          parent.children[index] = webCode(node, {
            ...extras,
            title: extras.title === '' ? extras.tab : extras.tab + ' — ' + extras.title,
          });
          return [SKIP, index + 1];
        }
        const name = 'shell-tabs-' + String(++sets);
        const id = (i: number) => name + '-' + String(i + 1);
        const controls = run.flatMap(([, e], i) => [
          el(
            'input',
            {
              type: 'radio',
              name,
              id: id(i),
              className: ['shell-tab-radio'],
              ...(i === 0 ? { checked: true } : {}),
            },
            [],
          ),
          el('label', { htmlFor: id(i) }, [text(e.tab)]),
        ]);
        const panels = run.map(([code, e]) =>
          el('div', { className: ['shell-tab-panel'] }, [
            el('p', { className: ['shell-tab-name'] }, [text(e.tab)]),
            webCode(code, e),
          ]),
        );
        parent.children.splice(
          index,
          run.length,
          el('div', { className: ['shell-code-tabs'] }, [...controls, ...panels]),
        );
        return [SKIP, index + 1];
      });
    };
}

const MARKS = {
  dataShellMark: 'shell-line-mark',
  dataShellIns: 'shell-line-ins',
  dataShellDel: 'shell-line-del',
};

/** An element's classes, whether Shiki wrote them as `class` or rehype as `className`. */
function classesOf(node: Element): string[] {
  const className: unknown = node.properties.className;
  const raw: unknown = node.properties.class;
  if (Array.isArray(className)) return className.map(String);
  if (typeof className === 'string') return className.split(/\s+/);
  return typeof raw === 'string' ? raw.split(/\s+/) : [];
}

/** After Shiki: each marked line of a wrapped fence gets its class. */
export function rehypeCodeExtras() {
  return (tree: HastRoot): void => {
    visit(tree, 'element', (node: Element) => {
      const wanted = Object.entries(MARKS).filter(
        ([key]) => typeof node.properties[key] === 'string',
      );
      if (wanted.length === 0) return;
      const code = node.children
        .find((c): c is Element => c.type === 'element' && c.tagName === 'pre')
        ?.children.find((c): c is Element => c.type === 'element' && c.tagName === 'code');
      const lines = (code?.children ?? []).filter(
        (c): c is Element => c.type === 'element' && classesOf(c).includes('line'),
      );
      for (const [key, className] of wanted) {
        for (const n of String(node.properties[key]).split(',').map(Number)) {
          const line = lines[n - 1];
          if (line === undefined) continue;
          const classes = classesOf(line);
          Reflect.deleteProperty(line.properties, 'class');
          line.properties.className = [...classes, className];
        }
        Reflect.deleteProperty(node.properties, key);
      }
    });
  };
}
