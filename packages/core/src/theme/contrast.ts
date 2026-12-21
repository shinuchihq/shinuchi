// The contrast check (§10.3, §17.2; Theme and visuals tab, Colour tokens). For both palettes:
// text, muted and accent on the background and on the surface (4.5:1), the background on the accent
// for buttons (4.5:1), and the border on the background (3:1). A failing pair names the nearest
// passing colour, found by moving the failing colour's lightness in OKLCH.
import type { Palette } from '../types.js';

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b]
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** WCAG 2.2 relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** color-mix(in srgb, text 5%, background): the surface of code spans, callouts and the subscribe box. */
export function surface(palette: Palette): string {
  const t = hexToRgb(palette.text);
  const b = hexToRgb(palette.background);
  return rgbToHex([0, 1, 2].map((i) => 0.05 * (t[i] ?? 0) + 0.95 * (b[i] ?? 0)) as Rgb);
}

// OKLCH, for moving lightness alone (Björn Ottosson's OKLab).
function toOklch(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

function fromOklch([L, C, h]: [number, number, number]): string {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => {
    const v = Math.min(1, Math.max(0, c));
    return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  }) as Rgb;
  return rgbToHex(rgb);
}

/** The colour nearest to `color`, by OKLCH lightness alone, that passes every check given. */
export function nearestPassing(
  color: string,
  checks: readonly { against: string; needs: number }[],
): string | null {
  const [L, C, h] = toOklch(color);
  const passes = (hex: string) => checks.every((c) => contrast(hex, c.against) >= c.needs);
  for (let step = 0.005; step <= 1; step += 0.005) {
    for (const candidate of [L - step, L + step]) {
      if (candidate < 0 || candidate > 1) continue;
      const hex = fromOklch([candidate, C, h]);
      if (passes(hex)) return hex;
    }
  }
  return null;
}

interface ContrastPair {
  /** What the colour was measured against, in words, such as "the background". */
  against: string;
  otherColor: string;
  ratio: number;
  needs: number;
}

/** One palette colour that fails one or more pairs, with one suggestion that passes them all. */
export interface ContrastFailure {
  mode: 'light' | 'dark';
  key: keyof Palette;
  color: string;
  pairs: ContrastPair[];
  suggestion: string | null;
}

function checkPalette(mode: 'light' | 'dark', p: Palette): ContrastFailure[] {
  const surf = surface(p);
  const checks: [keyof Palette, string, string, number][] = [
    ['text', 'the background', p.background, 4.5],
    ['muted', 'the background', p.background, 4.5],
    ['accent', 'the background', p.background, 4.5],
    ['text', 'the surface', surf, 4.5],
    ['muted', 'the surface', surf, 4.5],
    ['accent', 'the surface', surf, 4.5],
    // Buttons: the background colour as text on an accent fill.
    ['accent', 'button text', p.background, 4.5],
    ['border', 'the background', p.background, 3],
  ];
  const failures: ContrastFailure[] = [];
  for (const key of ['text', 'muted', 'accent', 'border'] as const) {
    const mine = checks.filter(([k]) => k === key);
    const pairs = mine
      .map(([, against, other, needs]) => ({
        against,
        otherColor: other,
        ratio: contrast(p[key], other),
        needs,
      }))
      .filter((pair) => pair.ratio < pair.needs);
    if (pairs.length === 0) continue;
    const suggestion = nearestPassing(
      p[key],
      mine.map(([, , other, needs]) => ({ against: other, needs })),
    );
    failures.push({ mode, key, color: p[key], pairs, suggestion });
  }
  return failures;
}

export function contrastMessage(f: ContrastFailure): string {
  const measured = f.pairs
    .map(
      (pair) =>
        `${pair.ratio.toFixed(2)}:1 against ${pair.against} (${pair.otherColor}), which needs ${String(pair.needs)}:1`,
    )
    .join('; ');
  const fix = f.suggestion === null ? '' : ` The nearest colour that passes is ${f.suggestion}.`;
  return `src/settings/design.json → colors.${f.mode}.${f.key}: ${f.color} measures ${measured}.${fix}`;
}

export function checkContrast(colors: { light: Palette; dark: Palette }): ContrastFailure[] {
  return [...checkPalette('light', colors.light), ...checkPalette('dark', colors.dark)];
}
