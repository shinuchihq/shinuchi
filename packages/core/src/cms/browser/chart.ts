// https://sveltiacms.app/docs/api/editor-components — dialog mode, block pattern and summary.
// Keep the original fence for incomplete or newer settings when editing neighbouring prose.
import { stringify } from 'yaml';
import { chartFields } from '../../markdown/chart.js';

export const chartComponent = {
  id: 'chart',
  label: 'Chart',
  icon: 'bar_chart',
  mode: 'dialog',
  summary: '{{description}}',
  fields: [
    {
      name: 'type',
      label: 'Chart type',
      widget: 'select',
      required: true,
      default: 'line',
      options: ['line', 'bar', 'scatter', 'area'],
    },
    { name: 'x', label: 'Horizontal axis', widget: 'string', required: true },
    { name: 'y', label: 'Vertical axis', widget: 'string', required: true },
    {
      name: 'data',
      label: 'Data',
      widget: 'text',
      required: true,
      hint: 'Paste two columns without headings, up to 200 rows. Use numbers in both columns for a scatter plot.',
    },
    {
      name: 'description',
      label: 'Description',
      widget: 'string',
      required: true,
      hint: 'Describe what the chart shows for someone who cannot see it.',
    },
    { name: 'extra', widget: 'hidden', required: false },
    { name: 'original', widget: 'hidden', required: false },
  ],
  pattern: /^```block[ \t]+chart[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/m,
  fromBlock: (match: RegExpMatchArray) => chartFields(match[1] ?? '') ?? { original: match[0] },
  toBlock: ({
    type = 'line',
    x = '',
    y = '',
    description = '',
    data = '',
    extra = '',
    original,
  }: Record<string, string>) => {
    if (original && !x && !y && !description && !data) return original;
    const yaml = stringify({ type, x, y, description, data: data.trimEnd() }, { lineWidth: 0 });
    return '```block chart\n' + yaml + extra + '```';
  },
};
