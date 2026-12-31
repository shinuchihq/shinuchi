// CP-0007. Shared with the browser. No Markdown, YAML or HTML in the reader's calculator.
import { parseFormula } from './formula.js';

export interface Slider {
  name: string;
  label: string;
  min: number;
  max: number;
  step: number;
  start: number;
}

export interface Explorer {
  mode: 'values' | 'plot' | 'map';
  description: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  points: { x: number; y: number; label: string }[];
  sliders: Slider[];
  formulas: { label: string; formula: string }[];
}

export type Model = Pick<Explorer, 'mode' | 'xMin' | 'xMax' | 'yMin' | 'yMax'> & {
  sliders: Pick<Slider, 'name' | 'start'>[];
  formulas: { formula: string }[];
};
export function calculator(block: Model) {
  const names = block.sliders.map((s) => s.name);
  if (block.mode !== 'values') names.push('x');
  if (block.mode === 'map') names.push('y');
  return block.formulas.map((row) => parseFormula(row.formula, names));
}

export const initial = (block: Explorer) =>
  Object.fromEntries(block.sliders.map((s) => [s.name, s.start]));

export function display(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(7))) : 'Undefined';
}

// Plot and map use the same 480 × 240 rectangle. Each path can be updated in place
// without asking the browser to parse HTML or recreate the controls on every input.
export function paths(
  block: Model,
  formulas: ReturnType<typeof calculator>,
  values: Record<string, number>,
) {
  const { xMin, xMax, yMin, yMax } = block;
  const input = { ...values, x: 0, y: 0 };
  if (block.mode === 'map') {
    const bands = Array<string>(9).fill('');
    const f = formulas[0];
    if (!f) return bands;
    for (let row = 0; row < 24; row++) {
      input.y = yMax - (yMax - yMin) * ((row + 0.5) / 24);
      for (let col = 0; col < 48; col++) {
        input.x = xMin + (xMax - xMin) * ((col + 0.5) / 48);
        const v = f(input);
        if (!Number.isFinite(v)) continue;
        // Nine fixed bands around zero keep colours comparable while a slider moves.
        const band = Math.round(4 + 4 * Math.tanh(v));
        bands[band] =
          (bands[band] ?? '') +
          'M' +
          String(60 + 10 * col) +
          ' ' +
          String(40 + 10 * row) +
          'h10v10h-10Z';
      }
    }
    return bands;
  }
  return formulas.map((f) => {
    let path = '';
    let pen = 'M';
    for (let i = 0; i <= 240; i++) {
      input.x = xMin + (xMax - xMin) * (i / 240);
      const v = f(input);
      if (!Number.isFinite(v) || v < yMin || v > yMax) {
        pen = 'M';
        continue;
      }
      const top = 40 + ((yMax - v) / (yMax - yMin)) * 240;
      path += pen + String(60 + i * 2) + ' ' + String(Math.round(top * 10) / 10);
      pen = 'L';
    }
    return path;
  });
}
