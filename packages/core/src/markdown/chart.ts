// CP-0007. The editor, the Markdown renderer and the still image share one interpretation
// of the two columns. Keep this module browser-safe for the preview worker.
import { parse, stringify } from 'yaml';

export interface Chart {
  type: 'line' | 'bar' | 'scatter' | 'area';
  x: string;
  y: string;
  description: string;
  data: string;
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function chartFields(source: string): (Chart & { extra: string }) | null {
  try {
    // https://eemeli.org/yaml/ — a chart has no reason to expand YAML aliases.
    const value: unknown = parse(source, { maxAliasCount: 0, logLevel: 'error' });
    if (!value || typeof value !== 'object') return null;
    const { type, x, y, description, data, ...other } = value as Record<string, unknown>;
    if (type !== 'line' && type !== 'bar' && type !== 'scatter' && type !== 'area') return null;
    if (
      typeof x !== 'string' ||
      typeof y !== 'string' ||
      typeof description !== 'string' ||
      typeof data !== 'string' ||
      !x.trim() ||
      !y.trim() ||
      !description.trim() ||
      !data.trim()
    )
      return null;
    return {
      type,
      x,
      y,
      description,
      data,
      extra: Object.keys(other).length ? stringify(other, { lineWidth: 0 }) : '',
    };
  } catch {
    return null;
  }
}

export function readChart(source: string): Chart | null {
  const fields = chartFields(source);
  if (!fields) return null;
  const { type, x, y, description, data } = fields;
  const chart = { type, x, y, description, data };
  const rows = chartRows(chart);
  const numeric = (v: string) => decimal.test(v) && Number.isFinite(Number(v));
  if (
    rows.length > 200 ||
    rows.some(
      ([label, number]) => !label || !numeric(number) || (type === 'scatter' && !numeric(label)),
    )
  )
    return null;
  return chart;
}

export function chartRows({ data }: Chart): [string, string][] {
  return data
    .replace(/^\s*\n|\n\s*$/g, '')
    .split(/\r?\n/)
    .map((line) => {
      const cells = line.split(line.includes('\t') ? '\t' : ',');
      return [cells[0]?.trim() ?? '', cells.length === 2 ? (cells[1]?.trim() ?? '') : ''];
    });
}

export const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function chartTable(chart: Chart): string {
  const rows = chartRows(chart)
    .map(([label, value]) => `<tr><td>${escape(label)}</td><td>${escape(value)}</td></tr>`)
    .join('');
  return `<table><thead><tr><th scope="col">${escape(chart.x)}</th><th scope="col">${escape(chart.y)}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export interface PlotLabel {
  x: number;
  y: number;
  text: string;
  anchor: 'start' | 'middle' | 'end';
}

const coordinate = (n: number) => String(Math.round(n * 100) / 100);
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
export function shorten(s: string, count: number) {
  const parts = Array.from(graphemes.segment(s), (part) => part.segment);
  return parts.length > count ? parts.slice(0, count - 1).join('') + '…' : s;
}
const tick = (n: number) => String(Number(n.toPrecision(3)));

// Scale first so even a range from -1e308 to 1e308 has a finite span.
function scale(values: number[], start: number, end: number) {
  const size = Math.max(...values.map(Math.abs)) || 1;
  const low = Math.min(...values) / size;
  const high = Math.max(...values) / size;
  return (value: number) =>
    low === high
      ? (start + end) / 2
      : start + (end - start) * ((value / size - low) / (high - low));
}

/** Same view box and geometry on the web and in the 960 px still (§11). */
export function plot(chart: Chart, accent: string, ink: string) {
  const rows = chartRows(chart);
  const labels: PlotLabel[] = [
    { x: 82, y: 21, text: shorten(chart.y, 30), anchor: 'start' },
    { x: 318, y: 307, text: shorten(chart.x, 30), anchor: 'middle' },
  ];
  const values = rows.map(([, v]) => Number(v));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values) || (min === 0 ? 1 : 0);
  const y = scale([min, max], 244, 42);
  const base = y(0);
  const parts: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const value = min * (1 - i / 4) + max * (i / 4);
    const height = y(value);
    labels.push({ x: 74, y: height + 5, text: tick(value), anchor: 'end' });
    parts.push(`<path d="M82 ${coordinate(height)}H554" stroke="${ink}" opacity=".2"/>`);
  }
  parts.push(`<path d="M82 ${coordinate(base)}H554" stroke="${ink}"/>`);
  const step = 472 / rows.length;
  const scatter = chart.type === 'scatter';
  const xs = rows.map(([v], i) => (scatter ? Number(v) : i));
  const x = scale(xs, 82 + (scatter ? 0 : step / 2), 554 - (scatter ? 0 : step / 2));
  const points = rows.map(([label, value], i) => {
    const left = x(xs[i] ?? 0);
    const top = y(Number(value));
    if (!scatter && i % Math.ceil(rows.length / 5) === 0) {
      labels.push({ x: left, y: 272, text: shorten(label, 8), anchor: 'middle' });
    }
    if (chart.type === 'bar') {
      parts.push(
        `<rect x="${coordinate(left - step * 0.34)}" y="${coordinate(Math.min(base, top))}" width="${coordinate(step * 0.68)}" height="${coordinate(Math.abs(top - base))}" fill="${accent}"/>`,
      );
    } else {
      parts.push(
        `<circle cx="${coordinate(left)}" cy="${coordinate(top)}" r="4" fill="${accent}"/>`,
      );
    }
    return `${coordinate(left)},${coordinate(top)}`;
  });
  if (scatter) {
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    for (let i = 0; i <= (lo === hi ? 0 : 4); i++) {
      const value = lo * (1 - i / 4) + hi * (i / 4);
      labels.push({ x: x(value), y: 272, text: tick(value), anchor: 'middle' });
    }
  } else if (chart.type !== 'bar') {
    if (chart.type === 'area') {
      parts.push(
        `<polygon points="${coordinate(x(0))},${coordinate(base)} ${points.join(' ')} ${coordinate(x(rows.length - 1))},${coordinate(base)}" fill="${accent}" opacity=".2"/>`,
      );
    }
    parts.push(
      `<polyline points="${points.join(' ')}" stroke="${accent}" stroke-width="3" stroke-linejoin="round" fill="none"/>`,
    );
  }
  return { marks: parts.join(''), labels };
}

export function chartHtml(chart: Chart, enabled: boolean): string {
  const table = chartTable(chart);
  const caption = `<figcaption>${escape(chart.description)}</figcaption>`;
  const figure = '<figure class="shell-block shell-block-chart">';
  if (!enabled) return figure + caption + table + '</figure>';
  const { marks, labels } = plot(chart, 'var(--shell-color-accent)', 'currentColor');
  const text = labels
    .map(
      ({ x, y, anchor, text }) =>
        `<text x="${coordinate(x)}" y="${coordinate(y)}" text-anchor="${anchor}">${escape(text)}</text>`,
    )
    .join('');
  const svg = `<svg width="100%" viewBox="0 0 600 320" aria-hidden="true" fill="currentColor" font-size="16" font-family="var(--shell-font-heading)">${marks}${text}</svg>`;
  return `${figure}${caption}${svg}<details><summary>View data</summary>${table}</details></figure>`;
}
