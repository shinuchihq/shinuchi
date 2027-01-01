import sharp from 'sharp';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { writeChartImages } from '../src/images/chart.js';
import type { Picture } from '../src/markdown/remark-blocks.js';
import { webPipeline } from '../src/markdown/pipeline.js';
import { expect, it } from 'vitest';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { feedHtml } from '../src/markdown/feed.js';
import { DEFAULT_PALETTES } from '../src/settings/schemas.js';

const block = (formula = 'n * 2', mode = 'values', extra = '') => `\`\`\`block explorer
mode: ${mode}
description: Double a number.
sliders:
  - name: n
    label: Number
    min: 0
    max: 10
    step: 0.5
    start: 3
formulas:
  - label: Double
    formula: ${formula}
${extra}\`\`\``;

const render = async (source: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(source);

it('renders the starting value, math and a labelled control before any script runs', async () => {
  const { html, warnings } = await render(block());
  expect(warnings).toEqual([]);
  expect(html).toContain('<shell-explorer');
  expect(html).toContain('shell-block shell-block-explorer');
  expect(html).toMatch(/<label[^>]*>Number[\s\S]*type="range"/);
  expect(html).toContain('step="0.5"');
  expect(html).toContain('<math');
  expect(html).toMatch(/<output[^>]*>6<\/output>/);
  expect(html).toContain('aria-live="polite"');
  expect(html).not.toContain('<script');
  const off = await render(block(), false);
  expect(off.html).toContain('Double');
  expect(off.html).toContain('n * 2');
  expect(off.html).toContain('Number');
  expect(off.html).not.toMatch(/<input|<shell-explorer/);
});

it('lets keyboards reach a formula too wide for a phone, and no other', async () => {
  const wide = 'n * sin(x / 6.21 - n * x / 90) * cos(x / 6.21 - n * x / 90)';
  const reach = /role="math" aria-label="[^"]+" tabindex="0"/;
  expect((await render(block(wide, 'plot'))).html).toMatch(reach);
  expect((await render(block())).html).not.toMatch(reach);
});

it('draws a plot with breaks at undefined samples and no invalid path data', async () => {
  const { html } = await render(block('1 / x', 'plot'));
  expect(html).toContain('<svg');
  expect(html).toMatch(/<path[^>]*d="M[^"]+M[^"]+"/);
  expect(html).not.toMatch(/NaN|Infinity/);
  expect(html).toContain('Double');
});

it('draws the plane, points and point labels and keeps them with the module off', async () => {
  const source = block('x + n*y', 'map', 'points:\n  - x: 1\n    y: 2\n    label: Example\n');
  const { html } = await render(source);
  expect(html).toContain('<svg');
  expect(html).toContain('<circle');
  expect(html).toContain('>Example</text>');
  expect((await render(source, false)).html).toContain('Example');
});

it.each([
  block('x'),
  block('y', 'plot'),
  block('n /'),
  block('unknown(3)'),
  block().replace('step: 0.5', 'step: 0'),
  block().replace('start: 3', 'start: 3.1'),
  block().replace('name: n', 'name: e'),
  block().replace('min: 0', 'min: .nan'),
  block('n', 'plot', 'xMin: 7\nxMax: 7\n'),
  block('x', 'map', 'points: bogus\n'),
])('reports an invalid explorer without losing the rest of the page %#', async (source) => {
  const { warnings, html } = await render(source + '\n\nAfter');
  expect(warnings).toHaveLength(1);
  expect(html).toContain('After');
  expect(html).not.toContain('data-model');
});

it('uses the initial still and a web link in both distribution channels', async () => {
  const processor = await createMarkdownProcessor({
    ...webPipeline({ math: false, frameOrigins: [], blocks: { enabled: true } }),
  });
  const dir = mkdtempSync(join(tmpdir(), 'explorer-'));
  try {
    for (const source of [block(), block('sin(x*n)', 'plot'), block('x+n*y', 'map')]) {
      const { metadata } = await processor.render(source);
      const pictures = metadata.frontmatter.shellCharts as Picture[];
      expect(pictures).toHaveLength(1);
      const charts = await writeChartImages(dir, DEFAULT_PALETTES.light, pictures);
      const options = { charts, math: false, images: {}, postUrl: 'https://example.com/post/' };
      const mail = await emailBody(source, {
        ...options,
        colors: DEFAULT_PALETTES.light,
        embeds: {},
      });
      for (const html of [await feedHtml(source, options), mail.html]) {
        expect(html).toContain('src="https://example.com/_astro/charts/');
        expect(html).toContain('alt="Double a number."');
        expect(html).toContain('href="https://example.com/post/"');
        expect(html).toContain('Open the interactive version on the web');
        expect(html).not.toMatch(/<shell-explorer|<input|<svg/);
      }
      expect(mail.text).toContain('https://example.com/post/');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('only sends the model fields needed by readers and escapes labels', async () => {
  const source = block().replace('label: Number', 'label: "<img src=x>"\n    unused: omitted');
  const { html } = await render(source);
  expect(html).not.toContain('omitted');
  expect(html).not.toContain('<img');
  expect(html).toMatch(/<label>(?:&lt;|&#x3C;)img/);
});

it('identifies each curve in a multiple-formula plot without relying on colour alone', async () => {
  const { html } = await render(block('x*n', 'plot', '  - label: Offset\n    formula: x+n\n'));
  expect(html).toContain('Offset');
  expect(html).toContain('stroke-dasharray');
  expect(html).toMatch(/<svg[^>]*>[\s\S]*Double[\s\S]*Offset[\s\S]*<\/svg>/);
});

it('keeps the map point label legible over a dark band in the email picture', async () => {
  const source = block("'-100'", 'map', 'points:\n  - x: 0\n    y: 0\n    label: Example\n');
  const processor = await createMarkdownProcessor({
    ...webPipeline({ math: false, frameOrigins: [], blocks: { enabled: true } }),
  });
  const dir = mkdtempSync(join(tmpdir(), 'explorer-'));
  try {
    const { metadata } = await processor.render(source);
    const charts = await writeChartImages(
      dir,
      DEFAULT_PALETTES.light,
      metadata.frontmatter.shellCharts as Picture[],
    );
    const [image] = charts.values();
    // Label starts at (310, 137) in a 600×320 view box. Check a patch well away from the axes.
    const sample = await sharp(join(dir, image ?? ''))
      .extract({ left: 500, top: 224, width: 66, height: 19 })
      .greyscale()
      .raw()
      .toBuffer();
    expect(Math.max(...sample) - Math.min(...sample)).toBeGreaterThan(100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
