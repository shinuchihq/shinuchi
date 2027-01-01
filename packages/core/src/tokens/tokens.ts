// design.json → CSS custom properties (Interfaces tab, Design tokens; Theme and visuals tab). The
// build writes the tokens on :root with `color-scheme: light dark`, and repeats the colour tokens
// inside `@media (prefers-color-scheme: dark)` with the dark values.
import type { Settings } from '../settings/schemas.js';
import { lookTokens } from '../looks/css.js';
import { systemStacks } from '../looks/fonts.js';
import type { Look } from '../looks/looks.js';
import { textSteps } from './fluid.js';
import type { Palette } from '../types.js';

const SYSTEM_STACKS = {
  body: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif",
  heading:
    "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', Ubuntu, Cantarell, 'Helvetica Neue', Arial, sans-serif",
  mono: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
} as const;

/** Steps −1 to 5 for each scale (Theme and visuals tab, Type and spacing scales). */
const SCALES: Record<'small' | 'medium' | 'large', readonly string[]> = {
  small: [
    'clamp(0.833rem, 0.811rem + 0.111vw, 0.900rem)',
    'clamp(1.000rem, 0.958rem + 0.208vw, 1.125rem)',
    'clamp(1.200rem, 1.131rem + 0.344vw, 1.406rem)',
    'clamp(1.440rem, 1.334rem + 0.530vw, 1.758rem)',
    'clamp(1.728rem, 1.572rem + 0.782vw, 2.197rem)',
    'clamp(2.074rem, 1.849rem + 1.122vw, 2.747rem)',
    'clamp(2.488rem, 2.173rem + 1.575vw, 3.433rem)',
  ],
  medium: [
    'clamp(0.885rem, 0.847rem + 0.191vw, 1.000rem)',
    'clamp(1.063rem, 1.000rem + 0.313vw, 1.250rem)',
    'clamp(1.275rem, 1.179rem + 0.479vw, 1.563rem)',
    'clamp(1.530rem, 1.389rem + 0.705vw, 1.953rem)',
    'clamp(1.836rem, 1.634rem + 1.009vw, 2.441rem)',
    'clamp(2.203rem, 1.920rem + 1.414vw, 3.052rem)',
    'clamp(2.644rem, 2.254rem + 1.951vw, 3.815rem)',
  ],
  large: [
    'clamp(0.938rem, 0.906rem + 0.157vw, 1.032rem)',
    'clamp(1.125rem, 1.042rem + 0.417vw, 1.375rem)',
    'clamp(1.350rem, 1.189rem + 0.805vw, 1.833rem)',
    'clamp(1.620rem, 1.346rem + 1.372vw, 2.443rem)',
    'clamp(1.944rem, 1.506rem + 2.188vw, 3.257rem)',
    'clamp(2.333rem, 1.663rem + 3.348vw, 4.341rem)',
    'clamp(2.799rem, 1.803rem + 4.979vw, 5.787rem)',
  ],
};

const SPACE = ['0.25rem', '0.5rem', '0.75rem', '1rem', '1.5rem', '2rem', '3rem', '4rem'];
const COLOR_KEYS: readonly (keyof Palette)[] = ['background', 'text', 'muted', 'accent', 'border'];

const colorLines = (palette: Palette): string[] =>
  COLOR_KEYS.map((key) => `  --shell-color-${key}: ${palette[key].toLowerCase()};`);

export function tokensCss(design: Settings['design'], look: Look | null = null): string {
  const steps = look === null ? SCALES[design.scale] : textSteps(look.size.text);
  const stacks = look === null ? SYSTEM_STACKS : systemStacks(look.headline);
  const lines = [
    ':root {',
    '  color-scheme: light dark;',
    ...colorLines(design.colors.light),
    // A chosen web font sets its own variable through Astro's fonts API (Build tab, Fonts).
    ...(design.fonts.body === null ? [`  --shell-font-body: ${stacks.body};`] : []),
    ...(design.fonts.heading === null ? [`  --shell-font-heading: ${stacks.heading};`] : []),
    `  --shell-font-mono: ${SYSTEM_STACKS.mono};`,
    ...steps.map((value, index) => `  --shell-step-${String(index - 1)}: ${value};`),
    ...SPACE.map((value, index) => `  --shell-space-${String(index + 1)}: ${value};`),
    `  --shell-measure: ${String(design.measure)}ch;`,
    `  --shell-radius: ${String(design.radius)}px;`,
    ...(look === null
      ? []
      : Object.entries(lookTokens(look)).map(([name, value]) => `  ${name}: ${value};`)),
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    ...colorLines(design.colors.dark).map((line) => `  ${line}`),
    '  }',
    '}',
  ];
  return `${lines.join('\n')}\n`;
}
