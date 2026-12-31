// The calculator language in CP-0007. No browser or TeX parser is needed for the arithmetic.
import { describe, expect, it } from 'vitest';
import { parseFormula } from '../src/markdown/formula.js';

describe('explorer arithmetic', () => {
  it('reuses one parsed formula for different coordinates and slider settings', () => {
    const f = parseFormula('gain * x^2 + y / 2', ['gain', 'x', 'y']);
    expect(f({ gain: 2, x: 3, y: 4 })).toBe(20);
    expect(f({ gain: -1, x: 2, y: 3 })).toBe(-2.5);
  });

  it.each([
    ['-2^2', -4],
    ['(-2)^2', 4],
    ['2^-3', 0.125],
    ['2^3^2', 512],
    ['8/4/2', 1],
    ['4-2-1', 1],
    ['3 + 2 * (4 - 1)', 9],
    ['+.25 + 1.5e-2', 0.265],
  ] as const)('evaluates %s in mathematical order', (text, expected) => {
    expect(parseFormula(text, [])({})).toBeCloseTo(expected);
  });
});

it.each([
  ['exp(log(3))', 3],
  ['sqrt(4)+abs(-2)', 4],
  ['sin(pi/2) + cos(0)', 2],
  ['tan(pi/4)', 1],
  ['tanh(0)', 0],
  ['log(e)', 1],
  ['min(7, 4, max(2, 3))', 3],
  ['round(3.8) + floor(1.9) - ceil(1.1)', 3],
  ['sigmoid(0)', 0.5],
  ['sigmoid(-1000)', 0],
  ['relu(-2)', 0],
  ['relu(7)', 7],
  ['softplus(0)', 0.6931471805599453],
  ['softplus(1000)', 1000],
] as const)('computes %s', (text, expected) => {
  expect(parseFormula(text, [])({})).toBeCloseTo(expected, 12);
});

it.each([
  '',
  '1..2',
  '2x',
  '2 x',
  'x+',
  '()',
  '(x',
  'x)',
  'x,y',
  '1e999',
  '1e',
  'x=2',
  '0x10',
  'Math.cos(x)',
  'window',
  'constructor(1)',
  '__proto__',
  'toString()',
  'sqrt()',
  'sin(x,2)',
  'min()',
  'max(2,)',
  'fetch(x)',
  'y',
  'x;alert(1)',
  'x[1]',
  'x.y',
  'x**2',
  '2/*3*/+1',
])('rejects %s instead of evaluating a prefix or another language', (source) => {
  expect(() => parseFormula(source, ['x'])).toThrow(SyntaxError);
});

it('bounds work before parsing a deeply nested expression', () => {
  expect(() => parseFormula('('.repeat(20000) + '0' + ')'.repeat(20000), [])).toThrow(SyntaxError);
});

it('leaves holes in plots for undefined results', () => {
  const f = parseFormula('sqrt(x) / x', ['x']);
  expect(f({ x: -1 })).toBeNaN();
  expect(f({ x: 0 })).toBeNaN();
  expect(f({ x: 4 })).toBe(0.5);
});
