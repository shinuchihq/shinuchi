// What the writer's guide promises about unsaved writing (CP-0028): the editor keeps a copy in the
// browser as one types and offers it after the tab closed. It is Sveltia's own, so a release that
// drops it fails here, not at a writer who counted on it.
import { openNewPost, useTestRepo } from './admin.js';
import { expect, test } from './test.js';

test('writing that was never saved is offered again after the tab closed', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  const title = (at: typeof page) =>
    at.locator('[data-key-path="title"]').first().getByRole('textbox').first();
  // Real keys: the editor keeps no copy of what a script filled in.
  await title(page).click();
  await page.keyboard.type('A half-written post');
  // Half a second after the last key.
  await page.waitForTimeout(1_500);
  const next = await page.context().newPage();
  await page.close();
  await useTestRepo(next);
  await next.goto('/admin/#/collections/posts/new');
  const dialog = next.getByRole('alertdialog', { name: 'Restore Draft' });
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(title(next)).toHaveValue('A half-written post');
});
