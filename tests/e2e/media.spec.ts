// Media uploads and the cover-description check in /admin (M2.3; §9.5; Writer and CMS tab, Media
// uploads): JPEG, PNG, WebP and HEIC become WebP, GIF and SVG are kept as they are, and a cover with no
// description cancels the save with the design's message.
import { expect, test, type Page } from '@playwright/test';
import {
  bodyRaw,
  bodyToggle,
  openNewPost,
  scrollTo,
  showPostSettings,
  useTestRepo,
} from './admin.js';

const media = (name: string) => new URL(`../fixtures/media/${name}`, import.meta.url).pathname;

test.beforeEach(async ({ page }) => {
  await useTestRepo(page);
});

async function uploadCover(page: Page, file: string) {
  await openNewPost(page);
  const cover = await scrollTo(page, 'cover');
  await cover.locator('input[type=file]').first().setInputFiles(media(file));
  return cover;
}

for (const [file, stored] of [
  ['photo.png', 'photo.webp'],
  ['dot.gif', 'dot.gif'],
  ['logo.svg', 'logo.svg'],
] as const) {
  test(`a ${file} cover is stored as ${stored}`, async ({ page }) => {
    const cover = await uploadCover(page, file);
    await expect(cover).toContainText(stored);
  });
}

test('a cover with no description cancels the save, with the design’s message', async ({
  page,
}) => {
  await openNewPost(page);
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Cover check');
  await showPostSettings(page);
  await page.getByRole('button', { name: 'Now' }).first().click();
  await (
    await scrollTo(page, 'cover')
  )
    .locator('input[type=file]')
    .first()
    .setInputFiles(media('photo.png'));
  await (await bodyToggle(page)).click();
  await bodyRaw(page).fill('Body text.');
  // With the settings folded away, the refusal opens them, so the description field is in view.
  const settings = page.getByRole('button', { name: /^Post settings/ });
  await settings.click();
  await expect(settings).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dialog).toContainText(
    "Add a cover description: say what the image shows, for people who can't see it.",
  );
  await dialog.getByRole('button', { name: 'OK' }).click();
  expect(page.url()).toMatch(/\/new$/);
  await expect(settings).toHaveAttribute('aria-expanded', 'true');

  await (await scrollTo(page, 'coverAlt')).locator('input').fill('A red rectangle');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).not.toHaveURL(/\/new$/);
});
