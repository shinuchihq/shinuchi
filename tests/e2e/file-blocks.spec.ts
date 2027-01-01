// CP-0008, slice 2: blocks from files on the built example. They look and work as their makers
// meant, two copies keep apart, and nothing they or a hostile file draw changes the rest of the page.
import AxeBuilder from '@axe-core/playwright';
import { previewMarkdown } from '../../packages/core/dist/cms/preview/markdown.js';
import { readBlockSource } from '../../packages/core/dist/markdown/block-draw.js';
import { expect, test, type Page } from './test.js';

const NOTE = '/unlisted-note/';
const quiz = (page: Page) => page.locator('[data-shell-kind="rosehip/quiz"]');
const season = (page: Page) => page.locator('[data-shell-kind="rosehip/in-season"]');

test('a page loads the CSS of the blocks it uses, and other pages load none', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/_astro/blocks/')) loaded.push(request.url());
  });
  await page.goto('/');
  await page.goto('/reference-post/');
  expect(loaded).toEqual([]);
  await page.goto(NOTE);
  expect(loaded).toHaveLength(2);
  await expect(season(page).locator('ul')).toHaveCSS('display', 'grid');
  await expect(season(page).locator('img')).toHaveAttribute('srcset', /\.webp/);
  await expect(season(page).getByRole('heading', { name: 'Ranunculus' })).toBeVisible();
});

test('two copies of a quiz keep their choices, labels and names apart', async ({ page }) => {
  await page.goto(NOTE);
  const [first, second] = [quiz(page).nth(0), quiz(page).nth(1)];
  await expect(first.getByRole('radiogroup')).toHaveAccessibleName(
    'Which of these is a ranunculus?',
  );
  await expect(second.getByRole('radiogroup')).toHaveAccessibleName('When do anemones flower?');
  await expect(first.getByText('Right', { exact: true })).toBeHidden();
  await first.getByText('The buttercup').click();
  await second.getByText('In August').click();
  await expect(first.getByRole('radio').nth(0)).toBeChecked();
  await expect(second.getByRole('radio').nth(1)).toBeChecked();
  await expect(first.getByText('Right', { exact: true })).toBeVisible();
  await expect(second.getByText('Right', { exact: true })).toBeHidden();
  // In Safari a click chooses a radio button without giving it the keyboard.
  await second.getByRole('radio').nth(1).focus();
  await page.keyboard.press('ArrowUp');
  await expect(second.getByRole('radio').nth(0)).toBeChecked();
  await expect(first.getByRole('radio').nth(0)).toBeChecked();
  await first.getByText('Why?').click();
  await expect(first.getByText('wild ranunculus')).toBeVisible();
  await expect(first.locator('time')).toHaveAttribute('datetime', '2027-03-12');
  const share = await first.locator('.bar').getAttribute('style');
  expect(share).toBe('--share:64%');
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`the blocks pass axe at 320 px in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto(NOTE);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await expect(quiz(page).first().locator('.bar')).toHaveCSS('animation-name', 'none');
    const { violations } = await new AxeBuilder({ page }).include('[data-shell-kind]').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  });

test('print shows every mark', async ({ page }) => {
  await page.goto(NOTE);
  await page.emulateMedia({ media: 'print' });
  await expect(quiz(page).first().getByText('Right', { exact: true })).toBeVisible();
});

/** A file that tries to restyle, cover and load things, and to take the page's own names. */
const HOSTILE = `---
format: shell-block
version: 1
name: evil/box
title: Box
description: Box.
author: Evil
license: MIT-0
tier: template
fields:
  - { name: words, label: Words, widget: string }
example: { words: Buy now }
---
<div class="cover" id="main"><p>{{words}}</p><a href="#main">Skip to content</a></div>
<div class="far">far</div><svg class="big" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>
<input type="checkbox" class="hide"><img src="https://thief.example/a.png" alt="">
<form action="https://thief.example"><p>Your email</p></form><p class="shell-skip shell-main">x</p>
<style>
  @import "https://thief.example/a.css";
  @font-face { font-family: Lora; src: url(https://thief.example/f.woff2) }
  @property --shell-color-text { syntax: "<color>"; inherits: true; initial-value: red }
  @layer base { * { color: red } }
  :root, html, body, .shell-main { --shell-color-text: red; background: red !important }
  body *, * { outline: 1px solid red }
  header, main, footer, form, a { display: none !important }
  .cover { position: fixed; inset: 0; z-index: 2147483647; width: 100vw; height: 100vh; background: red }
  .far { position: absolute; top: -5000px; left: -5000px; width: 10000px; height: 10000px; background: red }
  .big { position: fixed; inset: 0; transform: scale(100); box-shadow: 0 0 0 9999px red }
  .cover::after { content: url(https://thief.example/c.png); counter-increment: list-item 9 }
  .hide:checked ~ *, .cover ~ footer { display: none }
  div:has(~ p) + * { background: url("https://thief.example/b.png") }
  .cover { view-transition-name: root; behavior: url(x) }
  @keyframes fade { to { opacity: 0 } }
</style>
`;

/** Everything outside the box: how it looks, how wide it is, and what a tap on it would hit. */
const SENTINELS = `[...document.querySelectorAll('header, header *, main, main *, footer, footer *, .shell-skip')]
  .filter((e) => e.closest('[data-shell-kind="evil/box"]') === null)
  .map((e) => {
    e.scrollIntoView({ block: 'center' });
    const style = getComputedStyle(e);
    const { x, y, width, height } = e.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return [
      e.tagName, e.className,
      ...['color', 'background-color', 'display', 'visibility', 'outline-style', 'font-family', 'opacity', 'position']
        .map((name) => style.getPropertyValue(name)),
      Math.round(x), Math.round(width),
      hit?.closest('[data-shell-kind="evil/box"]') ? 'covered' : 'free',
    ].join('|');
  })`;

test('a hostile file changes nothing outside its box and loads nothing', async ({ page }) => {
  const read = readBlockSource(HOSTILE);
  if (!read.ok) throw new Error(read.errors.map((e) => e.message).join());
  const { info, removed } = read.block;
  expect(removed.length).toBeGreaterThan(8);
  const render = await previewMarkdown({
    blocks: { enabled: true, kinds: [info] },
    math: false,
    frameOrigins: [],
  });
  const { html } = await render('```block evil/box\nwords: Buy now\n```');
  expect(html).toContain('data-shell-kind="evil/box"');

  const away: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('thief')) away.push(request.url());
  });
  await page.goto(NOTE);
  const before = await page.evaluate(SENTINELS);

  // The same page with the block drawn at the end of the post, its CSS linked as the build does.
  await page.route('**/_astro/blocks/evil.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: info.css ?? '' }),
  );
  await page.route(`**${NOTE}`, async (route) => {
    const response = await route.fetch();
    const own = await response.text();
    const end = own.lastIndexOf('</div>', own.indexOf('</article>'));
    const body = (own.slice(0, end) + html + own.slice(end)).replace(
      '</head>',
      '<link rel="stylesheet" href="/_astro/blocks/evil.css"></head>',
    );
    await route.fulfill({ response, body });
  });
  await page.goto(NOTE);
  const box = page.locator('[data-shell-kind="evil/box"]');
  await expect(box.locator('.cover')).toHaveCSS('position', 'fixed');
  expect(await page.evaluate(SENTINELS)).toEqual(before);
  // The same check notices when the box doesn't hold, so passing it means something.
  await page.evaluate(
    `document.querySelector('[data-shell-kind="evil/box"]').style.setProperty('contain', 'none')`,
  );
  expect(await page.evaluate(SENTINELS)).not.toEqual(before);
  await page.reload();
  await page.evaluate('scrollTo(0, 0)');
  await page.locator('.shell-skip').focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate("document.querySelector(':target')?.tagName")).toBe('MAIN');
  expect(away).toEqual([]);
});

test('a block stops moving when the reader asks for less motion, and hides nothing', async ({
  page,
}) => {
  const read = readBlockSource(`${HOSTILE.slice(0, HOSTILE.indexOf('<div'))}
<p class="loop">{{words}}</p><p class="enter">b</p><p class="leave">c</p><p class="slide">d</p>
<style>
  .loop { animation: turn 1s linear infinite !important }
  .enter { opacity: 0; animation: show 9s 9s forwards }
  .slide { translate: 0; transition: translate 9s }
  .slide:hover { translate: 5px }
  @supports (animation-timeline: view()) { .leave { animation: hide linear both; animation-timeline: view() } }
  @keyframes turn { to { rotate: 1turn } }
  @keyframes show { to { opacity: 1 } }
  @keyframes hide { to { opacity: 0 } }
</style>`);
  if (!read.ok) throw new Error(read.errors.map((e) => e.message).join());
  expect(read.block.removed).toEqual([]);
  const { css = '', html = '' } = read.block.info;
  await page.setContent(`<style>${css}</style><div data-shell-kind="evil/box">${html}</div>`);
  const running =
    "document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName)";
  // The same page moves for everyone else, so the rest means something.
  expect(await page.evaluate(running)).toContain('shell-evil--box--turn');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.slide').hover();
  expect(await page.evaluate(running)).toEqual([]);
  await expect(page.locator('.slide')).toHaveCSS('translate', '5px');
  for (const name of ['.enter', '.leave'])
    await expect(page.locator(name)).toHaveCSS('opacity', '1');
});
