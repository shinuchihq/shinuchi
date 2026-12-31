// CP-0007, §11. Lay out the labels with the social cards' bundled fonts, never system fonts.
// https://github.com/vercel/satori#fonts and https://sharp.pixelplumbing.com/api-output/#png
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { bundledFonts } from '../cards/card.js';
import { plot } from '../markdown/chart.js';
import { explorerPlot } from '../markdown/explorer.js';
import type { Picture } from '../markdown/remark-blocks.js';
import type { Palette } from '../types.js';

export async function writeChartImages(dist: string, colors: Palette, charts: Picture[]) {
  const paths = new Map<string, string>();
  if (!charts.length) return paths;
  const fonts = bundledFonts();
  mkdirSync(join(dist, '_astro/charts'), { recursive: true });
  for (const chart of charts) {
    const key = JSON.stringify(chart);
    if (paths.has(key)) continue;
    const { marks, labels } =
      'mode' in chart
        ? explorerPlot(chart, colors.accent, colors.text)
        : plot(chart, colors.accent, colors.text);
    const svg = await satori(
      {
        type: 'div',
        props: {
          style: {
            display: 'flex',
            width: 600,
            height: 320,
            fontFamily: 'Noto Sans',
            fontSize: 16,
            color: colors.text,
          },
          children: labels.map(({ text, x, y, anchor }) => ({
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                backgroundColor: colors.background,
                top: y - 17,
                left: x,
                whiteSpace: 'nowrap',
                transform: `translateX(${anchor === 'middle' ? '-50%' : anchor === 'end' ? '-100%' : '0%'})`,
              },
              children: text,
            },
          })),
        },
      },
      { width: 600, height: 320, fonts },
    );
    // Only numeric geometry and validated palette values enter the SVG here.
    // Draw the data below the labels. In a map a dark band can cover a point's name.
    const drawing = svg.replace(
      /<svg\b[^>]*>/,
      (open) => open + `<rect width="600" height="320" fill="${colors.background}"/>` + marks,
    );
    const bytes = await sharp(Buffer.from(drawing)).resize(960, 512).png().toBuffer();
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
    const path = `/_astro/charts/${hash}.png`;
    writeFileSync(join(dist, path), bytes);
    paths.set(key, path);
  }
  return paths;
}
