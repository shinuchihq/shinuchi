// Tag entries (CP-0009; Build tab, Pages). The example's `examples` tag has an entry, with a title,
// a description and oldest-first order; its `dialect` tag has none, and keeps the plain page.
import { expect, test } from '@playwright/test';

test('a tag with an entry shows its title and description, in its order', async ({ page }) => {
  await page.goto('/tags/examples/');
  await expect(page.locator('h1')).toHaveText('Examples [EX]');
  await expect(page.locator('.shell-tag-description')).toContainText(
    'The posts that show the dialect at work, in the order they were written.',
  );
  await expect(page.locator('.shell-tag-description em')).toHaveText(
    'in the order they were written',
  );
  await expect(page.locator('.shell-card-title')).toHaveText(['The reference post', 'Field notes']);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'The posts that show the dialect at work, in the order they were written. Start with the reference post.',
  );
  await expect(page).toHaveTitle(/^Examples \[EX\]/);
});

test('a tag without an entry keeps the plain page, newest first', async ({ page }) => {
  await page.goto('/tags/dialect/');
  await expect(page.locator('h1')).toHaveText('Posts tagged dialect');
  await expect(page.locator('.shell-tag-description')).toHaveCount(0);
});

test('the tag index and a post’s tags use the title', async ({ page }) => {
  await page.goto('/tags/');
  await expect(page.locator('.shell-tag-index a', { hasText: 'Examples [EX]' })).toHaveAttribute(
    'href',
    '/tags/examples/',
  );
  await page.goto('/reference-post/');
  await expect(page.locator('.shell-tags a')).toHaveText(['reference', 'Examples [EX]']);
});
