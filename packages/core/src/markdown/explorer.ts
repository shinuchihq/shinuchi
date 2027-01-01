import { parse } from 'yaml';
import { escape, shorten, type PlotLabel } from './chart.js';
import {
  calculator,
  display,
  initial,
  paths,
  type Explorer,
  type Slider,
} from './explorer-model.js';
import { formulaMath } from './formula-math.js';

const named = (item: unknown): item is Record<string, unknown> & { label: string } =>
  !!item &&
  typeof item === 'object' &&
  'label' in item &&
  typeof item.label === 'string' &&
  !!item.label.trim();

function validSlider(s: unknown): s is Slider {
  if (!named(s)) return false;
  const { name, min, max, step, start } = s;
  if (
    typeof name !== 'string' ||
    !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) ||
    ['x', 'y', 'pi', 'e', 'constructor', 'prototype'].includes(name)
  )
    return false;
  if (
    typeof min !== 'number' ||
    typeof max !== 'number' ||
    typeof step !== 'number' ||
    typeof start !== 'number' ||
    ![min, max, step, start].every(Number.isFinite)
  )
    return false;
  const position = (start - min) / step;
  return (
    min < max &&
    start >= min &&
    start <= max &&
    step > 0 &&
    step <= max - min &&
    Number.isFinite(max - min) &&
    Math.abs(position - Math.round(position)) < 1e-8
  );
}

export function readExplorer(source: string): Explorer | null {
  try {
    const raw = parse(source, { maxAliasCount: 0, logLevel: 'error' }) as Record<string, unknown>;
    const { mode, description, sliders, formulas } = raw;
    if (mode !== 'values' && mode !== 'plot' && mode !== 'map') return null;
    if (typeof description !== 'string' || !description.trim()) return null;
    if (
      !Array.isArray(sliders) ||
      !sliders.length ||
      sliders.length > 8 ||
      !sliders.every(validSlider)
    )
      return null;
    if (new Set(sliders.map((s) => s.name)).size !== sliders.length) return null;
    if (
      !Array.isArray(formulas) ||
      !formulas.length ||
      formulas.length > (mode === 'map' ? 1 : 4) ||
      !formulas.every(
        (row: unknown): row is Explorer['formulas'][number] =>
          named(row) && typeof row.formula === 'string',
      )
    )
      return null;
    const { xMin = -5, xMax = 5, yMin = -5, yMax = 5, points = [] } = raw;
    if (
      typeof xMin !== 'number' ||
      typeof xMax !== 'number' ||
      typeof yMin !== 'number' ||
      typeof yMax !== 'number' ||
      !(xMin < xMax && yMin < yMax) ||
      !Number.isFinite(xMax - xMin) ||
      !Number.isFinite(yMax - yMin)
    )
      return null;
    if (
      !Array.isArray(points) ||
      points.length > 32 ||
      (points.length && mode !== 'map') ||
      !points.every(
        (p: unknown): p is Explorer['points'][number] =>
          named(p) &&
          typeof p.x === 'number' &&
          p.x >= xMin &&
          p.x <= xMax &&
          typeof p.y === 'number' &&
          p.y >= yMin &&
          p.y <= yMax,
      )
    )
      return null;
    const block = {
      mode,
      description,
      sliders: sliders.map(({ name, label, min, max, step, start }) => ({
        name,
        label,
        min,
        max,
        step,
        start,
      })),
      formulas: formulas.map(({ label, formula }) => ({ label, formula })),
      xMin,
      xMax,
      yMin,
      yMax,
      points: points.map(({ x, y, label }) => ({ x, y, label })),
    } satisfies Explorer;
    calculator(block); // Only valid expressions enter the page.
    return block;
  } catch {
    return null;
  }
}

/** Wider than this, in characters, part of a formula may have to scroll on a phone. */
const WIDE = 16;

/** A wide formula takes a line of its own, and keyboards can reach it to scroll it. */
function math(formula: string) {
  const { pieces, width } = formulaMath(formula);
  const reach = width > WIDE ? ' tabindex="0"' : '';
  return `<span class="shell-formula" role="math" aria-label="${escape(formula)}"${reach}>${pieces.join(' ')}</span>`;
}

export function explorerHtml(block: Explorer, enabled: boolean): string {
  const values = initial(block);
  const compute = calculator(block);
  const controls = block.sliders
    .map((s) => {
      const name = escape(s.label);
      if (!enabled)
        return `<li>${name} (${s.name}) = ${String(s.start)} [${String(s.min)}, ${String(s.max)}], step ${String(s.step)}</li>`;
      return `<label>${name} (${s.name}) <span>${String(s.start)}</span><input type="range" min="${String(s.min)}" max="${String(s.max)}" step="${String(s.step)}" value="${String(s.start)}" disabled></label>`;
    })
    .join('');
  const expressions = block.formulas
    .map(({ label, formula }, i) => {
      const value = display(compute[i]?.(values) ?? NaN);
      const result = block.mode === 'values' ? ` = <output>${value}</output>` : '';
      return `<p>${escape(label)}: ${enabled ? math(formula) : escape(formula)}${result}</p>`;
    })
    .join('');
  const caption = `<p>${escape(block.description)}</p>`;
  const annotations = block.points
    .map((p) => `<li>${escape(p.label)} (${String(p.x)}, ${String(p.y)})</li>`)
    .join('');
  const points = annotations ? '<ul>' + annotations + '</ul>' : '';
  const graph = block.mode === 'values' || !enabled ? '' : explorerSvg(block);
  const classes = 'shell-block shell-block-explorer';
  if (!enabled)
    return `<div class="${classes}">${caption}<ul>${controls}</ul>${expressions}${points}</div>`;
  const { mode, xMin, xMax, yMin, yMax } = block;
  const model = {
    mode,
    xMin,
    xMax,
    yMin,
    yMax,
    sliders: block.sliders.map(({ name, start }) => ({ name, start })),
    formulas: block.formulas.map(({ formula }) => ({ formula })),
  };
  return `<shell-explorer class="${classes}" data-model="${escape(JSON.stringify(model))}">${caption}${graph}${points}${controls}<div aria-live="polite">${expressions}</div></shell-explorer>`;
}

export function explorerPlot(block: Explorer, accent: string, ink: string) {
  const { xMin, xMax, yMin, yMax, mode } = block;
  const compute = calculator(block);
  const input = initial(block);
  const labels: PlotLabel[] = [];
  const parts: string[] = [];
  if (mode === 'values') {
    block.formulas.forEach((row, i) => {
      labels.push({ x: 40, y: 60 + i * 64, text: shorten(row.label, 28), anchor: 'start' });
      labels.push({
        x: 560,
        y: 60 + i * 64,
        text: display(compute[i]?.(input) ?? NaN),
        anchor: 'end',
      });
    });
  } else {
    const x = (value: number) => 60 + ((value - xMin) / (xMax - xMin)) * 480;
    const y = (value: number) => 40 + ((yMax - value) / (yMax - yMin)) * 240;
    for (const [i, path] of paths(block, compute, input).entries()) {
      const dash = ['', '9 5', '3 4', '12 4 3 4'][i];
      const style =
        mode === 'map'
          ? `fill="${i < 4 ? ink : accent}" opacity="${String(0.08 + Math.abs(i - 4) * 0.22)}"`
          : `fill="none" stroke="${i % 2 ? ink : accent}" stroke-width="3"${dash ? ' stroke-dasharray="' + dash + '"' : ''}`;
      if (mode === 'plot' && block.formulas.length > 1) {
        const width = 560 / block.formulas.length;
        const left = 20 + i * width;
        parts.push(`<path d="M${String(left)} 18h34" ${style}/>`);
        labels.push({
          x: left + 40,
          y: 23,
          text: shorten(block.formulas[i]?.label ?? '', Math.floor((width - 40) / 11)),
          anchor: 'start',
        });
      }
      parts.push(`<path data-curve="${String(i)}" d="${path}" ${style}/>`);
    }
    const horizontal = y(Math.max(yMin, Math.min(0, yMax)));
    const vertical = x(Math.max(xMin, Math.min(0, xMax)));
    parts.push(
      `<path d="M60 ${String(horizontal)}H540M${String(vertical)} 40V280" stroke="${ink}" opacity=".55"/>`,
    );
    labels.push(
      { x: 60, y: 305, text: display(xMin), anchor: 'start' },
      { x: 540, y: 305, text: display(xMax), anchor: 'end' },
      { x: 300, y: 305, text: 'x', anchor: 'middle' },
      { x: 50, y: 160, text: 'y', anchor: 'end' },
      { x: 55, y: 45, text: display(yMax), anchor: 'end' },
      { x: 55, y: 280, text: display(yMin), anchor: 'end' },
    );
    for (const point of block.points) {
      const left = x(point.x),
        top = y(point.y);
      parts.push(
        `<circle cx="${String(left)}" cy="${String(top)}" r="5" fill="${ink}" stroke="white" stroke-width="2"/>`,
      );
      labels.push({
        x: left + (left > 300 ? -10 : 10),
        y: top - 6,
        text: shorten(point.label, 13),
        anchor: left > 300 ? 'end' : 'start',
      });
    }
  }
  return { marks: parts.join(''), labels };
}

function explorerSvg(block: Explorer) {
  const { marks, labels } = explorerPlot(block, 'var(--shell-color-accent)', 'currentColor');
  const text = labels
    .map(
      ({ x, y, text, anchor }) =>
        `<text paint-order="stroke" stroke="var(--shell-color-background)" stroke-width="4" x="${String(x)}" y="${String(y)}" text-anchor="${anchor}">${escape(text)}</text>`,
    )
    .join('');
  return `<svg width="100%" viewBox="0 0 600 320" aria-hidden="true" fill="currentColor" font-size="16">${marks}${text}</svg>`;
}
