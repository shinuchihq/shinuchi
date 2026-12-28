// A web address or a very long word in a title breaks onto the next line instead of running off the
// page (§8.1): in post lists of every style, the archive, the links between posts, and tags.
import { expect, test } from '@playwright/test';

const PLACES: [path: string, selector: string][] = [
  ['/', '.shell-site-title'],
  ['/', '.shell-card-title a'],
  ['/archive/', '.shell-archive-list a'],
  ['/reference-post/', '.shell-post-nav a'],
  ['/reference-post/', '.shell-tags a'],
  ['/tags/', '.shell-tag-index a'],
  ['/authors/ada/', '.shell-page-title'],
  ['/authors/ada/', '.shell-author-bio'],
];
const STYLES = ['list', 'cards', 'compact', 'minimal'];

for (const width of [320, 1280]) {
  test(`a very long word stays on the page at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, selector] of PLACES) {
      await page.goto(path);
      await page.evaluate(
        `document.querySelector('${selector}').textContent = 'https://example.com/${'averylongaddress'.repeat(12)}'`,
      );
      for (const style of selector.startsWith('.shell-card') ? STYLES : ['']) {
        if (style !== '') {
          // The example's home page uses one style; the others differ only by these classes.
          await page.evaluate(`(() => {
            for (const list of document.querySelectorAll('.shell-list'))
              list.className = 'shell-list shell-list-${style}';
            for (const card of document.querySelectorAll('.shell-card'))
              card.className = 'shell-card shell-card-${style}';
          })()`);
        }
        const over = await page.evaluate(
          'document.documentElement.scrollWidth - document.documentElement.clientWidth',
        );
        expect.soft(over, `${path} ${selector} ${style}`).toBe(0);
      }
    }
  });
}
