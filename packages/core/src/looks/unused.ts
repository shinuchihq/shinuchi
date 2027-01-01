// Leaves out the CSS no page uses (CP-0023, Lighter pages). Only core's rules and the look's, which
// sit in named cascade layers, are ever dropped; what a theme, a module or custom.css adds is outside
// them and stays. It cuts whole rules out of the text and rewrites nothing, so what is left is byte
// for byte what the browser had before. Only while a site has a look.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

/** The layers that hold core's rules and the look's, and nobody else's. */
const OURS = /^@layer (?:base|components|shell-look)$/;
const GROUP = /^@(?:media|supports|container)\b/;
/** Every class of core's starts with this, and no other class is judged. */
const NAMES = /shell-[\w-]+/g;

/** The end of the string, escape, comment or brackets that starts at `i`, or `i + 1`. */
function past(css: string, i: number): number {
  const c = css[i] as string;
  if (c === '\\') return i + 2;
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < css.length; j += css[j] === '\\' ? 2 : 1)
      if (css[j] === c) return j + 1;
    return Infinity;
  }
  if (c === '/' && css[i + 1] === '*') {
    const end = css.indexOf('*/', i + 2);
    return end === -1 ? Infinity : end + 2;
  }
  const close = { '(': ')', '[': ']', '{': '}' }[c];
  if (close === undefined) return i + 1;
  // An address without quotes may hold a quote or a slash and a star of its own.
  if (
    c === '(' &&
    /url$/i.test(css.slice(Math.max(0, i - 3), i)) &&
    !/^\(\s*["']/.test(css.slice(i, i + 20))
  ) {
    for (let j = i + 1; j < css.length; j += css[j] === '\\' ? 2 : 1)
      if (css[j] === ')') return j + 1;
    return Infinity;
  }
  let j = i + 1;
  while (j < css.length) {
    if (css[j] === close) return j + 1;
    j = past(css, j);
  }
  return Infinity;
}

/** A stylesheet's rules outside every other, each with what stands before it. */
export function topRules(css: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < css.length;) {
    const end = css[i] === ';' ? i + 1 : past(css, i);
    if (css[i] === ';' || css[i] === '{') {
      out.push(css.slice(start, end));
      start = end;
    }
    i = end;
  }
  return css.slice(start).trim() === '' ? out : [...out, css.slice(start)];
}

/** The selectors of a list, split at the commas outside brackets. */
function selectorsIn(list: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < list.length;) {
    if (list[i] === ',') {
      out.push(list.slice(start, i));
      start = ++i;
    } else i = past(list, i);
  }
  return [...out, list.slice(start)];
}

/** Whether a selector needs a class of core's that is nowhere on the site. */
function matchesNothing(selector: string, used: ReadonlySet<string>): boolean {
  for (let i = 0; i < selector.length;) {
    const rest = selector.slice(i);
    const name = /^\.(shell-(?:[\w-]|\\.)+)/.exec(rest)?.[1];
    if (name !== undefined) {
      if (!name.includes('\\') && !used.has(name)) return true;
      i += name.length + 1;
      continue;
    }
    const any = /^:(?:is|where|has)(?=\()/i.exec(rest)?.[0].length;
    if (any !== undefined) {
      const end = past(selector, i + any);
      const inside = selectorsIn(selector.slice(i + any + 1, end - 1));
      if (inside.every((one) => matchesNothing(one, used))) return true;
      i = end;
      continue;
    }
    // Whatever :not() and the rest hold says nothing about what must be on the page.
    i = past(selector, i);
  }
  return false;
}

/** The stylesheet without core's rules for classes that aren't in `used`. */
export function withoutUnused(css: string, used: ReadonlySet<string>): string {
  const rules = (text: string, ours: boolean): string => {
    let out = '';
    let start = 0;
    let i = 0;
    while (i < text.length) {
      if (text[i] === ';') {
        out += text.slice(start, ++i);
        start = i;
        continue;
      }
      if (text[i] !== '{') {
        i = past(text, i);
        continue;
      }
      const end = past(text, i);
      if (end > text.length) throw new RangeError('unbalanced');
      const head = text.slice(start, i);
      const name = head.replace(/\/\*[^]*?\*\//g, '').trim();
      const inside = () => rules(text.slice(i + 1, end - 1), true);
      if (!ours) {
        // A layer keeps its place in the order even when it ends up empty.
        out += OURS.test(name) ? `${head}{${inside()}}` : text.slice(start, end);
      } else if (GROUP.test(name)) {
        const kept = inside();
        if (kept.trim() !== '') out += `${head}{${kept}}`;
      } else if (
        name.startsWith('@') ||
        !selectorsIn(name).every((selector) => matchesNothing(selector, used))
      )
        out += text.slice(start, end);
      start = i = end;
    }
    return out + text.slice(start);
  };
  try {
    return rules(css, false);
  } catch (error) {
    // CSS this can't follow is left whole.
    if (error instanceof RangeError) return css;
    throw error;
  }
}

/** Whether the writer's or a theme's CSS puts rules into a layer, where core's couldn't be told apart. */
export const usesLayers = (css: string): boolean => /@layer\b|\blayer\s*\(/i.test(css);

/**
 * Trims every stylesheet in _astro/ and names it after what is left, since browsers keep it for a
 * year. Classes count as used wherever their names stand in a page or a script, so what a script adds
 * in the reader's browser stays too. The editor's files are outside this; its preview has all the CSS.
 */
export function leaveOutUnusedCss(dist: string): void {
  const folder = join(dist, '_astro');
  if (!existsSync(folder)) return;
  const sheets = readdirSync(folder).filter((name) => name.endsWith('.css'));
  const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter(
    (path) => /\.(?:html|m?js)$/.test(path) && !path.startsWith(`admin${sep}`),
  );
  const used = new Set<string>();
  for (const path of files)
    for (const [name] of readFileSync(join(dist, path), 'utf8').matchAll(NAMES)) used.add(name);

  const renamed = new Map<string, string>();
  for (const old of sheets) {
    const css = readFileSync(join(folder, old), 'utf8');
    const kept = withoutUnused(css, used);
    if (kept === css) continue;
    const hash = createHash('sha256').update(kept).digest('base64url').slice(0, 8);
    const name = `${old.split('.')[0] ?? 'styles'}.${hash}.css`;
    writeFileSync(join(folder, name), kept);
    rmSync(join(folder, old));
    renamed.set(`/_astro/${old}`, `/_astro/${name}`);
  }
  if (renamed.size === 0) return;
  for (const path of files) {
    if (!path.endsWith('.html')) continue;
    const page = readFileSync(join(dist, path), 'utf8');
    let next = page;
    for (const [old, name] of renamed) next = next.replaceAll(old, name);
    if (next !== page) writeFileSync(join(dist, path), next);
  }
}
