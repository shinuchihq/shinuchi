// A post with blocks and formulas, edited while the page preview can't start (CP-0007; Writer and CMS
// tab, Admin page): the blocks register apart from the preview, so the prose beside them can change
// and every block comes back as it was.
import { expect, test } from '@playwright/test';
import { bodyRich, readOpfs, scrollTo, useTestRepo, writeOpfs } from './admin.js';

const BLOCKS = `\`\`\`block chart
type: line
x: Day
y: Count
description: Visits rose from 7 to 9
data: |-
  Mon,7
  Tue,9
extra: kept
\`\`\`

\`\`\`block details
summary: More
text: Hidden words.
\`\`\`

$$
x^2
$$`;
const FILE = `---
id: blockswithoutpreview000001
title: Blocks beside prose
date: 2026-11-23T09:00:00Z
draft: false
email:
  send: false
---

First words.

${BLOCKS}

Last words.
`;

// Without the block forms, a fence is a code block to the editor, which keeps it as it is.
for (const [what, file] of [
  ['the preview', 'preview.js'],
  ['the block forms', 'insert-blocks.js'],
] as const) {
  test(`blocks survive an edit beside them when ${what} cannot start`, async ({ page }) => {
    await useTestRepo(page);
    let refused = 0;
    await page.route(`**/admin/preview/${file}`, (route) => {
      refused += 1;
      return route.abort();
    });
    const config = await (await page.request.get('/admin/config.yml')).text();
    const folder = /- name: posts\n(?: {4}.*\n)*? {4}folder: (\S+)/.exec(config)?.[1] ?? '';
    const path = `${folder}/blocks-beside-prose/index.md`;
    await page.goto('/admin/');
    await writeOpfs(page, path, FILE);
    await page.getByRole('button', { name: /Test Repository/ }).click();
    await page.goto('/admin/#/collections/posts');
    await page.getByText('Blocks beside prose').first().click();
    expect(refused).toBeGreaterThan(0);

    await scrollTo(page, 'body');
    const rich = bodyRich(page);
    await rich.getByText('First words.').click();
    await page.keyboard.type(' Edited.');
    await page.getByRole('button', { name: 'Save' }).click();
    // Read until the write has finished: the browser refuses a read halfway through one.
    let saved = '';
    await expect
      .poll(async () => (saved = await readOpfs(page, path).catch(() => '')), { timeout: 15_000 })
      .toContain('Edited.');
    expect(saved.slice(saved.indexOf('\n\n', saved.indexOf('First')))).toBe(
      `\n\n${BLOCKS}\n\nLast words.\n`,
    );
  });
}
