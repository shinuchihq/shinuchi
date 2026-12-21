// The subscriber tools in a real browser, under the admin policy (M4.5; §12.6; Writer and CMS tab,
// Status line and subscriber tools). The admin API is mocked here; the Worker's own tests cover it.
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const STATS = {
  counts: { pending: 3, active: 812, unsubscribed: 40, bounced: 2, complained: 0, erased: 1 },
  provider: 'kit',
  contactLimit: 10000,
  activeByProvider: { kit: 700, resend: 112 },
  nextScheduledAt: null,
  lastDispatchAt: '2026-11-13T09:45:00Z',
  alerts: [
    {
      kind: 'contact_limit',
      key: 'resend',
      at: '2026-11-13T09:45:00Z',
      message: 'Your list is nearly full.',
    },
  ],
};

async function mockApi(
  page: Page,
  posts: { path: string; body: unknown; headers: Record<string, string> }[],
) {
  await page.route('**/api/admin/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST')
      posts.push({
        path: url.pathname + url.search,
        body: request.postDataJSON(),
        headers: request.headers(),
      });
    if (url.pathname === '/api/admin/stats') return route.fulfill({ json: STATS });
    if (url.pathname === '/api/admin/subscribers') {
      const second = url.searchParams.get('cursor') === 'A';
      return route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        headers: second ? {} : { Link: '</api/admin/subscribers?cursor=A>; rel="next"' },
        body: second ? 'id,email\r\nB,b@example.com\r\n' : 'id,email\r\nA,a@example.com\r\n',
      });
    }
    if (url.pathname === '/api/admin/import') {
      const { rows } = request.postDataJSON() as { rows: { email: string }[] };
      return route.fulfill({
        json: { results: rows.map((r) => ({ email: r.email, result: 'added' })) },
      });
    }
    if (url.pathname === '/api/admin/alerts/dismiss')
      return route.fulfill({ json: { alerts: [] } });
    if (url.pathname === '/api/admin/erase')
      return route.fulfill({ json: { ok: true, id: 'A', provider: 'unsubscribed' } });
    if (url.pathname === '/api/admin/sync') {
      const done = url.searchParams.get('cursor') !== null;
      return route.fulfill({
        json: done ? { pulled: 0, pushed: 112, next: null } : { pulled: 2, pushed: 0, next: '0' },
      });
    }
    return route.fulfill({ status: 404, body: 'Not found' });
  });
}

test('shows counts, notices and the provider switch, and has no accessibility violations', async ({
  page,
}) => {
  await mockApi(page, []);
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#counts')).toContainText('812');
  await expect(page.locator('#limit')).toHaveText("700 of 10,000 contacts on Kit's free plan");
  await expect(page.locator('#notices')).toContainText('Your list is nearly full.');
  await expect(page.locator('#switch-text')).toHaveText(
    '112 active subscribers are still on Resend. Move them to Kit.',
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('dismisses a notice and marks the notices seen for the status line (CP-0018 A9)', async ({
  page,
}) => {
  const posts: { path: string; body: unknown; headers: Record<string, string> }[] = [];
  await mockApi(page, posts);
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#notices')).toContainText('Your list is nearly full.');
  expect(await page.evaluate(() => localStorage.getItem('shell-notices.seenAt'))).toBe(
    '2026-11-13T09:45:00Z',
  );
  await page.getByRole('button', { name: /^Dismiss: Your list/ }).click();
  await expect(page.locator('#notices')).toHaveText('No notices.');
  expect(posts.at(-1)).toMatchObject({
    path: '/api/admin/alerts/dismiss',
    body: { kind: 'contact_limit', key: 'resend' },
    headers: { 'x-shell-admin': '1' },
  });
});

test('exports every page as one CSV', async ({ page }) => {
  await mockApi(page, []);
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#counts')).toContainText('812');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^subscribers-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(readFileSync(await file.path(), 'utf8')).toBe(
    'id,email\r\nA,a@example.com\r\nB,b@example.com\r\n',
  );
});

test('resumes an import after it stops and the page reloads (CP-0018 A6)', async ({ page }) => {
  const posts: { path: string; body: unknown; headers: Record<string, string> }[] = [];
  await mockApi(page, posts);
  let fail = true;
  await page.route('**/api/admin/import', async (route) => {
    const { rows } = route.request().postDataJSON() as { rows: { email: string }[] };
    if (rows.length < 40 && fail) return route.fulfill({ status: 503, json: {} });
    posts.push({ path: '/api/admin/import', body: { rows }, headers: {} });
    return route.fulfill({
      json: { results: rows.map((r) => ({ email: r.email, result: 'added' })) },
    });
  });
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#counts')).toContainText('812');
  const rows = Array.from({ length: 45 }, (_, i) => `u${String(i)}@example.com`).join('\n');
  await page.locator('#import-file').setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`email\n${rows}\n`),
  });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#message')).toContainText('The import stopped at row 41');
  await page.reload();
  await expect(page.locator('#import-resume')).toContainText(
    'An import of list.csv stopped after 40 of 45 rows.',
  );
  fail = false;
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('#import-summary')).toHaveText('Done: 45 added.');
  await expect(page.locator('#import-results table tr')).toHaveCount(46);
  expect(posts.map((p) => (p.body as { rows: unknown[] }).rows.length)).toEqual([40, 5]);
  await page.reload();
  await expect(page.locator('#counts')).toContainText('812');
  await expect(page.locator('#import-resume')).toBeHidden();
});

test('imports a CSV in batches of 40, leaving out rows the file marks as opted out', async ({
  page,
}) => {
  const posts: { path: string; body: unknown; headers: Record<string, string> }[] = [];
  await mockApi(page, posts);
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#counts')).toContainText('812');
  const rows = Array.from({ length: 45 }, (_, i) => `u${String(i)}@example.com,false`).join('\n');
  await page.locator('#import-file').setInputFiles({
    name: 'substack.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`email,email_disabled\n${rows}\nleft@example.com,true\n`),
  });
  await expect(page.locator('#import-summary')).toContainText(
    '45 addresses to import; 1 opted out in the file',
  );
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#import-summary')).toHaveText('Done: 45 added.');
  const imports = posts.filter((p) => p.path === '/api/admin/import');
  expect(imports.map((p) => (p.body as { rows: unknown[] }).rows.length)).toEqual([40, 5]);
  expect(imports[0]?.body).toMatchObject({ file: 'substack.csv' });
  expect(imports[0]?.headers['x-shell-admin']).toBe('1');
  await expect(page.locator('#import-results table tr')).toHaveCount(46);
});

test('erases after a confirmation, explaining the extra step Kit needs', async ({ page }) => {
  await mockApi(page, []);
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#counts')).toContainText('812');
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Erase ana@example.com?');
    void dialog.accept();
  });
  await page.getByLabel('Address').fill('ana@example.com');
  await page.getByRole('button', { name: 'Erase' }).click();
  await expect(page.locator('#erase-result')).toHaveText(
    "Erased here. Kit can't delete people through its API. To finish erasing, delete this subscriber in Kit.",
  );
});

test('moves subscribers to the new provider, page by page', async ({ page }) => {
  const posts: { path: string; body: unknown; headers: Record<string, string> }[] = [];
  await mockApi(page, posts);
  await page.goto('/admin/subscribers/');
  await page.getByRole('button', { name: 'Move subscribers' }).click();
  await expect(page.locator('#switch-result')).toHaveText(
    'Done: pulled 2 changes, moved 112 subscribers.',
  );
  expect(posts.map((p) => p.path)).toEqual(['/api/admin/sync', '/api/admin/sync?cursor=0']);
  expect(posts[0]?.body).toEqual({ from: 'resend' });
});

test('tells a writer who is not an admin how to get access', async ({ page }) => {
  await page.route('**/api/admin/stats?*', (route) =>
    route.fulfill({
      status: 403,
      json: {
        error: {
          code: 'not_allowed',
          message:
            "Your GitHub account (@bo) isn't allowed to manage subscribers. Ask the site owner to add it to ADMIN_LOGINS.",
        },
      },
    }),
  );
  await page.goto('/admin/subscribers/');
  await expect(page.locator('#message')).toHaveText(
    "Your GitHub account (@bo) isn't allowed to manage subscribers. Ask the site owner to add it to ADMIN_LOGINS.",
  );
  await expect(page.locator('#tools')).toBeHidden();
});
