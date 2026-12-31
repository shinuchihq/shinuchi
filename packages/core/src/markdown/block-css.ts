// A block file's CSS, rewritten so it can only reach inside the block (CP-0008, What makes tier 1
// safe). The text is read into tokens as browsers read it (https://www.w3.org/TR/css-syntax-3/),
// every rule is checked against short lists of what is allowed, and the result is written afresh
// from the tokens that passed. So nothing gets through because it was spelled oddly: what isn't
// understood is left out and reported. No CSS library fits the job, because this must give the same
// answer in the build and in the editor, and lightningcss can't run there; the tests read this
// file's output with lightningcss to check it from outside. Browser-safe.
import type { FileError } from './block-file.js';

// ---- Tokens ----

type Kind =
  | 'ident'
  | 'function'
  | 'at'
  | 'hash'
  | 'string'
  | 'bad'
  | 'url'
  | 'delim'
  | 'number'
  | 'percentage'
  | 'dimension'
  | 'space'
  | 'comment'
  | ':'
  | ';'
  | ','
  | '['
  | ']'
  | '('
  | ')'
  | '{'
  | '}';
interface Token {
  kind: Kind;
  /** The decoded name or text; for a number, its digits as written. */
  value: string;
  unit?: string;
  line: number;
}

const isDigit = (c: string) => c >= '0' && c <= '9';
const isHex = (c: string) => /^[0-9a-f]$/i.test(c);
const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t';
const isStart = (c: string) => /^[a-z_]$/i.test(c) || c >= '\u0080';
const isName = (c: string) => isStart(c) || isDigit(c) || c === '-';

/** The tokens of a stylesheet (§4 of the specification). */
export function tokenize(source: string, firstLine = 1): Token[] {
  const text = source.replace(/\r\n?|\f/g, '\n').replace(/\0/g, '\uFFFD');
  const tokens: Token[] = [];
  let i = 0;
  let line = firstLine;
  const at = (n = 0): string => text.charAt(i + n);
  const step = (n = 1): void => {
    for (let k = 0; k < n; k++) if (text.charAt(i + k) === '\n') line++;
    i += n;
  };
  const escapes = (n = 0) => at(n) === '\\' && at(n + 1) !== '\n' && at(n + 1) !== '';
  const starts = (n = 0): boolean =>
    at(n) === '-'
      ? isStart(at(n + 1)) || at(n + 1) === '-' || escapes(n + 1)
      : isStart(at(n)) || escapes(n);
  const numeric = (n = 0): boolean => {
    const s = at(n) === '+' || at(n) === '-' ? n + 1 : n;
    return isDigit(at(s)) || (at(s) === '.' && isDigit(at(s + 1)));
  };
  const escaped = (): string => {
    step();
    let hex = '';
    while (hex.length < 6 && isHex(at())) {
      hex += at();
      step();
    }
    if (hex === '') {
      const char = String.fromCodePoint(text.codePointAt(i) ?? 0xfffd);
      step(char.length);
      return char;
    }
    if (isSpace(at())) step();
    const code = Number.parseInt(hex, 16);
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
      ? '\uFFFD'
      : String.fromCodePoint(code);
  };
  const name = (): string => {
    let out = '';
    for (;;) {
      if (at() !== '' && isName(at())) {
        out += at();
        step();
      } else if (escapes()) out += escaped();
      else return out;
    }
  };

  while (i < text.length) {
    const start = line;
    const push = (kind: Kind, value: string, unit?: string) => {
      tokens.push({ kind, value, line: start, ...(unit === undefined ? {} : { unit }) });
    };
    const c = at();
    if (c === '/' && at(1) === '*') {
      const end = text.indexOf('*/', i + 2);
      step((end === -1 ? text.length : end + 2) - i);
      push('comment', '');
    } else if (isSpace(c)) {
      while (isSpace(at())) step();
      push('space', ' ');
    } else if (c === '"' || c === "'") {
      step();
      let out = '';
      let bad = false;
      while (at() !== c && at() !== '') {
        if (at() === '\n') {
          bad = true;
          break;
        }
        if (at() === '\\' && at(1) === '\n') step(2);
        else if (at() === '\\' && at(1) === '') step();
        else if (at() === '\\') out += escaped();
        else {
          out += at();
          step();
        }
      }
      if (!bad) step();
      push(bad ? 'bad' : 'string', out);
    } else if (numeric()) {
      let digits = '';
      const take = () => {
        digits += at();
        step();
      };
      if (at() === '+' || at() === '-') take();
      while (isDigit(at())) take();
      if (at() === '.' && isDigit(at(1))) {
        take();
        while (isDigit(at())) take();
      }
      const sign = at(1) === '+' || at(1) === '-' ? 2 : 1;
      if ((at() === 'e' || at() === 'E') && isDigit(at(sign))) {
        for (let k = 0; k < sign; k++) take();
        while (isDigit(at())) take();
      }
      if (starts()) push('dimension', digits, name());
      else if (at() === '%') {
        step();
        push('percentage', digits);
      } else push('number', digits);
    } else if (starts()) {
      const word = name();
      if (at() !== '(') push('ident', word);
      else {
        step();
        let k = 0;
        while (isSpace(at(k))) k++;
        if (word.toLowerCase() !== 'url' || at(k) === '"' || at(k) === "'") push('function', word);
        else {
          // An address without quotes, up to its closing bracket.
          step(k);
          let out = '';
          let bad = false;
          while (at() !== ')' && at() !== '') {
            if (isSpace(at())) {
              while (isSpace(at())) step();
              if (at() !== ')' && at() !== '') bad = true;
            } else if (/["'(]/.test(at()) || at() < ' ' || at() === '\x7f') {
              bad = true;
              step();
            } else if (escapes()) out += escaped();
            else {
              if (at() === '\\') bad = true;
              out += at();
              step();
            }
          }
          step();
          push(bad ? 'bad' : 'url', out);
        }
      }
    } else if (c === '#' && ((at(1) !== '' && isName(at(1))) || escapes(1))) {
      step();
      push('hash', name());
    } else if (c === '@' && starts(1)) {
      step();
      push('at', name());
    } else if (text.startsWith('<!--', i) || text.startsWith('-->', i)) {
      step(c === '<' ? 4 : 3);
      push('bad', '');
    } else {
      step();
      push(/^[:;,[\](){}]$/.test(c) ? (c as Kind) : 'delim', c);
    }
  }
  return tokens;
}

// ---- Blocks ----

/** A token, or a bracketed group with what it holds; a function is a group with a name. */
type Part = Token | Group;
interface Group {
  kind: 'group';
  open: '(' | '[' | '{';
  name: string | null;
  parts: Part[];
  line: number;
}
const MAX_DEPTH = 24;
const CLOSE = { '(': ')', '[': ']', '{': '}' } as const;

function nestParts(tokens: readonly Token[]): Part[] | null {
  const root: Part[] = [];
  const stack: { parts: Part[]; close: string }[] = [{ parts: root, close: '' }];
  for (const token of tokens) {
    const top = stack.at(-1);
    if (top === undefined) return null;
    const { kind } = token;
    if (kind === 'function' || kind === '(' || kind === '[' || kind === '{') {
      if (stack.length > MAX_DEPTH) return null;
      const open = kind === 'function' ? '(' : kind;
      const group: Group = {
        kind: 'group',
        open,
        name: kind === 'function' ? token.value : null,
        parts: [],
        line: token.line,
      };
      top.parts.push(group);
      stack.push({ parts: group.parts, close: CLOSE[open] });
    } else if (kind === top.close) stack.pop();
    // A bracket that closes nothing is an error wherever it stands.
    else if (kind === ')' || kind === ']' || kind === '}')
      top.parts.push({ ...token, kind: 'bad' });
    else top.parts.push(token);
  }
  return root;
}

const isGroup = (part: Part | undefined): part is Group => part?.kind === 'group';
const blank = (part: Part | undefined): boolean =>
  part?.kind === 'space' || part?.kind === 'comment';
const trim = (parts: readonly Part[]): Part[] => {
  let start = 0;
  let end = parts.length;
  while (start < end && blank(parts[start])) start++;
  while (end > start && blank(parts[end - 1])) end--;
  return parts.slice(start, end);
};
const splitAt = (parts: readonly Part[], kind: ',' | ';'): Part[][] => {
  const out: Part[][] = [[]];
  for (const part of parts) {
    if (part.kind === kind) out.push([]);
    else out.at(-1)?.push(part);
  }
  return out;
};

// ---- Writing ----

const hex = (c: string) => `\\${(c.codePointAt(0) ?? 0xfffd).toString(16)} `;

/** https://drafts.csswg.org/cssom/#serialize-an-identifier */
function writeName(value: string, start = true): string {
  let out = '';
  for (const [i, c] of Array.from(value).entries()) {
    if (c < ' ' || c === '\x7f') out += hex(c);
    else if (start && isDigit(c) && (i === 0 || (i === 1 && value.startsWith('-')))) out += hex(c);
    else if (start && i === 0 && c === '-' && value.length === 1) out += '\\-';
    else if (isName(c)) out += c;
    else out += hex(c);
  }
  return out;
}

/** `<` is always escaped, so no text can end the <style> element the preview puts this in. */
const writeString = (value: string): string =>
  `"${Array.from(value, (c) => (c < ' ' || c === '\x7f' || c === '<' ? hex(c) : c === '"' || c === '\\' ? `\\${c}` : c)).join('')}"`;

function write(parts: readonly Part[]): string {
  return parts
    .map((part) => {
      if (isGroup(part))
        return `${part.name === null ? '' : writeName(part.name)}${part.open}${write(part.parts)}${CLOSE[part.open]}`;
      switch (part.kind) {
        case 'ident':
          return writeName(part.value);
        case 'hash':
          return `#${writeName(part.value, false)}`;
        case 'string':
          return writeString(part.value);
        case 'url':
          return `url(${writeString(part.value)})`;
        case 'percentage':
          return `${part.value}%`;
        case 'dimension': {
          // 1\65 3 is one of the unit "e3", which written plainly would be the number 1e3.
          const unit = part.unit ?? '';
          return (
            part.value +
            (/^e[-+]?\d/i.test(unit)
              ? hex(unit.charAt(0)) + writeName(unit.slice(1), false)
              : writeName(unit))
          );
        }
        case 'comment':
          return '/**/';
        case 'at':
          return `@${writeName(part.value)}`;
        default:
          return part.value;
      }
    })
    .join('');
}

// ---- Rules ----

export const BLOCK_CSS_LIMITS = {
  /** As written by the maker. The 4 KB budget is on the result, gzipped (CP-0008). */
  chars: 32 * 1024,
  gzipBytes: 4 * 1024,
} as const;

const PSEUDO_CLASSES = new Set(
  'hover focus focus-visible focus-within active visited link any-link checked indeterminate enabled disabled open first-child last-child only-child first-of-type last-of-type only-of-type empty target placeholder-shown'.split(
    ' ',
  ),
);
const PSEUDO_ELEMENTS = new Set(
  'before after marker first-line first-letter details-content selection'.split(' '),
);
const NTH = new Set(['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type']);
const LISTS = new Set(['is', 'where', 'not', 'has']);
const OUTSIDE = new Set(['html', 'body', 'head']);

/** Anything that names a file or draws one; url() is judged by its address. */
const LOADERS =
  /^(?:src|image|(?:-[a-z]+-)?image-set|(?:-[a-z]+-)?cross-fade|(?:-[a-z]+-)?element|paint|expression|url-prefix|domain|document)$/;
const DATA_URL = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
/** Old ways to run code from a style, and names every page shares. */
const REFUSED = new Set([
  'behavior',
  '-moz-binding',
  'view-transition-name',
  'view-transition-class',
]);
/** Words the animation shorthand already gives a meaning. */
const ANIMATION_WORDS = new Set(
  'none auto initial inherit unset revert revert-layer linear ease ease-in ease-out ease-in-out step-start step-end infinite normal reverse alternate alternate-reverse forwards backwards both running paused replace add accumulate'.split(
    ' ',
  ),
);
const GROUPS = new Set(['media', 'supports', 'container']);
const MOVING = /^(?:-webkit-)?(?:animation|transition)(?:-|$)|^scroll-behavior$/;

/** The attribute the build puts on a block's outer element; every selector starts from it. */
export const blockScope = (name: string): string => `[data-shell-kind="${name}"]`;
/**
 * For a reader who asks for less motion (§10.3), whatever the maker wrote. In a cascade layer, since
 * an important rule there beats an important one outside every layer. Timed motion ends at once
 * rather than being taken away, so text that fades in is shown; motion that follows the scroll is
 * taken away, which leaves what a browser without it shows.
 */
function stillCss(name: string, scrolled: readonly string[]): string {
  const now =
    'animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;animation-play-state:running!important;transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important;';
  const inside = `${blockScope(name)} *`;
  // A browser that doesn't know ::details-content would drop a whole list that names it.
  const rules = [
    `${['', '::before', '::after', '::marker'].map((part) => inside + part).join(',')}{${now}}`,
    `${inside}::details-content{${now}}`,
    ...scrolled.map((selector) => `${selector}{animation:none!important;}`),
  ];
  return `@layer shell-still{@media (prefers-reduced-motion:reduce){${rules.join('')}}}`;
}

/** Slugs never hold two hyphens, so two makers' names can't meet. */
const animationName = (block: string, name: string): string =>
  `shell-${block.replace('/', '--')}--${name}`;

/**
 * The CSS as the site may use it, and what was left out. Every selector starts inside the block,
 * at-rules are limited to @media, @supports, @container and @keyframes, whose names get the block's
 * prefix, and nothing can load a file. CSS that moves anything ends with the rules that stop it for
 * a reader who asks for less motion.
 */
export function scopeCss(
  source: string,
  name: string,
  firstLine = 1,
): { css: string; removed: FileError[] } {
  const removed: FileError[] = [];
  const drop = (line: number, message: string) => {
    removed.push({ line, message });
  };
  if (source.length > BLOCK_CSS_LIMITS.chars) {
    drop(
      firstLine,
      `the CSS is over ${String(BLOCK_CSS_LIMITS.chars / 1024)} KB, so all of it is removed`,
    );
    return { css: '', removed };
  }
  const parts = nestParts(tokenize(source, firstLine));
  if (parts === null) {
    drop(firstLine, 'the CSS nests too deeply, so all of it is removed');
    return { css: '', removed };
  }

  let moves = false as boolean;
  const scrolled: string[] = [];
  const animations = new Map<string, string>();
  const collect = (list: readonly Part[]): void => {
    for (const [i, part] of list.entries()) {
      if (isGroup(part)) collect(part.parts);
      else if (part.kind === 'at' && part.value.toLowerCase() === 'keyframes') {
        const word = trim(list.slice(i + 1)).at(0);
        if (word !== undefined && !isGroup(word) && ['ident', 'string'].includes(word.kind))
          if (!ANIMATION_WORDS.has(word.value.toLowerCase()) && word.value !== '')
            animations.set(word.value, animationName(name, word.value));
      }
    }
  };
  collect(parts);

  /** Why these parts can't stand in a value or a condition, or null when they can. */
  const unsafe = (list: readonly Part[]): string | null => {
    for (const part of list) {
      if (isGroup(part)) {
        if (part.open === '{') return 'it holds a block';
        const fn = (part.name ?? '').toLowerCase();
        if (LOADERS.test(fn)) return `${fn}() can load a file`;
        if (fn === 'url') {
          const inner = trim(part.parts);
          const only = inner[0];
          if (inner.length !== 1 || only?.kind !== 'string' || !DATA_URL.test(only.value))
            return 'url() may only hold a data:image address';
          continue;
        }
        const inside = unsafe(part.parts);
        if (inside !== null) return inside;
      } else if (part.kind === 'url') {
        if (!DATA_URL.test(part.value)) return 'url() may only hold a data:image address';
      } else if (part.kind === 'bad' || part.kind === 'at') return "it can't be read";
      else if (part.kind === 'delim' && !/^[+\-*/.!=<>%~|^$&?]$/.test(part.value))
        return "it can't be read";
    }
    return null;
  };

  /** One selector, checked piece by piece; null with a reason when it can't be used. */
  const selector = (list: readonly Part[], relative: boolean): string | { reason: string } => {
    const from = trim(list).filter((p) => p.kind !== 'comment');
    if (from.length === 0) return { reason: 'it is empty' };
    let out = '';
    let expecting = true; // a compound must come next
    let i = 0;
    while (i < from.length) {
      const part = from[i];
      if (part === undefined) break;
      if (part.kind === 'space' || (part.kind === 'delim' && /^[>+~]$/.test(part.value))) {
        let combinator = ' ';
        while (i < from.length) {
          const next = from[i];
          if (next?.kind === 'delim' && /^[>+~]$/.test(next.value)) {
            if (combinator !== ' ') return { reason: "it can't be read" };
            combinator = next.value;
          } else if (next?.kind !== 'space') break;
          i++;
        }
        if (out === '' ? !relative || combinator === ' ' : expecting)
          return { reason: 'it starts outside the block' };
        if (i >= from.length) return { reason: "it can't be read" };
        out += combinator;
        expecting = true;
        continue;
      }
      if (isGroup(part)) {
        if (part.open !== '[') return { reason: "it can't be read" };
        const inner = trim(part.parts);
        if (
          inner[0]?.kind !== 'ident' ||
          inner.some(
            (p) =>
              isGroup(p) ||
              !['ident', 'string', 'space', 'delim'].includes(p.kind) ||
              (p.kind === 'delim' && !/^[~^$*=]$/.test(p.value)),
          )
        )
          return { reason: "it can't be read" };
        out += `[${write(inner)}]`;
      } else if (part.kind === 'ident') {
        if (!expecting) return { reason: "it can't be read" };
        if (OUTSIDE.has(part.value.toLowerCase()))
          return { reason: `${part.value} is outside the block` };
        out += writeName(part.value);
      } else if (part.kind === 'delim' && part.value === '*') {
        if (!expecting) return { reason: "it can't be read" };
        out += '*';
      } else if (part.kind === 'delim' && part.value === '.') {
        const next = from[++i];
        if (next?.kind !== 'ident') return { reason: "it can't be read" };
        out += `.${writeName(next.value)}`;
      } else if (part.kind === 'delim' && part.value === '&')
        return { reason: '& can reach outside the block' };
      else if (part.kind === 'hash')
        return { reason: 'each use gets its own ids, so use a class instead' };
      else if (part.kind === ':') {
        const next = from[++i];
        if (next?.kind === ':') {
          const element = from[++i];
          if (
            element?.kind !== 'ident' ||
            !PSEUDO_ELEMENTS.has(element.value.toLowerCase()) ||
            i !== from.length - 1
          )
            return { reason: 'a pseudo-element here isn’t one a block may use' };
          out += `::${element.value.toLowerCase()}`;
        } else if (next?.kind === 'ident') {
          const word = next.value.toLowerCase();
          if (
            !PSEUDO_CLASSES.has(word) &&
            !(i === from.length - 1 && /^(?:before|after)$/.test(word))
          )
            return {
              reason: `:${word} ${/^(?:root|scope|host)$/.test(word) ? 'is outside the block' : 'isn’t one a block may use'}`,
            };
          out += `:${word}`;
        } else if (isGroup(next) && next.name !== null) {
          const word = next.name.toLowerCase();
          if (LISTS.has(word)) {
            const inner = splitAt(next.parts, ',').map((s) => selector(s, word === 'has'));
            const fine: string[] = [];
            for (const one of inner) {
              if (typeof one !== 'string') return one;
              fine.push(one);
            }
            out += `:${word}(${fine.join(',')})`;
          } else if (NTH.has(word)) {
            const bare = trim(next.parts);
            if (
              bare.length === 0 ||
              bare.some(
                (p) =>
                  isGroup(p) ||
                  !['ident', 'number', 'dimension', 'space', 'delim'].includes(p.kind) ||
                  (p.kind === 'ident' && !/^(?:odd|even|-?n(?:-\d+)?)$/i.test(p.value)) ||
                  (p.kind === 'delim' && !/^[+-]$/.test(p.value)),
              )
            )
              return { reason: "it can't be read" };
            out += `:${word}(${write(bare)})`;
          } else if (word === 'lang' || word === 'dir') {
            const bare = trim(next.parts);
            if (bare.length !== 1 || !['ident', 'string'].includes(bare[0]?.kind ?? ''))
              return { reason: "it can't be read" };
            out += `:${word}(${write(bare)})`;
          } else return { reason: `:${word}() isn’t one a block may use` };
        } else return { reason: "it can't be read" };
      } else return { reason: "it can't be read" };
      expecting = false;
      i++;
    }
    return expecting ? { reason: "it can't be read" } : out;
  };

  const declarations = (list: readonly Part[]): string => {
    let out = '';
    let i = 0;
    while (i < list.length) {
      const first = list[i];
      if (first === undefined) break;
      if (blank(first) || first.kind === ';') {
        i++;
        continue;
      }
      const from = i;
      while (i < list.length && list[i]?.kind !== ';' && !isBraces(list[i])) i++;
      if (isBraces(list[i])) {
        i++;
        drop(first.line, 'a rule inside another rule is removed. Write it on its own');
        continue;
      }
      const all = trim(list.slice(from, i));
      const name = all[0];
      const colon = all.findIndex((p) => !blank(p) && p !== name);
      if (name?.kind !== 'ident' || all[colon]?.kind !== ':') {
        drop(first.line, "a declaration that can't be read is removed");
        continue;
      }
      const custom = name.value.startsWith('--');
      const property = custom ? name.value : name.value.toLowerCase();
      const value = trim(all.slice(colon + 1));
      if (REFUSED.has(property) || !(custom || /^-?[a-z]+(?:-[a-z]+)*$/.test(property))) {
        drop(first.line, `${short(property)} is removed, because a block can't use it`);
        continue;
      }
      const reason = value.length === 0 ? (custom ? null : 'it has no value') : unsafe(value);
      if (reason !== null) {
        drop(first.line, `${short(property)} is removed, because ${reason}`);
        continue;
      }
      if (/^(?:-webkit-)?animation(?:-name)?$/.test(property)) rename(value);
      if (MOVING.test(property)) moves = true;
      out += `${writeName(property)}:${write(value)};`;
    }
    return out;
  };
  const rename = (list: Part[]): void => {
    for (const [i, part] of list.entries()) {
      if (isGroup(part) || (part.kind !== 'ident' && part.kind !== 'string')) continue;
      const own = animations.get(part.value);
      if (own !== undefined) list[i] = { kind: 'ident', value: own, line: part.line };
    }
  };

  const rules = (list: readonly Part[]): string => {
    let out = '';
    let i = 0;
    while (i < list.length) {
      const first = list[i];
      if (first === undefined) break;
      if (blank(first) || first.kind === ';') {
        i++;
        continue;
      }
      const from = i;
      if (first.kind === 'at') {
        while (i < list.length && list[i]?.kind !== ';' && !isBraces(list[i])) i++;
        const body = list[i];
        i++;
        const word = first.value.toLowerCase();
        const prelude = trim(list.slice(from + 1, i - 1));
        if (word === 'keyframes' && isBraces(body)) {
          const own = prelude[0];
          const named =
            prelude.length === 1 && own !== undefined && !isGroup(own)
              ? animations.get(own.value)
              : undefined;
          if (named === undefined)
            drop(first.line, '@keyframes is removed, because its name can’t be used');
          else out += `@keyframes ${writeName(named)}{${frames(body.parts)}}`;
        } else if (GROUPS.has(word) && isBraces(body)) {
          const reason = prelude.length === 0 ? 'it has no condition' : unsafe(prelude);
          if (reason !== null) drop(first.line, `@${word} is removed, because ${reason}`);
          else {
            const inner = rules(body.parts);
            if (inner !== '') out += `@${word} ${write(prelude)}{${inner}}`;
          }
        } else drop(first.line, `@${short(word)} is removed, because a block can't use it`);
        continue;
      }
      while (i < list.length && !isBraces(list[i])) i++;
      const body = list[i];
      i++;
      if (!isBraces(body)) {
        drop(first.line, "a rule that can't be read is removed");
        continue;
      }
      const kept: string[] = [];
      for (const one of splitAt(list.slice(from, i - 1), ',')) {
        const checked = selector(one, false);
        if (typeof checked === 'string') kept.push(`${blockScope(name)} ${checked}`);
        else
          drop(
            (trim(one)[0] ?? first).line,
            `the selector ${short(write(trim(one)))} is removed, because ${checked.reason}`,
          );
      }
      if (kept.length === 0) continue;
      const inner = declarations(body.parts);
      if (inner !== '') out += `${kept.join(',')}{${inner}}`;
      if (/(?:^|;)animation-timeline:/.test(inner)) scrolled.push(kept.join(','));
    }
    return out;
  };

  const frames = (list: readonly Part[]): string => {
    let out = '';
    let from = 0;
    for (const [i, part] of list.entries()) {
      if (!isBraces(part)) continue;
      const stops = splitAt(list.slice(from, i), ',').map((s) => trim(s));
      from = i + 1;
      const fine = stops.every((s) => {
        const only = s[0];
        return (
          s.length === 1 &&
          only !== undefined &&
          !isGroup(only) &&
          (only.kind === 'percentage' ||
            (only.kind === 'ident' && /^(?:from|to)$/i.test(only.value)))
        );
      });
      if (!fine) {
        drop(part.line, "a step of @keyframes that can't be read is removed");
        continue;
      }
      out += `${stops.map((s) => write(s)).join(',')}{${declarations(part.parts)}}`;
    }
    return out;
  };

  const css = rules(parts);
  return { css: moves ? css + stillCss(name, scrolled) : css, removed };
}

const isBraces = (part: Part | undefined): part is Group => isGroup(part) && part.open === '{';
const short = (text: string): string => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

// ---- A value for a style attribute ----

const COLOR_FUNCTIONS = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)$/;
const COLOR_NAMES = new Set(
  'currentcolor transparent aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(
    ' ',
  ),
);
const LENGTHS =
  /^(?:px|cm|mm|q|in|pt|pc|r?em|r?ex|r?ch|r?cap|r?ic|r?lh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|fr|deg|rad|grad|turn)$/i;

/** One plain number, length, percentage or colour, written afresh; null for anything else. */
export function plainCssValue(source: string): string | null {
  if (source.length > 100) return null;
  const parts = trim(nestParts(tokenize(source)) ?? []);
  const only = parts[0];
  if (only === undefined || parts.length !== 1) return null;
  if (isGroup(only)) {
    if (!COLOR_FUNCTIONS.test((only.name ?? '').toLowerCase())) return null;
    const fine = only.parts.every(
      (p) =>
        !isGroup(p) &&
        (['number', 'percentage', 'space', ','].includes(p.kind) ||
          (p.kind === 'delim' && p.value === '/') ||
          (p.kind === 'ident' && p.value === 'none') ||
          (p.kind === 'dimension' && /^(?:deg|rad|grad|turn)$/i.test(p.unit ?? ''))),
    );
    return fine ? write([only]) : null;
  }
  if (only.kind === 'number' || only.kind === 'percentage') return write([only]);
  if (only.kind === 'dimension') return LENGTHS.test(only.unit ?? '') ? write([only]) : null;
  if (only.kind === 'hash')
    return /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(only.value)
      ? `#${only.value}`
      : null;
  if (only.kind === 'ident')
    return COLOR_NAMES.has(only.value.toLowerCase()) ? only.value.toLowerCase() : null;
  return null;
}
