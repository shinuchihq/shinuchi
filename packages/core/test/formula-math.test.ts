import { expect, it } from 'vitest';
import { formulaMath } from '../src/markdown/formula-math.js';

/** The printed formula as text: {top; bottom} for a fraction, ^{base; power} and √{root}. */
const printed = (source: string) =>
  formulaMath(source)
    .pieces.join('')
    .replace(/<\/mrow><mrow>/g, '; ')
    .replace(/<\/mi><mrow>/g, '; ')
    .replace(/<mfrac>/g, '{')
    .replace(/<msup>/g, '^{')
    .replace(/<msqrt>/g, '√{')
    .replace(/<\/(?:mfrac|msup|msqrt)>/g, '}')
    .replace(/<mspace[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, '');

it.each([
  ['n * 2', 'n×2'],
  ['2 * n', '2 n'],
  ['angle * x', 'angle×x'],
  ['n * (x + 1)', 'n×(x+1)'],
  ['(a + b) * (a - b)', '(a+b) (a−b)'],
  ['pi * x / 6.21', '{π x; 6.21}'],
  ['(1 + x) / (2 * y)', '{1+x; 2 y}'],
  ['(384 / moon)^3', '^{({384; moon}); 3}'],
  ['-x^2', '−^{x; 2}'],
  ['(-x)^2', '^{(−x); 2}'],
  ['(x^2)^3', '^{(^{x; 2}); 3}'],
  ['x^(n + 1)', '^{x; n+1}'],
  ['-(a + b) * 2', '−(a+b)×2'],
  ['sqrt(x + 1) * 2', '√{x+1}×2'],
  ['exp(-x)', '^{e; −x}'],
  ['abs(x - 1)', '|x−1|'],
  ['max(x, 0)', 'max; (x,0)'],
])('prints %s as a textbook does', (source, expected) => {
  expect(printed(source)).toBe(expected);
});

it.each([
  ['a - (b - c)', 'a−(b−c)'],
  ['a - (b + c) * 2', 'a−(b+c)×2'],
  ['a + -b', 'a+(−b)'],
  ['2 * -b', '2 (−b)'],
  ['a * (b + c) / d', '{a×(b+c); d}'],
  ['a / b / c', '{{a; b}; c}'],
  ['(a / b)^2', '^{({a; b}); 2}'],
])('keeps the brackets %s needs', (source, expected) => {
  expect(printed(source)).toBe(expected);
});

it('splits the outermost sum into pieces that can wrap, and measures the widest', () => {
  const tide = formulaMath(
    '1.2 * (384 / moon)^3 * cos(pi * x / 6.21) + 0.55 * cos(pi * x / 6.21 - pi * angle / 90)',
  );
  expect(tide.pieces).toHaveLength(2);
  expect(tide.pieces[1]).toMatch(/^<math [^>]+><mrow><mo form="infix"[^>]*>\+<\/mo>/);
  expect(tide.width).toBeGreaterThan(formulaMath('n * 2').width);
});
