// Finding one's way around /admin (M5.9; §2, §9; Writer and CMS tab, Admin page). shell-admin.css
// changes a few of Sveltia's screens by holding on to its markup, which can change in any release.
// Each test here checks one of those changes in a real browser and fails loudly when Sveltia's
// markup moves, so a Sveltia upgrade can't quietly undo them.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { useTestRepo, writeOpfs } from './admin.js';

/** One post in the test backend's store, so the entry list has a row and its toolbar. */
async function seedPost(page: Page): Promise<void> {
  const config = await (await page.request.get('/admin/config.yml')).text();
  const folder = /- name: posts\n(?: {4}.*\n)*? {4}folder: (\S+)/.exec(config)?.[1];
  if (folder === undefined) throw new Error('config.yml has no posts folder');
  await writeOpfs(
    page,
    `${folder}/nav-fixture/index.md`,
    '---\nid: navfixture0000000000000001\ntitle: A post\ndate: 2026-11-23T09:00:00Z\ndraft: true\n---\n\nText.\n',
  );
}

async function openEditor(page: Page, hash = '#/collections/posts'): Promise<void> {
  await useTestRepo(page);
  await page.goto('/admin/');
  await seedPost(page);
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.getByRole('treeitem', { name: /Posts/ }).first().waitFor();
  await page.goto(`/admin/${hash}`);
}

/** The tests' TypeScript config has no DOM library, so the browser calls are typed here. */
type Styles = (element: unknown, pseudo?: string) => { content: string; backgroundColor: string };
interface Box {
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { width: number; height: number; top: number };
  scrollWidth: number;
  clientWidth: number;
}

/** The text a pseudo-element draws, as CSS gives it, quotes included. */
const pseudo = (page: Page, selector: string, which = '::after') =>
  page
    .locator(selector)
    .evaluateAll(
      (elements: unknown[], w: string) =>
        elements.map(
          (e) =>
            (globalThis as unknown as { getComputedStyle: Styles }).getComputedStyle(e, w).content,
        ),
      which,
    );

test('the page buttons show their names, as Sveltia gives them', async ({ page }) => {
  await openEditor(page);
  const buttons = page.locator(
    "[role='radiogroup'][aria-controls='page-container'] [role='radio'][aria-label]",
  );
  const labels = await buttons.evaluateAll((e: Box[]) =>
    e.map((b) => b.getAttribute('aria-label')),
  );
  expect(labels).toEqual(['Contents', 'Assets', 'Get started', 'Blocks', 'Subscribers']);
  expect(
    await pseudo(page, "[role='radiogroup'][aria-controls='page-container'] [role='radio']"),
  ).toEqual(labels.map((l) => `"${String(l)}"`));
  // The name is drawn, not cut: each button is wider than its icon and the bar doesn't overflow.
  for (const box of await buttons.evaluateAll((e: Box[]) =>
    e.map((b) => b.getBoundingClientRect().width),
  ))
    expect(box).toBeGreaterThan(60);
  const bar = page.locator('.sui.toolbar:has([aria-controls="page-container"])').first();
  expect(await bar.evaluate((e: Box) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test('the phone’s bottom bar names its buttons too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page, '#/collections');
  expect(
    await pseudo(page, "[role='radiogroup'][aria-controls='page-container'] [role='radio']"),
  ).toEqual(['"Contents"', '"Assets"', '"Menu"']);
});

test('the + menu reads Create and offers each kind of entry', async ({ page }) => {
  await openEditor(page);
  const button = page.locator("button[aria-haspopup='menu'][aria-label='Create Entry or Assets']");
  await expect(button).toBeVisible();
  expect(await pseudo(page, "button[aria-label='Create Entry or Assets']")).toEqual(['"Create"']);
  await button.click();
  const menu = page.getByRole('menu', { name: 'Create Entry or Assets' });
  for (const name of ['Post', 'Page', 'Author', 'Tag', 'Assets'])
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
});

test('each collection’s New button names what it makes', async ({ page }) => {
  await openEditor(page);
  // The button with Sveltia's Cmd/Ctrl+E shortcut; nav.ts gives it a name and the same aria-label.
  const button = page.locator("button[aria-keyshortcuts$='+E']").first();
  await expect(button).toHaveAttribute('aria-label', 'New Post');
  await expect(button).toHaveAttribute('data-shell-label', 'New Post');
  expect(await pseudo(page, "button[aria-keyshortcuts$='+E']")).toEqual(['"New Post"']);
  await expect(button.locator(':scope > .label')).toBeHidden();
  await page.getByRole('treeitem', { name: /Pages/ }).first().click();
  await expect(button).toHaveAttribute('aria-label', 'New Page');
  await button.click();
  await expect(page).toHaveURL(/#\/collections\/pages\/new$/);
});

test('the entry list hides Show Assets, and keeps the view buttons', async ({ page }) => {
  await openEditor(page);
  const toolbar = page.getByRole('toolbar', { name: 'Entry List' });
  await expect(toolbar.getByRole('radio', { name: 'List View' })).toBeVisible();
  // Sveltia still renders the switch; shell-admin.css hides it with the line before it.
  const showAssets = toolbar.getByRole('button', { name: 'Show Assets', includeHidden: true });
  await expect(showAssets).toHaveCount(1);
  await expect(showAssets).toBeHidden();
  await expect(toolbar.locator("[role='separator'][aria-orientation='vertical']")).toBeHidden();
});

test('Sveltia’s Settings dialog hides the AI and Media panels', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Show Account Menu' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  for (const key of ['ai', 'media'])
    await expect(dialog.locator(`[role='tab'][aria-controls='prefs-tab-${key}']`)).toBeHidden();
  for (const name of ['Appearance', 'Language', 'Contents', 'Accessibility', 'Data Management'])
    await expect(dialog.getByRole('tab', { name })).toBeVisible();
});

test('a post’s ID is set but not shown, and Body follows Subtitle', async ({ page }) => {
  await openEditor(page, '#/collections/posts/new');
  await page.locator("[data-key-path='title']").first().waitFor();
  const id = page.locator("[data-field-type='uuid'][data-key-path='id']");
  await expect(id).toHaveCount(1);
  await expect(id).toBeHidden();
  const order = await page
    .locator('[data-key-path]:not([data-key-path*="."])')
    .evaluateAll((e: Box[]) => e.map((f) => f.getAttribute('data-key-path')));
  expect(order.indexOf('body')).toBe(order.indexOf('subtitle') + 1);
});

test('a post shows Title, Subtitle and Body while writing, the rest behind Post settings (CP-0018 A4)', async ({
  page,
}) => {
  await openEditor(page, '#/collections/posts/new');
  const title = page.locator("[data-key-path='title']").first();
  await title.waitFor();
  const settings = page.getByRole('button', { name: /^Post settings/ });
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  for (const key of ['subtitle', 'body'])
    await expect(page.locator(`[data-key-path='${key}']`).first()).toBeVisible();
  // The button follows the body, and the settings come after it.
  await expect(page.locator("[data-key-path='body'] + button.shell-post-settings")).toHaveCount(1);
  for (const key of ['date', 'draft', 'visibility'])
    await expect(page.locator(`[data-key-path='${key}']`).first()).toBeHidden();
  // A field Sveltia refuses on save stays in view while the rest are folded away.
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.locator("[data-key-path='date']").first()).toBeVisible();
  await expect(page.locator("[data-key-path='draft']").first()).toBeHidden();
  await settings.click();
  await expect(settings).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator("[data-key-path='draft']").first()).toBeVisible();
  // The choice lasts for the next post.
  await page.reload();
  await expect(page.getByRole('button', { name: /^Post settings/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(page.locator("[data-key-path='draft']").first()).toBeVisible();
  const ax = await new AxeBuilder({ page }).include('button.shell-post-settings').analyze();
  expect(ax.violations).toEqual([]);
});

test('the status line and Get started follow the editor’s theme, not the system’s', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/api/admin/setup', (route) =>
    route.fulfill({ status: 403, json: { error: 'not an admin' } }),
  );
  await openEditor(page);
  const status = page.locator('#shell-status');
  const background = () =>
    status.evaluate(
      (e: unknown) =>
        (globalThis as unknown as { getComputedStyle: Styles }).getComputedStyle(e).backgroundColor,
    );
  const dark = await background();
  await page.getByRole('button', { name: 'Show Account Menu' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Light' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(background).not.toBe(dark);
  await page.goto('/admin/#/pages/setup');
  const frame = page.locator('iframe').first().contentFrame();
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(frame.locator('html')).toHaveAttribute('data-framed', '');
});

test('on a phone the status line wraps, and the editor starts below it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/admin/stats', (route) =>
    route.fulfill({
      json: {
        counts: {},
        provider: 'resend',
        contactLimit: 1000,
        activeByProvider: {},
        nextScheduledAt: '2026-12-01T03:30:00Z',
        lastDispatchAt: null,
        alerts: [
          {
            kind: 'contact_limit',
            key: 'resend',
            at: '2026-11-24T09:45:00Z',
            message: 'Your list is near the limit.',
          },
        ],
      },
    }),
  );
  await openEditor(page, '#/collections');
  const status = page.locator('#shell-status');
  await expect(status.getByRole('link', { name: /in Subscribers/ })).toBeInViewport({
    timeout: 10_000,
  });
  const height = await status.evaluate((e: Box) => e.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(28);
  const top = await page.locator('#nc-root').evaluate((e: Box) => e.getBoundingClientRect().top);
  expect(top).toBe(height);
});
