import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { webPipeline } from '../src/markdown/pipeline.js';
import { chartComponent } from '../src/cms/browser/chart.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { writeChartImages } from '../src/images/chart.js';
import { emailBody } from '../src/email/html.js';
import { feedHtml } from '../src/markdown/feed.js';
// CP-0007, phase 1. Preview uses the same Markdown pipeline as posts and pages.
import { describe, expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';

const chart = (type = 'line', data = 'Mon,2\n  Tue,5') =>
  '```block chart\n' +
  `type: ${type}\nx: Day\ny: Visitors\ndescription: Visits rose.\ndata: |-\n  ${data}\n` +
  '```';
const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);

describe('chart fences', () => {
  it('shows the chart and its exact values, and leaves a readable table when switched off', async () => {
    const { html, warnings } = await render(chart());
    expect(warnings).toEqual([]);
    expect(html).toContain('class="shell-block shell-block-chart"');
    expect(html).toContain('<svg');
    expect(html).toContain('Visits rose.');
    expect(html).toContain('<th scope="col">Visitors</th>');
    expect(html).toContain('<td>Tue</td><td>5</td>');
    expect(html).not.toMatch(/<script|<pre|<img/);
    const off = await render(chart(), false);
    expect(off.html).toContain('<td>Mon</td><td>2</td>');
    expect(off.html).not.toMatch(/<svg|<details|<pre/);
  });
});

it.each([
  ['line', 'A,0\n  B,0', '<polyline'],
  ['bar', 'A,-3\n  B,9', '<rect'],
  ['area', 'A,-4\n  B,-4', '<polygon'],
  ['scatter', '1,0\n  2,4\n  5,8', '<circle'],
] as const)('plots %s without invalid coordinates', async (type, rows, mark) => {
  const { html } = await render(chart(type, rows));
  expect(html).toContain(mark);
  expect(html).toContain('>Day</text>');
  expect(html).toContain('>Visitors</text>');
  expect(html).not.toMatch(/NaN|Infinity/);
});

it('places scatter points by their numbers, including uneven spacing', async () => {
  const { html } = await render(chart('scatter', '0,3\n  1,3\n  4,3'));
  const [a = 0, b = 0, c = 0] = [...html.matchAll(/<circle cx="([\d.]+)"/g)].map((m) =>
    Number(m[1]),
  );
  expect(c).toBeGreaterThan(a);
  expect((b - a) / (c - a)).toBeCloseTo(0.25);
});

it.each(['A,NaN', 'B,1e999', 'B,', 'B,5,3', 'A,2\n  ,3'])(
  'warns about %s without losing the rest of the post',
  async (data) => {
    const result = await render('Before\n\n' + chart('bar', data) + '\n\nAfter');
    expect(result.warnings).toHaveLength(1);
    expect(result.html).toMatch(/Before[\s\S]*This chart is unavailable.[\s\S]*After/);
  },
);

it('rejects invalid YAML, missing descriptions and non-numeric scatter coordinates', async () => {
  for (const source of [
    chart().replace('type: line', 'type: ['),
    chart().replace('Visits rose.', ''),
    chart('scatter'),
  ]) {
    expect((await render(source)).warnings).toHaveLength(1);
  }
});

it('escapes pasted text and leaves an example inside a longer fence alone', async () => {
  const source = chart('bar', '<img src=x>,4').replace('Visits rose.', '<script>bad()</script>');
  const { html } = await render(source);
  expect(html).not.toMatch(/<script|<img/);
  expect(html).toContain('&#x3C;img');
  expect((await render('````md\n' + source + '\n````')).html).not.toContain('<svg');
});

it('shares a local PNG between the feed and email, keeping the numbers in plain text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'chart-still-'));
  try {
    const colors = {
      text: '#161616',
      background: '#ffffff',
      border: '#808080',
      muted: '#555555',
      accent: '#ba1234',
    };
    const postUrl = 'https://example.com/post/';
    const charts = await writeChartImages(root, colors, [
      { type: 'line', x: 'Day', y: 'Visitors', description: 'Visits rose.', data: 'Mon,2\nTue,5' },
    ]);
    const options = { math: false, postUrl, images: {}, charts };
    const rss = await feedHtml(chart(), options);
    const mail = await emailBody(chart(), { ...options, colors, embeds: {} });
    const path = /src="https:\/\/example\.com(\/_astro\/charts\/[a-f0-9]+\.png)"/.exec(rss)?.[1];
    expect(path).toBeTruthy();
    expect(await sharp(join(root, path ?? '')).metadata()).toMatchObject({
      format: 'png',
      width: 960,
      height: 512,
    });
    expect(mail.html).toContain('src="https://example.com' + String(path) + '"');
    expect(mail.html).toContain('alt="Visits rose."');
    expect(mail.text).toContain('Tue | 5');
    expect(mail.text).toContain('Visits rose.');
    expect(mail.html + rss).not.toMatch(/<svg|<script|<details|data: \|/);
    const draft = await emailBody(chart('bar', 'Draft,8'), { ...options, colors, embeds: {} });
    expect(draft.html).not.toContain('<img');
    expect(draft.html).toContain('<td>Draft</td>');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports the opening fence line and keeps YAML out of the excerpt', async () => {
  const renderer = await createMarkdownProcessor({
    ...webPipeline({ math: false, frameOrigins: [], blocks: { enabled: true } }),
  });
  const result = await renderer.render('Start.\n\n' + chart('bar', 'A,') + '\n\nFinish.');
  expect(result.metadata.frontmatter).toMatchObject({
    shellWarnings: [{ line: 3 }],
    excerpt: 'Start. Finish.',
  });
});

it('keeps malformed settings intact through an unrelated edit', () => {
  const source = chart().replace('type: line', 'type: [');
  const match = chartComponent.pattern.exec(source);
  if (!match) throw new Error('Missing chart');
  expect(chartComponent.toBlock({ ...chartComponent.fromBlock(match) })).toBe(source);
});

it('keeps unknown chart options when the editor saves neighbouring text', () => {
  const source = chart().replace('type: line', 'type: line\nextra: keep');
  const match = chartComponent.pattern.exec(source);
  if (!match) throw new Error('Missing chart');
  expect(chartComponent.toBlock({ ...chartComponent.fromBlock(match) })).toContain('extra: keep');
});

it('handles exactly 200 rows and flags the first chart over the limit', async () => {
  const data = Array.from({ length: 200 }, (_, i) => 'Day,' + String(i)).join('\n  ');
  expect((await render(chart('bar', data))).warnings).toEqual([]);
  expect((await render(chart('bar', data + '\n  Day,200'))).warnings).toEqual([
    expect.stringContaining('200'),
  ]);
});
