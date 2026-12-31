// CP-0008, The gallery: what its CI would do in a browser to each entry, here to the made-up ones.
// The pictures are made from the block itself, in light and dark, and axe finds nothing in either.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { exampleDocument, exampleHtml } from '../../packages/core/dist/cms/blocks/review.js';
import { readBlockSource } from '../../packages/core/dist/markdown/block-draw.js';
import { fillSealed, readSealed } from '../../packages/core/dist/markdown/block-sealed.js';

const ROOT = join(import.meta.dirname, '../fixtures/gallery');
const source = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const { entries } = JSON.parse(source('catalogue.json')) as {
  entries: { name: string; tier: string; file: string }[];
};
const read = (file: string) => {
  const result = readBlockSource(source(file));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.block;
};

test('there is a template block and a sealed one to check', () => {
  expect(entries.map((e) => e.tier).sort()).toEqual(['sealed', 'template']);
});

for (const { name, tier, file } of entries)
  test(`${name} renders in light and dark, and axe finds nothing`, async ({ page }, info) => {
    const outside: string[] = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:'))
        return route.continue();
      outside.push(url);
      return route.abort();
    });
    await page.addInitScript(`globalThis.RTCPeerConnection = class {
      constructor() { document.documentElement.dataset.peer = 'yes'; }
    };`);
    const css = await (await page.request.get('/_shell/cms-preview.css')).text();
    const block = read(file);
    await page.goto('/about/');
    if (tier === 'template') {
      const { html, warnings } = await exampleHtml(block, { language: 'en', timezone: 'UTC' });
      expect(warnings).toEqual([]);
      const site = { language: 'en', frame: { htmlAttributes: {}, bodyAttributes: {} } } as never;
      await page.setContent(exampleDocument(html, block, site, css));
    } else {
      const { body } = block.file;
      const document = readSealed(body, block.info.fields.length > 0);
      if ('problem' in document) throw new Error(document.problem);
      // On an address of its own, so the site's policy doesn't stop its script.
      await page.route('**/gallery-example', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: fillSealed(body, document, JSON.stringify(block.file.example)),
        }),
      );
      await page.goto('/gallery-example');
      await page.getByRole('button', { name: 'Count me' }).click();
      await expect(page.locator('output')).toHaveText('1');
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      // A block is part of a post, which has the h1 and the main landmark.
      const { violations } = await new AxeBuilder({ page })
        .disableRules(['page-has-heading-one', 'landmark-one-main'])
        .analyze();
      expect(violations.map((v) => v.id)).toEqual([]);
      const shot = await page.screenshot({ path: info.outputPath(`${colorScheme}.png`) });
      expect(shot.length).toBeGreaterThan(1000);
    }
    expect(outside).toEqual([]);
    await expect(page.locator('html[data-peer]')).toHaveCount(0);
  });
