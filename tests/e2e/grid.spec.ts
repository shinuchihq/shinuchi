// The posts grid in /admin: on a post with no cover image, the title must start clear of the
// checkbox Sveltia pins to the card's corner (shell-admin.css).
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { useTestRepo, writeOpfs } from './admin.js';

test("a post without a cover keeps its title clear of the card's checkbox", async ({ page }) => {
  await useTestRepo(page);
  await page.goto('/admin/');
  const posts = 'examples/kitchen-sink/src/content/posts';
  await writeOpfs(
    page,
    `${posts}/no-cover/index.md`,
    '---\ntitle: Field notes from the long walk\ndate: 2026-11-01T09:00\n---\n\nText.\n',
  );
  await writeOpfs(
    page,
    `${posts}/reference-post/index.md`,
    readFileSync('examples/kitchen-sink/src/content/posts/reference-post/index.md', 'utf8'),
  );
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.goto('/admin/#/collections/posts');
  await page.getByRole('radio', { name: 'Grid View' }).click();
  const card = page.locator('.grid-view .grid-row', { hasText: 'Field notes from the long walk' });
  await expect(card).toBeVisible();
  const box = await card.locator('.grid-cell.checkbox .checkbox').boundingBox();
  const label = await card.locator('.title .label').boundingBox();
  expect(box).not.toBeNull();
  expect(label).not.toBeNull();
  expect(label?.x ?? 0).toBeGreaterThanOrEqual((box?.x ?? 0) + (box?.width ?? 0));
});
