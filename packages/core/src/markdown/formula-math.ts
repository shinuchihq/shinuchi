// CP-0007. Sets a formula the calculator accepted (formula.ts) as MathML: fractions, powers and
// roots, as a textbook prints them. Runs in the build and the editor's preview, never for a reader.
import { escape } from './chart.js';

interface Part {
  html: string;
  /** How tightly it holds together: a sum, a signed part, a product, a fraction, a power, one piece. */
  binds: 1 | 2 | 3 | 4 | 5 | 6;
  /** What it starts and ends with, which decides whether a product needs its sign. */
  start: string;
  end: string;
  /** About how many characters wide it prints. */
  width: number;
}

const op = (sign: string) => `<mo form="infix" lspace="0.25em" rspace="0.25em">${sign}</mo>`;
const row = (html: string) => `<mrow>${html}</mrow>`;
const fences: Record<string, [string, string]> = {
  abs: ['|', '|'],
  floor: ['⌊', '⌋'],
  ceil: ['⌈', '⌉'],
};

function fenced(html: string, [open, close] = ['(', ')']): string {
  return row(`<mo form="prefix">${open}</mo>${html}<mo form="postfix">${close}</mo>`);
}

function atLeast(part: Part, binds: number): Part {
  if (part.binds >= binds) return part;
  return { html: fenced(part.html), binds: 6, start: '(', end: ')', width: part.width + 2 };
}

/** The sign stays where leaving it out would misread: 2 × 3, angle × x, or n × (x + 1). */
function times(left: Part, right: Part): string {
  const needed =
    right.start === 'digit' ||
    left.end === 'word' ||
    (left.end === 'letter' && (right.start === 'word' || right.start === '('));
  return needed ? op('×') : '<mspace width="0.17em"/>';
}

function name(token: string): Part {
  const [first = '', ...rest] = token.split('_');
  const below = rest.join('_');
  const letter = token === 'pi' ? 'π' : first;
  const html = `<mi>${letter}</mi>`;
  const kind = letter.length === 1 ? 'letter' : 'word';
  return {
    html: below ? `<msub>${html}<mtext>${below}</mtext></msub>` : html,
    binds: 6,
    start: kind,
    end: kind,
    width: letter.length + below.length,
  };
}

/**
 * A formula's MathML, one piece for each part of its outermost sum so that it can wrap between
 * them, and the width of the widest piece. Only give it what parseFormula has accepted, and name
 * the whole formula on the element around the pieces, which are hidden from screen readers.
 */
export function formulaMath(source: string): { pieces: string[]; width: number } {
  const tokens =
    source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*|\S/g) ?? [];
  let index = 0;
  const take = (token: string) => tokens[index] === token && !!++index;

  function call(fn: string): Part {
    const args = [total()];
    while (take(',')) args.push(total());
    index++; // The closing bracket.
    const [first] = args as [Part];
    const width = args.reduce((sum, arg) => sum + arg.width + 1, 1);
    const whole = (html: string, extra = 0): Part => ({
      html,
      binds: 6,
      start: 'name',
      end: ')',
      width: width + extra,
    });
    if (fn === 'sqrt') return whole(`<msqrt>${first.html}</msqrt>`);
    if (fn === 'exp')
      return { ...whole(`<msup><mi>e</mi>${row(first.html)}</msup>`), binds: 5, start: 'letter' };
    if (fences[fn]) return whole(fenced(first.html, fences[fn]));
    const inside = args.map((arg) => arg.html).join('<mo separator="true">,</mo>');
    return whole(row(`<mi>${fn}</mi>${fenced(inside)}`), fn.length);
  }

  function primary(): Part {
    const token = tokens[index++] ?? '';
    if (token === '(') {
      const inner = total();
      index++; // Brackets come back where the printed formula needs them.
      return inner;
    }
    if (/^[\d.]/.test(token))
      return {
        html: `<mn>${escape(token)}</mn>`,
        binds: 6,
        start: 'digit',
        end: 'digit',
        width: token.length,
      };
    return take('(') ? call(token) : name(token);
  }

  function unary(): Part {
    if (take('+')) return unary();
    if (take('-')) {
      const inner = atLeast(unary(), 3);
      const html = row(`<mo form="prefix">−</mo>${inner.html}`);
      return { ...inner, html, binds: 2, start: '-', width: inner.width + 1 };
    }
    const base = primary();
    if (!take('^')) return base;
    const power = unary();
    const under = atLeast(base, 6);
    return {
      html: `<msup>${row(under.html)}${row(power.html)}</msup>`,
      binds: 5,
      start: under.start,
      end: ')',
      width: under.width + power.width,
    };
  }

  function product(): Part {
    let left = unary();
    for (;;) {
      if (take('/')) {
        const below = unary();
        left = {
          html: `<mfrac>${row(left.html)}${row(below.html)}</mfrac>`,
          binds: 4,
          start: 'fraction',
          end: 'fraction',
          width: Math.max(left.width, below.width),
        };
      } else if (take('*')) {
        const first = atLeast(left, 2);
        const right = atLeast(unary(), 3);
        left = {
          html: first.html + times(first, right) + right.html,
          binds: first.binds === 2 ? 2 : 3,
          start: first.start,
          end: right.end,
          width: first.width + right.width + 2,
        };
      } else return left;
    }
  }

  function sum(): Part[] {
    const parts = [product()];
    for (;;) {
      const sign = take('+') ? '+' : take('-') ? '−' : '';
      if (!sign) return parts;
      // A bracketed sum keeps its brackets after a minus; a signed part always does.
      const next = product();
      const part = atLeast(next, next.binds === 1 && sign === '+' ? 1 : 3);
      parts.push({ ...part, html: op(sign) + part.html, width: part.width + 2 });
    }
  }

  function total(): Part {
    const parts = sum();
    const [first] = parts as [Part];
    if (parts.length === 1) return first;
    return {
      html: parts.map((part) => part.html).join(''),
      binds: 1,
      start: first.start,
      end: parts.at(-1)?.end ?? '',
      width: parts.reduce((width, part) => width + part.width, 0),
    };
  }

  const parts = sum();
  return {
    pieces: parts.map(
      (part) => `<math displaystyle="true" aria-hidden="true">${row(part.html)}</math>`,
    ),
    width: Math.max(...parts.map((part) => part.width)),
  };
}
