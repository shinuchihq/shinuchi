// T-CMS-1, every-run layer (§17.2; Tooling and release tab, Tests): Sveltia with its test-repo
// backend and the generated configuration. Each dialect item, then the whole fixture, goes into the
// body in raw mode; the editor switches to rich text, one character is typed at the end (a kept
// edit, because Sveltia restores the original text when content returns to what it loaded), and
// switching back must give the input plus that character.
import { expect, test, type Page } from '@playwright/test';
import {
  BUTTON,
  CHART,
  COMPARE,
  CONTENTS,
  DETAILS,
  DIALECT,
  DIALECT_POST,
  EVENT,
  EXPLORER,
  FILE_BLOCK,
  SEALED_BLOCK,
  GALLERY,
  MENU,
  PLACE,
  RECIPE,
  SIMULATION,
  STEPPER,
} from '../fixtures/dialect.js';
import { bodyRaw, bodyToggle, openNewPost, typeAtEnd, useTestRepo } from './admin.js';

/** The kept edit lands in a closing paragraph, so every item ends where a reader would type. */
const SENTINEL = 'End';

test.beforeEach(async ({ page }) => {
  await useTestRepo(page);
});

async function roundTrip(page: Page, markdown: string): Promise<string> {
  await openNewPost(page);
  const toggle = await bodyToggle(page);
  const raw = bodyRaw(page);
  // The preview pane draws from the field's value (Writer and CMS tab, Preview pane).
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-prose');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await raw.fill(`${markdown}\n\n${SENTINEL}`);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // Typing waits for the preview's first draw, its heaviest: on a busy machine that draw and the
  // switch to rich text could swallow the keystroke.
  await expect(preview.getByText(SENTINEL, { exact: true })).toBeVisible({ timeout: 15_000 });
  await typeAtEnd(page, SENTINEL, 'x');
  // Sveltia copies the rich text into the field's value shortly after typing stops; the preview
  // shows the kept edit once it has.
  await expect(preview.getByText(`${SENTINEL}x`, { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  return raw.inputValue();
}

for (const item of DIALECT) {
  test(`T-CMS-1: ${item.name} survives the editor`, async ({ page }) => {
    expect(await roundTrip(page, item.markdown)).toBe(`${item.markdown}\n\n${SENTINEL}x`);
  });
}

test('T-CMS-1: the whole dialect fixture survives the editor', async ({ page }) => {
  expect(await roundTrip(page, DIALECT_POST)).toBe(`${DIALECT_POST}\n\n${SENTINEL}x`);
});

test('turning Post blocks off keeps every block through an unrelated edit', async ({ page }) => {
  await page.route('**/admin/shell-admin.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const off = body.replace(
      /\(await import\('\.\/preview\/insert-blocks\.js'\)\)\.register\(.*?\);/,
      '',
    );
    expect(off).not.toBe(body);
    await route.fulfill({ response, body: off });
  });
  await page.route('**/admin/config.yml', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/^backend:\n(?: {2}.*\n)+/m, 'backend:\n  name: test-repo\n')
      .replace(
        /^ +- (?:chart|explorer|details|button|menu|gallery|stepper|contents|compare|recipe|event|place|simulation|rosehip\/[a-z-]+)\n/gm,
        '',
      );
    await route.fulfill({ response, body });
  });
  const all = [
    CHART,
    EXPLORER,
    DETAILS,
    BUTTON,
    MENU,
    GALLERY,
    STEPPER,
    CONTENTS,
    COMPARE,
    RECIPE,
    EVENT,
    PLACE,
    SIMULATION,
    FILE_BLOCK,
    SEALED_BLOCK,
  ].join('\n\n');
  expect(await roundTrip(page, all)).toBe(all + '\n\nEndx');
});
