// CP-0007, phase 2: details, button, menu, gallery and stepper on the built example, with scripts
// off, at 320 px, on paper, and in the editor.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { BUTTON, STEPPER } from '../fixtures/dialect.js';
import { bodyRaw, bodyRich, bodyToggle, openNewPost, useTestRepo } from './admin.js';
import { expect, test } from './test.js';

test.describe('a reader with scripts off on a narrow screen', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });

  test('opens one question at a time from the keyboard', async ({ page }) => {
    await page.goto('/field-notes/');
    const block = page.locator('.shell-block-details');
    const [first, second] = [block.locator('details').nth(0), block.locator('details').nth(1)];
    await block.getByText('Can I bring a friend?').focus();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('open', '');
    await expect(second).not.toHaveAttribute('open');
    await expect(first.getByRole('link', { name: 'Directions' })).toHaveAttribute(
      'href',
      '/about/',
    );
    await expect(first.locator('strong')).toHaveText('one');
    await block.getByText('Is it free?').focus();
    await page.keyboard.press('Space');
    await expect(second).toHaveAttribute('open', '');
  });

  test('follows a button, which is a plain link', async ({ page }) => {
    await page.goto('/field-notes/');
    const link = page.locator('.shell-block-button').getByRole('link', { name: 'Book a table' });
    await expect(link).toHaveAttribute('href', '/about/');
    await expect(link).toHaveCSS('min-height', '44px');
  });

  test('filters the menu to items with every ticked tag', async ({ page }) => {
    await page.goto('/field-notes/');
    const menu = page.locator('.shell-block-menu');
    const items = menu.locator('.shell-menu-name');
    const shown = async () =>
      items.evaluateAll(
        (all: { getClientRects(): { length: number }; textContent: string | null }[]) =>
          all.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent ?? ''),
      );
    expect(await shown()).toEqual(['Soup', 'Toast', 'Pie']);
    const vegan = menu.getByRole('checkbox', { name: 'vegan' });
    const seasonal = menu.getByRole('checkbox', { name: 'seasonal' });
    await vegan.focus();
    await page.keyboard.press('Space');
    await expect(vegan).toBeChecked();
    expect(await shown()).toEqual(['Soup', 'Toast']);
    await seasonal.check();
    expect(await shown()).toEqual(['Soup']);
    await vegan.uncheck();
    expect(await shown()).toEqual(['Soup']);
    await seasonal.uncheck();
    expect(await shown()).toEqual(['Soup', 'Toast', 'Pie']);
  });

  test('swipes through local photos inside the gallery only', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.goto('/field-notes/');
    const gallery = page.getByRole('region', { name: 'Gallery' });
    await expect(gallery.locator('img')).toHaveCount(2);
    const sources = await gallery
      .locator('img')
      .evaluateAll((all: { getAttribute(name: string): string | null }[]) =>
        all.map((img) => img.getAttribute('src') ?? ''),
      );
    for (const src of sources) expect(src).toMatch(/^\/_astro\//);
    await expect(gallery.locator('figcaption').first()).toHaveText('Day one');
    // The gallery scrolls; the page doesn't.
    expect(
      await gallery.evaluate(
        (e: { scrollWidth: number; clientWidth: number }) => e.scrollWidth > e.clientWidth,
      ),
    ).toBe(true);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await gallery.focus();
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(() => gallery.evaluate((e: { scrollLeft: number }) => e.scrollLeft))
      .toBeGreaterThan(0);
    const origin = new URL(page.url()).origin;
    expect(requests.filter((url) => new URL(url).origin !== origin)).toEqual([]);
  });

  test('gives the gallery arrows and a dot for each picture where the browser can draw them', async ({
    page,
  }) => {
    await page.goto('/field-notes/');
    const gallery = page.getByRole('region', { name: 'Gallery' });
    const left = () => gallery.evaluate((e: { scrollLeft: number }) => e.scrollLeft);
    test.skip(!(await page.evaluate("CSS.supports('selector(::scroll-marker)')")));
    // The browser draws these itself, so they aren't in the page: read what assistive technology
    // is told about them, and press where the arrow is.
    const client = await page.context().newCDPSession(page);
    const { nodes } = (await client.send('Accessibility.getFullAXTree')) as {
      nodes: { role?: { value?: string }; name?: { value?: string } }[];
    };
    const drawn = nodes.map((node) => `${node.role?.value ?? ''} ${node.name?.value ?? ''}`);
    expect(drawn).toEqual(
      expect.arrayContaining(['button Next picture', 'link Picture 1', 'link Picture 2']),
    );
    await gallery.scrollIntoViewIfNeeded();
    const box = await gallery.boundingBox();
    if (box === null) throw new Error('The gallery is not on the page');
    await page.mouse.click(box.x + box.width - 30, box.y + box.height / 2);
    // Two pictures, so the next one is the end. The first arrow shows once the slide is over.
    await expect
      .poll(() =>
        gallery.evaluate(
          (e: { scrollLeft: number; scrollWidth: number; clientWidth: number }) =>
            e.scrollWidth - e.clientWidth - e.scrollLeft,
        ),
      )
      .toBeLessThan(1);
    await page.waitForTimeout(200);
    await page.mouse.click(box.x + 30, box.y + box.height / 2);
    await expect.poll(left).toBe(0);
  });

  test('reads steps down the page: a number, what to do, then the picture', async ({ page }) => {
    await page.goto('/field-notes/');
    const block = page.locator('.shell-block-stepper');
    await expect(block.getByText('Finding the lake')).toBeVisible();
    const steps = block.getByRole('listitem');
    await expect(steps).toHaveCount(3);
    for (const step of await steps.all()) await expect(step).toBeVisible();
    await expect(block.getByRole('button')).toHaveCount(0);
    await expect(block.getByRole('radio')).toHaveCount(0);
    const places = () =>
      Promise.all(
        [steps.first().getByText('Climb the hill'), steps.first().getByRole('img')].map(
          async (part) => (await part.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 },
        ),
      );
    // On a phone the picture comes under the words; on a larger screen, beside them.
    const [words, picture] = await places();
    expect(picture?.y).toBeGreaterThanOrEqual((words?.y ?? 0) + (words?.height ?? 0));
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1280, height: 800 });
    const [left, right] = await places();
    expect(right?.x).toBeGreaterThanOrEqual((left?.x ?? 0) + (left?.width ?? 0));
    await expect(page.locator('script:not([type="application/ld+json"])')).toHaveCount(0);
  });

  test('jumps to each section from the contents, and every link finds one heading', async ({
    page,
  }) => {
    await page.goto('/reference-post/');
    const nav = page.getByRole('navigation', { name: 'Contents' });
    const links = nav.getByRole('link');
    await expect(links.first()).toHaveText('A first section');
    const hrefs = await links.evaluateAll((all: { getAttribute(name: string): string | null }[]) =>
      all.map((a) => a.getAttribute('href') ?? ''),
    );
    expect(hrefs.length).toBeGreaterThan(2);
    for (const href of hrefs) {
      const id = decodeURIComponent(href.slice(1));
      expect(await page.locator(`[id="${id}"]`).count(), href).toBe(1);
      expect(
        await page.locator(`[id="${id}"]`).evaluate((e: { tagName: string }) => e.tagName),
      ).toMatch(/^H[2-4]$/);
    }
    await links.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp((hrefs[1] ?? '') + '$'));
    const box = await nav.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
  });

  test('prints every menu item and every step, without the controls', async ({ page }) => {
    await page.goto('/field-notes/');
    await page.getByRole('checkbox', { name: 'seasonal' }).check();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.shell-menu-item')).toHaveCount(3);
    for (const item of await page.locator('.shell-menu-item').all())
      await expect(item).toBeVisible();
    await expect(page.locator('.shell-stepper-steps > li')).toHaveCount(3);
    for (const step of await page.locator('.shell-stepper-steps > li').all())
      await expect(step).toBeVisible();
    await expect(page.locator('.shell-menu-filter')).toBeHidden();
  });
});

test('a button is inserted from a form and shown in the preview', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  await bodyToggle(page);
  await bodyRich(page).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByText('Button', { exact: true }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Label' }).fill('Book a table', { timeout: 5000 });
  await dialog.getByRole('textbox', { name: 'Link' }).fill('/visit/#book');
  await dialog.getByRole('button', { name: 'Insert' }).click({ timeout: 5000 });
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-button');
  await expect(preview.getByRole('link', { name: 'Book a table' })).toHaveAttribute(
    'href',
    '/visit/#book',
  );
  await (await bodyToggle(page)).click();
  await expect(bodyRaw(page)).toHaveValue(
    new RegExp('^' + BUTTON.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')),
  );
});

test('the preview shows Steps as the page does', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  await (await bodyToggle(page)).click();
  await bodyRaw(page).fill(STEPPER);
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-stepper');
  await expect(preview.getByText('Climb the hill')).toBeVisible();
  await expect(preview.getByRole('listitem')).toHaveCount(2);
  // The page's own stylesheet numbers the steps and lays them out.
  await expect(preview.locator('ol')).toHaveCSS('list-style-type', 'none');
  await expect(preview.locator('figure').first()).toHaveCSS('display', 'grid');
});

test('a recipe is inserted from its form, and gets its short name from its name', async ({
  page,
}) => {
  await useTestRepo(page);
  await openNewPost(page);
  await bodyToggle(page);
  await bodyRich(page).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByText('Recipe', { exact: true }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog', { name: 'Recipe' });
  await dialog
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Lemon cake', { timeout: 5000 });
  await dialog.getByRole('spinbutton', { name: 'Servings' }).fill('4');
  await dialog.getByRole('button', { name: /^Add\W*Ingredients\W*$/ }).click();
  await dialog.getByRole('button', { name: /^Add\W*Items\W*$/ }).click();
  await dialog.getByRole('textbox', { name: 'Quantity' }).fill('1/2');
  // Sveltia draws a field once it scrolls into view, and Ingredient can start below the fold.
  const ingredient = dialog.getByRole('textbox', { name: 'Ingredient' });
  await dialog.getByRole('textbox', { name: 'Quantity' }).hover();
  await expect(async () => {
    if (!(await ingredient.isVisible())) await page.mouse.wheel(0, 200);
    await expect(ingredient).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await ingredient.fill('lemon');
  await dialog.getByRole('button', { name: /^Add\W*Method\W*$/ }).click();
  await dialog.getByRole('textbox', { name: 'Step' }).fill('Squeeze it.');
  await dialog.getByRole('button', { name: 'Insert' }).click({ timeout: 5000 });
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-recipe');
  await expect(preview.getByRole('heading', { name: 'Lemon cake' })).toBeVisible();
  await expect(preview).toHaveAttribute('id', 'recipe-lemon-cake');
  await (await bodyToggle(page)).click();
  await expect(bodyRaw(page)).toHaveValue(
    /^```block recipe\nname: Lemon cake\nid: lemon-cake\nservings: 4\ningredients:\n {2}- items:\n {6}- quantity: 1\/2\n {8}item: lemon\nsteps:\n {2}- Squeeze it\.\n```/,
  );
});

test.describe('code extras', () => {
  test('tabs switch from the keyboard with scripts off, and marked lines show signs', async ({
    browser,
  }) => {
    const page = await browser.newPage({ javaScriptEnabled: false });
    try {
      await page.goto('/reference-post/');
      const tabs = page.locator('.shell-code-tabs');
      const panels = tabs.locator('.shell-tab-panel');
      await expect(panels.nth(0)).toBeVisible();
      await expect(panels.nth(1)).toBeHidden();
      await tabs.locator('label', { hasText: 'pnpm' }).click();
      await expect(panels.nth(1)).toBeVisible();
      await expect(panels.nth(0)).toBeHidden();
      await tabs.getByRole('radio', { name: 'pnpm' }).press('ArrowLeft');
      await expect(panels.nth(0)).toBeVisible();
      const figure = page.locator('figure.shell-code');
      await expect(figure.locator('figcaption')).toHaveText('answer.js');
      const sign = (selector: string) =>
        figure.locator(selector).evaluate(
          (e: unknown) =>
            (
              globalThis as unknown as {
                getComputedStyle(e: unknown, p: string): { content: string };
              }
            ).getComputedStyle(e, '::before').content,
        );
      expect(await sign('.shell-line-ins')).toBe('"+"');
      expect(await sign('.shell-line-del')).toBe('"−"');
      await page.emulateMedia({ media: 'print' });
      await expect(panels.nth(1)).toBeVisible();
      await expect(tabs.locator('.shell-tab-name').nth(1)).toHaveText('pnpm');
      await expect(tabs.locator('label').first()).toBeHidden();
    } finally {
      await page.close();
    }
  });

  test('Copy puts exactly the code on the clipboard, and is the only script', async ({
    page,
    context,
    browserName,
  }) => {
    // WebKit has one permission for both.
    await context.grantPermissions(
      browserName === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write'],
    );
    const scripts: string[] = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname);
    });
    await page.goto('/reference-post/');
    expect(scripts).toEqual(['/_shell/blocks/copy.js']);
    const figure = page.locator('figure.shell-code');
    await figure.getByRole('button', { name: 'Copy' }).click();
    await expect(figure.getByRole('status')).toHaveText('Copied');
    expect(await page.evaluate('navigator.clipboard.readText()')).toBe(
      "const answer = 6 * 7;\nconsole.log(answer);\nconsole.log('forty-two');",
    );
    await page.locator('.shell-code-tabs > label', { hasText: 'pnpm' }).click();
    await page.locator('.shell-tab-panel').nth(1).getByRole('button', { name: 'Copy' }).click();
    expect(await page.evaluate('navigator.clipboard.readText()')).toBe('pnpm install');
    const bytes = gzipSync(readFileSync('examples/kitchen-sink/dist/_shell/blocks/copy.js'));
    expect(bytes.byteLength).toBeLessThan(512);
  });

  test('Copy says so when the browser refuses, and is left out without the Clipboard API', async ({
    page,
  }) => {
    await page.addInitScript(
      "navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));",
    );
    await page.goto('/reference-post/');
    const figure = page.locator('figure.shell-code');
    await figure.getByRole('button', { name: 'Copy' }).click();
    await expect(figure.getByRole('status')).toHaveText('Couldn’t copy. Select the code instead.');
    const bare = await page.context().newPage();
    await bare.addInitScript(
      "Object.defineProperty(navigator, 'clipboard', { value: undefined });",
    );
    await bare.goto('/reference-post/');
    await expect(bare.locator('pre.astro-code').first()).toBeVisible();
    await expect(bare.getByRole('button', { name: 'Copy' })).toHaveCount(0);
    await bare.close();
  });
});

test.describe('compare', () => {
  test('shows two labelled photos without scripts', async ({ browser }) => {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 320, height: 800 },
    });
    try {
      await page.goto('/unlisted-note/');
      const block = page.locator('.shell-block-compare').first();
      await expect(block.locator('figure')).toHaveCount(2);
      await expect(block.getByRole('img', { name: 'A lake at dawn' })).toBeVisible();
      await expect(block.getByRole('img', { name: 'A green hill under a pale sky' })).toBeVisible();
      await expect(block.locator('figcaption')).toHaveText(['Lake', 'Hill']);
      await expect(page.getByRole('slider')).toHaveCount(0);
    } finally {
      await page.close();
    }
  });

  test('moves the divider from the keyboard and by pointer, with nothing else moving', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    const scripts: string[] = [];
    const late: string[] = [];
    let loaded = false;
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname);
      if (loaded) late.push(r.url());
    });
    await page.goto('/unlisted-note/');
    await page.waitForLoadState('networkidle');
    // One script for each interactive kind on the page, and nothing else.
    expect(scripts.sort()).toEqual([
      '/_shell/blocks/compare.js',
      '/_shell/blocks/recipe.js',
      '/_shell/blocks/simulation.js',
    ]);
    const sliders = page.getByRole('slider');
    await expect(sliders).toHaveCount(2);
    const slider = page.getByRole('slider', { name: 'Divider between Lake and Hill' });
    await expect(slider).toHaveValue('50');
    const block = page.locator('.shell-block-compare').first();
    const second = block.locator('figure').nth(1);
    const frame = block.locator('.shell-compare-frame');
    // Every lazy picture on the page has loaded; from here on, moving the divider fetches nothing.
    for (const image of await page.locator('img').all()) {
      await image.scrollIntoViewIfNeeded();
      await expect(image).toHaveJSProperty('complete', true);
    }
    await slider.scrollIntoViewIfNeeded();
    loaded = true;
    const before = await frame.boundingBox();
    await slider.focus();
    await page.keyboard.press('End');
    await expect(slider).toHaveValue('100');
    await expect(second).toHaveCSS('clip-path', 'inset(0px 0px 0px 100%)');
    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('0');
    await expect(second).toHaveCSS('clip-path', 'inset(0px 0px 0px 0%)');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('1');
    const box = await slider.boundingBox();
    if (box === null) throw new Error('The slider has no box');
    await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
    expect(Number(await slider.inputValue())).toBeGreaterThan(60);
    expect(await frame.boundingBox()).toEqual(before);
    // The second set keeps its own divider.
    await expect(page.getByRole('slider', { name: 'Divider between Hill and Lake' })).toHaveValue(
      '50',
    );
    expect(late).toEqual([]);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    const size = gzipSync(
      readFileSync('examples/kitchen-sink/dist/_shell/blocks/compare.js'),
    ).byteLength;
    expect(size).toBeLessThan(1024);
  });

  test('prints both photos with their labels and no divider', async ({ page }) => {
    await page.goto('/unlisted-note/');
    await expect(page.getByRole('slider')).toHaveCount(2);
    await page.emulateMedia({ media: 'print' });
    const block = page.locator('.shell-block-compare').first();
    await expect(page.getByRole('slider').first()).toBeHidden();
    await expect(block.locator('.shell-compare-line')).toBeHidden();
    const second = block.locator('figure').nth(1);
    await expect(second).toHaveCSS('clip-path', 'none');
    const [a, b] = await Promise.all([
      block.locator('img').first().boundingBox(),
      block.locator('img').nth(1).boundingBox(),
    ]);
    expect(b?.y ?? 0).toBeGreaterThanOrEqual((a?.y ?? 0) + (a?.height ?? 0));
  });
});

test.describe('recipe', () => {
  test('shows the whole recipe as written without scripts, with links to it', async ({
    browser,
  }) => {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 320, height: 800 },
    });
    try {
      await page.goto('/unlisted-note/');
      const jump = page.locator('.shell-recipe-jump');
      await expect(jump).toHaveText('Jump to a recipe: Lemon drizzle cake · Lemonade');
      await jump.getByRole('link', { name: 'Lemonade' }).click();
      await expect(page).toHaveURL(/#recipe-lemonade$/);
      const card = page.locator('#recipe-lemon-cake');
      await expect(card.getByRole('heading', { level: 2 })).toHaveText('Lemon drizzle cake');
      await expect(card.locator('.shell-recipe-facts')).toHaveText(
        'Serves 4 · Prep 15 min · Cook 45 min · Total 1 h',
      );
      await expect(card.getByRole('spinbutton')).toHaveCount(0);
      await expect(card.locator('.shell-recipe-ingredients li')).toHaveText([
        '250 g self-raising flour',
        '1/2 lemon',
        'salt to taste',
        '1 1/2 tbsp icing sugar',
      ]);
      await expect(card.getByRole('link', { name: 'Print the recipe' })).toHaveAttribute(
        'href',
        '/_shell/print/lemon-cake/',
      );
      expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
      // The draft's recipe has no print page; its id is the draft's own, which the privacy check
      // looks for everywhere.
      const draft = await page.request.get('/_shell/print/e3fy3bduakfayo0mdegwxszvid/');
      expect(draft.status()).toBe(404);
    } finally {
      await page.close();
    }
  });

  test('scales from the written servings, and says so in one status line', async ({ page }) => {
    await page.goto('/unlisted-note/');
    const card = page.locator('#recipe-lemon-cake');
    const serves = card.getByRole('spinbutton', { name: 'Serves' });
    const items = card.locator('.shell-recipe-ingredients li');
    const status = card.getByRole('status');
    await expect(serves).toHaveValue('4');
    await serves.fill('6');
    await expect(items).toHaveText([
      '375 g self-raising flour',
      '3/4 lemon',
      'salt to taste',
      '2 1/4 tbsp icing sugar',
    ]);
    await expect(status).toHaveText('Quantities for 6 servings.');
    for (const bad of ['', '0', '-2', '2.5', '1001']) {
      await serves.fill(bad);
      await expect(status).toHaveText('Enter a whole number of servings from 1 to 1000.');
      await expect(items.first()).toHaveText('375 g self-raising flour');
    }
    await serves.fill('1');
    await expect(status).toHaveText('Quantities for 1 serving.');
    await serves.fill('4');
    await expect(items).toHaveText([
      '250 g self-raising flour',
      '1/2 lemon',
      'salt to taste',
      '1 1/2 tbsp icing sugar',
    ]);
    await serves.press('ArrowUp');
    // 312.5 g, shown to three significant figures.
    await expect(items.first()).toHaveText('313 g self-raising flour');
    // The other recipe keeps its own servings.
    await expect(page.locator('#recipe-lemonade').getByRole('spinbutton')).toHaveValue('2');
    const size = gzipSync(
      readFileSync('examples/kitchen-sink/dist/_shell/blocks/recipe.js'),
    ).byteLength;
    expect(size).toBeLessThan(1024);
  });

  test('describes each recipe for search engines from the written values', async ({ page }) => {
    await page.goto('/unlisted-note/');
    const data = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(
      (text) => JSON.parse(text) as Record<string, unknown>,
    );
    expect(data.map((d) => d['@type'])).toEqual(['BlogPosting', 'Recipe', 'Recipe']);
    const cake = data[1] ?? {};
    expect(cake).toMatchObject({
      name: 'Lemon drizzle cake',
      recipeYield: '4',
      prepTime: 'PT15M',
      cookTime: 'PT45M',
      totalTime: 'PT1H',
      recipeIngredient: [
        '250 g self-raising flour',
        '1/2 lemon',
        'salt to taste',
        '1 1/2 tbsp icing sugar',
      ],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Heat the oven to 180 °C.' },
        { '@type': 'HowToStep', text: 'Mix everything and bake for 45 minutes.' },
      ],
    });
    expect(String((cake.image as string[])[0])).toMatch(/^https:\/\/.+\/_astro\/lake\..+\.webp$/);
    expect(cake).not.toHaveProperty('nutrition');
    expect(data[2]).not.toHaveProperty('image');
    expect(data[2]).not.toHaveProperty('prepTime');
  });

  test('has a print page that links back, scales, and prints without its controls', async ({
    page,
  }) => {
    await page.goto('/_shell/print/lemon-cake/');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('header, footer')).toHaveCount(0);
    const from = page.locator('.shell-print-from');
    await expect(from.getByRole('link', { name: 'An unlisted note' })).toHaveAttribute(
      'href',
      /\/unlisted-note\/$/,
    );
    await expect(page.getByRole('link', { name: 'Print the recipe' })).toHaveCount(0);
    await expect(page.locator('#recipe-lemonade')).toHaveCount(0);
    const serves = page.getByRole('spinbutton', { name: 'Serves' });
    await serves.fill('8');
    await expect(page.locator('.shell-recipe-ingredients li').first()).toHaveText(
      '500 g self-raising flour',
    );
    await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
    await expect(page.getByRole('status')).toBeHidden();
  });
});

test.describe('event and place', () => {
  test('show the cards without scripts, with a calendar file only for coming, public events', async ({
    browser,
  }) => {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width: 320, height: 800 },
    });
    const outside: string[] = [];
    page.on('request', (request) => {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(request.url()))
        outside.push(request.url());
    });
    try {
      await page.goto('/field-notes/');
      const open = page.locator('#event-open2030');
      await expect(open.getByRole('heading', { level: 2 })).toHaveText('Open day');
      await expect(open.locator('.shell-event-when')).toContainText('2030');
      await expect(open).toContainText('Kingston Town Hall, 4 River Lane, Kingston');
      await expect(open).not.toContainText('This event has passed');
      await expect(open.getByRole('link', { name: 'Add to calendar' })).toHaveAttribute(
        'href',
        '/_shell/events/open2030.ics',
      );
      await expect(open.getByRole('link', { name: 'Google Calendar' })).toHaveAttribute(
        'href',
        /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=Open%20day&dates=20300601T090000Z\/20300601T150000Z/,
      );
      await expect(open.getByRole('link', { name: 'Tickets' })).toHaveAttribute(
        'href',
        'https://tickets.example.com/open-day',
      );

      const fair = page.locator('#event-fair2026');
      await expect(fair.locator('.shell-event-passed')).toHaveText('This event has passed.');
      await expect(fair).toContainText('Price: £5');
      await expect(fair.getByRole('link')).toHaveCount(0);

      const place = page.locator('.shell-block-place');
      await expect(place.getByRole('link', { name: '+44 20 7946 0000' })).toHaveAttribute(
        'href',
        'tel:+442079460000',
      );
      await expect(place.locator('.shell-place-directions a')).toHaveText([
        'OpenStreetMap',
        'Apple Maps',
        'Google Maps',
      ]);
      await expect(place.locator('.shell-place-hours li').nth(4)).toHaveText(
        'Friday: 10:00–14:00, 18:00–01:00',
      );
      // The past New Year is gone; the coming one is listed.
      await expect(place.locator('.shell-place-changes li')).toHaveText([
        /January 1, 2030: Closed \(New Year\)$/,
      ]);
      await expect(page.locator('[data-shell-until], [data-shell-after], [hidden]')).toHaveCount(0);
      expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
      expect(outside).toEqual([]);

      const about = await page.request.get('/about/');
      expect(await about.text()).toContain('<strong>Kingston Town Hall</strong>');
    } finally {
      await page.close();
    }
  });

  test('serve calendar files as calendars, and none for a draft', async ({ request }) => {
    const file = await request.get('/_shell/events/open2030.ics');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toMatch(/^text\/calendar/);
    const body = await file.text();
    expect(body).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(body).toContain('\r\nUID:open2030@');
    expect(body).toContain('\r\nDTSTART:20300601T090000Z\r\nDTEND:20300601T150000Z\r\n');
    expect((await request.get('/_shell/events/e3fy3bduakfayo0mdegwxszvid.ics')).status()).toBe(404);
  });

  test('describe the coming event and the saved place for search engines', async ({ page }) => {
    const data = async () =>
      (await page.locator('script[type="application/ld+json"]').allTextContents()).map(
        (text) => JSON.parse(text) as Record<string, unknown>,
      );
    await page.goto('/field-notes/');
    const events = (await data()).filter((d) => d['@type'] === 'Event');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      name: 'Open day',
      startDate: '2030-06-01T09:00:00Z',
      endDate: '2030-06-01T15:00:00Z',
      location: {
        '@type': 'Place',
        name: 'Kingston Town Hall',
        address: { '@type': 'PostalAddress', streetAddress: '4 River Lane, Kingston' },
      },
      offers: { '@type': 'Offer', url: 'https://tickets.example.com/open-day' },
    });
    await page.goto('/');
    const business = (await data()).filter((d) => d['@type'] === 'LocalBusiness');
    expect(business).toHaveLength(1);
    expect(business[0]).toMatchObject({
      name: 'Kingston Town Hall',
      telephone: '+44 20 7946 0000',
    });
    expect(business[0]?.openingHoursSpecification).toContainEqual({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: 'Friday',
      opens: '18:00',
      closes: '01:00',
    });
    expect(business[0]?.openingHoursSpecification).toContainEqual({
      '@type': 'OpeningHoursSpecification',
      opens: '00:00',
      closes: '00:00',
      validFrom: '2030-01-01',
      validThrough: '2030-01-01',
    });
  });

  test('print without their links', async ({ page }) => {
    await page.goto('/field-notes/');
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#event-open2030 .shell-event-actions')).toBeHidden();
    await expect(page.locator('.shell-place-directions')).toBeHidden();
    await expect(page.locator('.shell-place-hours')).toBeVisible();
  });
});

test('an event is inserted from its form and gets a calendar id', async ({ page }) => {
  await useTestRepo(page);
  await openNewPost(page);
  await bodyToggle(page);
  await bodyRich(page).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByText('Event', { exact: true }).click({ timeout: 5000 });
  const dialog = page.getByRole('dialog', { name: 'Event' });
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Open day', { timeout: 5000 });
  await dialog.getByRole('textbox', { name: 'Starts' }).fill('2030-06-01T10:00');
  await dialog.getByRole('textbox', { name: 'Ends' }).fill('2030-06-01T16:00');
  await dialog.getByRole('textbox', { name: 'Place' }).fill('The Barn, Hill Road');
  await dialog.getByRole('button', { name: 'Insert' }).click({ timeout: 5000 });
  const preview = page.locator('iframe').first().contentFrame().locator('.shell-block-event');
  await expect(preview.getByRole('heading', { name: 'Open day' })).toBeVisible();
  await expect(preview).toContainText('The Barn, Hill Road');
  await (await bodyToggle(page)).click();
  await expect(bodyRaw(page)).toHaveValue(
    /^```block event\nid: [a-z0-9]{6}\ntitle: Open day\nstart: 2030-06-01T10:00\nend: 2030-06-01T16:00\nplace: The Barn, Hill Road\n```/,
  );
});
