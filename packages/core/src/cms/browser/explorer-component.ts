// https://sveltiacms.app/docs/api/editor-components
// https://sveltiacms.app/docs/fields/list and https://sveltiacms.app/docs/fields/number
import { parse, stringify } from 'yaml';
import { readExplorer } from '../../markdown/explorer.js';

const text = (name: string, label: string) => ({ name, label, widget: 'string', required: true });
const number = (name: string, label: string, required = true) => ({
  name,
  label,
  widget: 'number',
  value_type: 'float',
  step: 'any',
  required,
});
const label = text('label', 'Label');
const axes = ['xMin', 'xMax', 'yMin', 'yMax'];
// Sveltia sorts nested keys when the dialog saves. Keep a single spelling
// for both the initial insertion and subsequent edits.
function ordered(items: unknown, keys: string[]) {
  if (!Array.isArray(items)) return items;
  return items.map((item: Record<string, unknown>) =>
    Object.fromEntries([
      ...keys.map((k): [string, unknown] => [k, item[k]]),
      ...Object.entries(item).filter(([k]) => !keys.includes(k)),
    ]),
  );
}
export const explorerComponent = {
  id: 'explorer',
  label: 'Explorer',
  icon: 'tune',
  mode: 'dialog',
  summary: '{{description}}',
  fields: [
    {
      name: 'mode',
      label: 'Show',
      widget: 'select',
      required: true,
      default: 'values',
      options: ['values', 'plot', 'map'],
    },
    {
      ...text('description', 'Description'),
      hint: 'Describe what readers can try and what the starting values show.',
    },
    {
      name: 'sliders',
      label: 'Sliders',
      widget: 'list',
      required: true,
      min: 1,
      max: 8,
      collapsed: false,
      fields: [
        {
          ...text('name', 'Name in formulas'),
          hint: 'Start with a letter. Leave x, y, e and pi for the formulas.',
        },
        label,
        number('min', 'Minimum'),
        number('max', 'Maximum'),
        number('step', 'Step'),
        number('start', 'Starting value'),
      ],
    },
    {
      name: 'formulas',
      label: 'Formulas',
      widget: 'list',
      required: true,
      min: 1,
      max: 4,
      collapsed: false,
      hint: 'Use slider names for values, x for plots and one formula in x and y for a map.',
      fields: [label, text('formula', 'Formula')],
    },
    number('xMin', 'Left edge', false),
    number('xMax', 'Right edge', false),
    number('yMin', 'Bottom edge', false),
    number('yMax', 'Top edge', false),
    {
      name: 'points',
      label: 'Points on the map',
      widget: 'list',
      required: false,
      max: 32,
      fields: [number('x', 'x'), number('y', 'y'), label],
    },
    { name: 'extra', widget: 'hidden', required: false },
    { name: 'original', widget: 'hidden', required: false },
  ],
  pattern: /^```block[ \t]+explorer[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/m,
  fromBlock: (match: RegExpMatchArray) => {
    const source = match[1] ?? '';
    if (!readExplorer(source)) return { original: match[0] };
    const raw = parse(source, { maxAliasCount: 0 }) as Record<string, unknown>;
    const known = ['mode', 'description', 'sliders', 'formulas', ...axes, 'points'];
    const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !known.includes(key)));
    return {
      ...Object.fromEntries(Object.entries(raw).filter(([key]) => known.includes(key))),
      extra: Object.keys(extra).length ? stringify(extra, { lineWidth: 0 }) : '',
    };
  },
  toBlock: ({
    mode = 'values',
    description,
    sliders,
    formulas,
    points,
    extra,
    original,
    ...rest
  }: Record<string, unknown>) => {
    if (typeof original === 'string' && !description) return original;
    const result: Record<string, unknown> = {
      mode,
      description,
      sliders: ordered(sliders, ['name', 'label', 'min', 'max', 'step', 'start']),
      formulas: ordered(formulas, ['label', 'formula']),
    };
    for (const key of axes) {
      if (rest[key] !== null && rest[key] !== undefined && rest[key] !== '')
        result[key] = rest[key];
    }
    if (Array.isArray(points) && points.length)
      result.points = ordered(points, ['x', 'y', 'label']);
    return (
      '```block explorer\n' +
      stringify(result, { lineWidth: 0 }) +
      (typeof extra === 'string' ? extra : '') +
      '```'
    );
  },
};
