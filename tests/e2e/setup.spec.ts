// Connect GitHub and Get started in a real browser, under the admin policy (CP-0004; Writer and CMS
// tab). The admin API is mocked for Get started; the Worker's own tests cover it.
import AxeBuilder from '@axe-core/playwright';
import { useTestRepo } from './admin.js';
import { expect, test, type Page } from './test.js';

test('the editor offers Connect GitHub until the site has an app', async ({ page }) => {
  // The local Worker has no GitHub App and no secrets, as a site just made by the Deploy button.
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { name: 'Connect your site to GitHub' })).toBeVisible();
  await expect(page.locator('#shell-status')).toHaveText(
    "Your site isn't connected to GitHub yet.",
  );
  const button = page.getByRole('link', { name: 'Connect GitHub' });
  await expect(button).toHaveAttribute('href', '/oauth/setup');
  await button.click();
  // Without ADMIN_LOGINS, which the Deploy button asks for, the Worker asks for it first.
  await expect(page.getByRole('heading', { name: 'Who runs this site?' })).toBeVisible();
});

test('the Connect GitHub panel follows a dark system setting, background included', async ({
  page,
}) => {
  // Sveltia never starts on this screen, so the page's own color-scheme must darken the background;
  // without it the panel's light text sat on the browser's white (field test, 15 Dec 2026).
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { name: 'Connect your site to GitHub' })).toBeVisible();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
});

const FACTS = {
  github: {
    connected: true,
    via: 'app',
    app: 'my-site-cms',
    appUrl: 'https://github.com/settings/apps/my-site-cms',
    tokens: 'expiring',
  },
  site: {
    url: 'https://fieldnotes.example.com',
    customDomain: true,
    urlSet: true,
    titleSet: true,
    contactEmail: true,
    postalAddress: false,
  },
  newsletter: {
    enabled: false,
    provider: 'resend',
    fromEmail: true,
    testTo: false,
    startedAt: false,
  },
  provider: {
    id: 'resend',
    key: null,
    segment: null,
    webhook: null,
    formId: false,
    domain: null,
    error: null,
  },
  scheduling: 'github_app',
  dmarc: 'v=DMARC1; p=none',
};

const CONNECTED = {
  ...FACTS,
  provider: {
    ...FACTS.provider,
    key: 'stored',
    segment: 'created',
    webhook: 'created',
    domain: {
      name: 'fieldnotes.example.com',
      status: 'not_started',
      records: [
        { type: 'TXT', name: 'resend._domainkey', value: 'p=MIGfMA0', status: 'not_started' },
        {
          type: 'MX',
          name: 'send',
          value: 'feedback-smtp.example.com',
          status: 'not_started',
          priority: 10,
        },
      ],
    },
  },
  problems: [],
};

test('Get started lists what setup still needs, and connects Resend', async ({ page }) => {
  const posts: { body: unknown; admin: string | undefined }[] = [];
  await page.route('**/api/admin/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      posts.push({ body: request.postDataJSON(), admin: request.headers()['x-shell-admin'] });
      return route.fulfill({ json: CONNECTED });
    }
    return route.fulfill({ json: FACTS });
  });
  // The branch this checkout is on decides whether the live-branch step shows, so leave it unknown.
  await page.route('**/_shell/build.json', (route) => route.fulfill({ json: {} }));
  await page.goto('/admin/setup/');
  const steps = page.locator('#checklist > li');
  await expect(steps).toHaveCount(6);
  // The postal address is email's: without a newsletter, nothing asks for it.
  await expect(page.locator('[data-step="site"]')).toContainText('Site is filled in.');
  await expect(page.locator('[data-step="newsletter"] a')).toHaveAttribute('target', '_top');

  await page.getByLabel('API key').fill('re_test_key');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('#provider-result')).toHaveText('Resend is connected.');
  expect(posts).toEqual([{ body: { provider: 'resend', apiKey: 're_test_key' }, admin: '1' }]);
  await expect(page.getByLabel('API key')).toHaveValue('');
  await expect(page.locator('[data-step="provider"]')).toContainText('Resend is connected.');
  // Resend's two records, then the _dmarc record as a row of its own.
  await expect(page.locator('#dns-records tbody tr')).toHaveCount(3);
  await expect(page.locator('#dns-records tbody')).toContainText(
    'feedback-smtp.example.com (priority 10)',
  );
  await expect(page.locator('#dns-records tbody tr').last()).toContainText('v=DMARC1; p=none');
  await expect(page.locator('#dns-text')).toContainText('Proxy status to DNS only');
  await expect(page.locator('#dmarc')).toContainText('_dmarc');
  // The Type column stays one word wide.
  const typeCell = page.locator('#dns-records tbody tr').first().locator('td').first();
  expect((await typeCell.boundingBox())?.height).toBeLessThan(40);

  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.locator('#dns-checked')).toContainText('Checked at');

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('Connect Resend sends the whole editor to Resend, and Kit hides it (CP-0018 A3)', async ({
  page,
}) => {
  const posts: unknown[] = [];
  const authorize = 'https://api.resend.com/oauth/authorize?client_id=x&state=s';
  await page.route('**/api/admin/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      posts.push(request.postDataJSON());
      return route.fulfill({ json: { authorize } });
    }
    return route.fulfill({ json: FACTS });
  });
  await page.route('https://api.resend.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Resend</title>' }),
  );
  await page.goto('/admin/setup/');
  await expect(page.locator('#provider-key-label')).toHaveText('Or paste an API key');
  await page.locator('#provider-choice').selectOption('kit');
  await expect(page.getByRole('button', { name: 'Connect Resend' })).toBeHidden();
  await expect(page.locator('#provider-key-label')).toHaveText('API key');
  await page.locator('#provider-choice').selectOption('resend');
  await page.getByRole('button', { name: 'Connect Resend' }).click();
  await page.waitForURL(authorize);
  expect(posts).toEqual([{ provider: 'resend', oauth: true }]);
});

test('Domain Connect adds the records at the DNS provider in a new tab (CP-0018 A3)', async ({
  page,
}) => {
  const url =
    'https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/resend.com/services/mail/apply?domain=fieldnotes.example.com&groupId=dkim,outbound';
  const withLink = {
    ...CONNECTED,
    provider: {
      ...CONNECTED.provider,
      domain: { ...CONNECTED.provider.domain, connect: { url, dnsProvider: 'cloudflare' } },
    },
  };
  await page.route('**/api/admin/**', (route) => route.fulfill({ json: withLink }));
  await page.goto('/admin/setup/');
  const link = page.getByRole('link', { name: 'Add the records at Cloudflare' });
  await expect(link).toHaveAttribute('href', url);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(page.locator('#dns-text')).toContainText(
    'The button below adds the records at Cloudflare for you.',
  );
});

test('Get started offers enabling the newsletter after connecting and uses the saved domain (CP-0018 A3)', async ({
  page,
}) => {
  const ready = {
    ...CONNECTED,
    provider: { ...CONNECTED.provider, domain: null },
  };
  await page.route('**/api/admin/**', (route) =>
    route.fulfill({ json: route.request().method() === 'POST' ? ready : FACTS }),
  );
  const encode = (value: unknown) =>
    Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64');
  const puts: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('https://api.github.com/repos/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PUT') {
      puts.push({ path, body: request.postDataJSON() as Record<string, unknown> });
      return route.fulfill({ json: { content: {}, commit: { sha: 'c2' } } });
    }
    if (path.endsWith('/site.json'))
      return route.fulfill({
        json: {
          sha: 's1',
          content: encode({
            title: 'Field Notes',
            contactEmail: 'me@example.com',
            url: 'https://new.example.com',
          }),
        },
      });
    return route.fulfill({ json: { sha: 'n1', content: encode({ provider: 'resend' }) } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'ghu_test' }));
  });
  await page.goto('/admin/setup/');
  const enable = page.getByRole('button', { name: 'Turn on the newsletter' });
  await expect(enable).toBeHidden();
  await page.getByLabel('API key').fill('re_test_key');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('#newsletter-on-text')).toContainText(
    'Test emails go to me@example.com.',
  );
  await expect(page.locator('#newsletter-on-text')).toContainText('newsletter@new.example.com');
  await enable.click();
  await expect(page.locator('#newsletter-on-result')).toContainText('The newsletter is on.');
  expect(puts).toHaveLength(1);
  expect(puts[0]?.path).toMatch(/\/contents\/(.+\/)?src\/settings\/newsletter\.json$/);
  const sent = puts[0]?.body ?? {};
  expect(sent).toMatchObject({ message: 'Turn on the newsletter', sha: 'n1' });
  const written = JSON.parse(
    Buffer.from(String(sent.content), 'base64').toString('utf8'),
  ) as Record<string, unknown>;
  expect(written).toMatchObject({
    provider: 'resend',
    enabled: true,
    fromEmail: 'newsletter@new.example.com',
    testTo: 'me@example.com',
  });
});

test('On a site built from live, Turn on the newsletter waits for Publish Changes (CP-0020, §9.4)', async ({
  page,
}) => {
  const ready = { ...CONNECTED, provider: { ...CONNECTED.provider, domain: null } };
  await page.route('**/api/admin/**', (route) =>
    route.fulfill({ json: route.request().method() === 'POST' ? ready : FACTS }),
  );
  await page.route('**/_shell/build.json', (route) => route.fulfill({ json: { branch: 'live' } }));
  const encode = (value: unknown) =>
    Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64');
  const puts: Record<string, unknown>[] = [];
  const moved: string[] = [];
  await page.route('https://api.github.com/repos/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.includes('/git/')) {
      moved.push(path);
      return route.fulfill({ json: {} });
    }
    if (request.method() === 'PUT') {
      puts.push(request.postDataJSON() as Record<string, unknown>);
      return route.fulfill({ json: { content: {}, commit: { sha: 'c2' } } });
    }
    const json = path.endsWith('/site.json')
      ? { title: 'Field Notes', contactEmail: 'me@example.com', url: 'https://new.example.com' }
      : { provider: 'resend' };
    return route.fulfill({ json: { sha: 'n1', content: encode(json) } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'ghu_test' }));
  });
  await page.goto('/admin/setup/');
  // The kitchen-sink sits in a folder of this repository, which isn't offered publishing from live,
  // so mark the page as a site of its own would be.
  await page.evaluate(`document.getElementById('setup').dataset.publish = 'live'`);
  await page.getByLabel('API key').fill('re_test_key');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Turn on the newsletter' }).click();
  const result = page.locator('#newsletter-on-result');
  await expect(result).toContainText('when you press Publish Changes');
  await expect(result).not.toContainText('The newsletter is on.');
  expect(puts).toHaveLength(1);
  expect(puts[0]).toMatchObject({ message: '[skip ci] Turn on the newsletter', sha: 'n1' });
  expect(moved).toEqual([]);
});

/** GitHub's Git data API with main ahead of live, which holds only the last publish. */
async function mockGit(page: Page): Promise<{ method: string; path: string; body: unknown }[]> {
  const writes: { method: string; path: string; body: unknown }[] = [];
  await page.route('https://api.github.com/repos/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/repos\/[^/]+\/[^/]+\//, '');
    if (request.method() !== 'GET') {
      writes.push({ method: request.method(), path, body: request.postDataJSON() });
      return route.fulfill({ status: 201, json: { sha: 'published' } });
    }
    if (path === 'git/ref/heads/main') return route.fulfill({ json: { object: { sha: 'saved' } } });
    if (path === 'git/ref/heads/live') return route.fulfill({ json: { object: { sha: 'live' } } });
    if (path === 'git/commits/saved') return route.fulfill({ json: { tree: { sha: 'files' } } });
    const commit = (sha: string, parent: string) => ({
      sha,
      commit: { tree: { sha: 'old-files' } },
      parents: [{ sha: parent }],
    });
    if (path === 'compare/saved...live')
      return route.fulfill({
        json: {
          ahead_by: 1,
          behind_by: 1,
          merge_base_commit: commit('before', 'first'),
          commits: [commit('live', 'before')],
        },
      });
    return route.fulfill({ status: 404, json: {} });
  });
  return writes;
}

const PUBLISHED = [
  {
    method: 'POST',
    path: 'git/commits',
    body: { message: 'Publish changes', tree: 'files', parents: ['saved'] },
  },
  { method: 'PATCH', path: 'git/refs/heads/live', body: { sha: 'published', force: true } },
];

test('Check publishing moves live itself, with no workflow in the repository (CP-0020)', async ({
  page,
}) => {
  await page.route('**/api/admin/**', (route) => route.fulfill({ json: FACTS }));
  await page.route('**/_shell/build.json', (route) => route.fulfill({ json: { branch: 'main' } }));
  const writes = await mockGit(page);
  await page.addInitScript(() => {
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'ghu_test' }));
  });
  // A site of its own, built from main: the page is marked, and names the branch it saves to.
  await page.route('**/admin/setup/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/ data-publish="[^"]*"/, '')
      .replace('<main id="setup"', '<main id="setup" data-publish="live"')
      .replace(/data-branch="[^"]*"/, 'data-branch="main"');
    await route.fulfill({ response, body });
  });
  await page.goto('/admin/setup/');
  await page.getByRole('button', { name: 'Check publishing' }).click();
  await expect(page.locator('#check-publishing-result')).toContainText('Rebuilding from live.');
  expect(writes).toEqual(PUBLISHED);
});

test('the editor’s line follows as soon as Check publishing sees the site rebuilt', async ({
  page,
}) => {
  await page.clock.install();
  await useTestRepo(page);
  await mockGit(page);
  let branch = 'main';
  await page.route('**/api/admin/**', (route) => route.fulfill({ json: FACTS }));
  await page.route('**/_shell/build.json', (route) =>
    route.fulfill({ json: { builtAt: new Date().toISOString(), commit: 'abcdef123456', branch } }),
  );
  // A site of its own that can publish from live and is still built from main.
  await page.route('**/admin/shell-admin.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/"repo":(null|"[^"]*")/, '"repo":"example/site"')
      .replace(/"branch":(null|"[^"]*")/, '"branch":"main"')
      .replace(/"live":"[^"]*","folder":"[^"]*"/, '"live":"live","folder":""')
      .replace(/"publishChanges":\w+/, '"publishChanges":false')
      .replace(/"canPublish":\w+/, '"canPublish":true');
    await route.fulfill({ response, body });
  });
  await page.route('**/admin/setup/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/ data-publish="[^"]*"/, '')
      .replace('<main id="setup"', '<main id="setup" data-publish="live" data-repo="example/site"')
      .replace(/data-branch="[^"]*"/, 'data-branch="main"');
    await route.fulfill({ response, body });
  });
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.getByRole('button', { name: 'New Post' }).waitFor();
  await page.evaluate(() => {
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'ghu_test' }));
  });
  await page.goto('/admin/#/pages/setup');
  const line = page.locator('#shell-status');
  await expect(line).toContainText('finish Get started');
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Check publishing' }).click();
  await expect(frame.locator('#check-publishing-result')).toContainText('Rebuilding from live.');
  branch = 'live';
  // Its next look at the site, 20 seconds on: well before the line's own, a minute apart.
  await page.clock.fastForward(20_000);
  await expect(line).not.toContainText('finish Get started');
  await expect(line).toContainText('Site rebuilt');
});

for (const built of ['live', 'main'])
  test(`Publish Changes in the editor publishes a site built from ${built} (CP-0020)`, async ({
    page,
  }) => {
    await publishFromEditor(page, built);
  });

/** Presses Publish Changes under the admin policy, on a site whose editor saves to main. */
async function publishFromEditor(page: Page, built: string): Promise<void> {
  await useTestRepo(page);
  // Built before the writer publishes: a build that is always from just now would look like theirs.
  const builtAt = new Date(Date.now() - 1000).toISOString();
  const writes = await mockGit(page);
  await page.route('**/_shell/build.json', (route) =>
    route.fulfill({
      json: { builtAt, commit: 'abcdef123456', branch: built },
    }),
  );
  await page.route('**/admin/shell-admin.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/"repo":(null|"[^"]*")/, '"repo":"example/site"')
      .replace(/"branch":(null|"[^"]*")/, '"branch":"main"')
      .replace(/"live":"[^"]*","folder":"[^"]*"/, '"live":"live","folder":""')
      .replace(/"publishChanges":\w+/, '"publishChanges":true');
    await route.fulfill({ response, body });
  });
  await page.goto('/admin/');
  await page.getByRole('button', { name: /Test Repository/ }).click();
  await page.getByRole('button', { name: 'New Post' }).waitFor();
  await expect(page.locator('#shell-status')).toContainText('Site rebuilt');
  // The test backend has no Publish Changes button, so one of Sveltia's others stands in for it, and
  // sends what Sveltia's sends (5.8.0).
  const { status, looks } = await page.evaluate<{ status: number; looks: object[] }>(`(async () => {
    localStorage.setItem('sveltia-cms.user', JSON.stringify({ token: 'ghu_test' }));
    const other = document.querySelector('#nc-root button[data-shell-label="New Post"]');
    const button = other.cloneNode();
    button.removeAttribute('data-shell-label');
    button.classList.replace('primary', 'secondary');
    button.textContent = button.dataset.label = 'Publish Changes';
    other.after(button);
    const look = () => {
      const { filter, pointerEvents } = getComputedStyle(button);
      return { off: button.disabled, grey: filter.includes('grayscale(1)'), pointerEvents };
    };
    const looks = [look()];
    const sent = fetch('https://api.github.com/repos/example/site/dispatches', {
      method: 'POST',
      body: JSON.stringify({ event_type: 'sveltia-cms-publish' }),
    });
    looks.push(look());
    const { status } = await sent;
    looks.push(look());
    button.remove();
    return { status, looks };
  })()`);
  expect(status).toBe(204);
  // Off and grey at the press, not once GitHub has answered; then it is Sveltia's again.
  const on = { off: false, grey: false, pointerEvents: 'auto' };
  expect(looks).toEqual([on, { off: true, grey: true, pointerEvents: 'none' }, on]);
  // Cloudflare builds main until the writer changes it, so there main gets the commit first.
  const main = { method: 'PATCH', path: 'git/refs/heads/main' };
  expect(writes).toEqual(
    built === 'live'
      ? PUBLISHED
      : [PUBLISHED[0], { ...main, body: { sha: 'published', force: false } }, PUBLISHED[1]],
  );
  await expect(page.locator('#shell-status')).toContainText('Publishing…');
}

test('the editor renews a sign-in GitHub has ended, through the site’s own Worker', async ({
  page,
}) => {
  await page.route('**/oauth/setup/status', (route) =>
    route.fulfill({ json: { connected: true } }),
  );
  const renewals: unknown[] = [];
  await page.route('**/oauth/access_token', (route) => {
    renewals.push(route.request().postDataJSON());
    return route.fulfill({ json: { access_token: 'ghu_new', refresh_token: 'ghr_2' } });
  });
  const taken: string[] = [];
  await page.route('https://api.github.com/**', (route) => {
    const sent = route.request().headers().authorization ?? '';
    if (!sent.endsWith(' ghu_new')) return route.fulfill({ status: 401, json: {} });
    const path = new URL(route.request().url()).pathname;
    taken.push(path);
    // The editor then loads the repository, which this test leaves waiting.
    if (path !== '/user') return;
    return route.fulfill({ json: { id: 1, login: 'ana', name: 'Ana', email: 'ana@example.com' } });
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('sveltia-cms.user') !== null) return;
    const user = { backendName: 'github', id: 1, login: 'ana', name: 'Ana' };
    localStorage.setItem(
      'sveltia-cms.user',
      JSON.stringify({ ...user, token: 'ghu_old', refreshToken: 'ghr_1' }),
    );
  });
  await page.goto('/admin/');
  await expect.poll(() => taken).toContain('/user');
  // Sveltia and the status line ask at the same time, and spend the refresh token once.
  expect(renewals).toEqual([expect.objectContaining({ refresh_token: 'ghr_1' })]);
  const kept = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('sveltia-cms.user') ?? '{}') as object);
  await expect.poll(kept).toMatchObject({ login: 'ana', token: 'ghu_new', refreshToken: 'ghr_2' });
  expect(renewals).toHaveLength(1);
});

test('Send me a test asks the Worker to send one email and says where it went (CP-0018 A3)', async ({
  page,
}) => {
  const on = {
    ...CONNECTED,
    newsletter: { ...CONNECTED.newsletter, enabled: true, fromEmail: true },
    provider: { ...CONNECTED.provider, domain: null },
  };
  const posts: string[] = [];
  await page.route('**/api/admin/**', (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      posts.push(new URL(request.url()).pathname);
      return route.fulfill({ json: { sent: true, to: 'me@example.com' } });
    }
    return route.fulfill({ json: on });
  });
  await page.goto('/admin/setup/');
  await page.getByRole('button', { name: 'Send me a test' }).click();
  await expect(page.locator('#send-test-result')).toContainText('Sent to me@example.com.');
  expect(posts).toEqual(['/api/admin/test']);
});
