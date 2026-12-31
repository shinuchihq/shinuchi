// The header's logo (Theme and visuals tab, Header): centred on the links beside it. The example has
// no logo, so the test puts one where Header.astro would, in place of the title.
import { expect, test } from '@playwright/test';

test('a logo is centred on the header links', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  // A string, because the tests have no DOM types.
  await page.evaluate(`document.querySelector('.shell-site-title').innerHTML =
    '<img src="/favicon.svg" width="64" height="64" alt="Logo">'`);
  const middle = async (selector: string) => {
    const box = await page.locator(selector).first().boundingBox();
    if (box === null) throw new Error(`${selector} is not shown`);
    return box.y + box.height / 2;
  };
  const logo = await middle('.shell-site-title img');
  expect(Math.abs(logo - (await middle('.shell-nav a')))).toBeLessThanOrEqual(1);
});
