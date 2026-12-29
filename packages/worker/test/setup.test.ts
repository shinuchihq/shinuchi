// Setup in the browser (CP-0004): values kept in `state`, Connect GitHub, Get started, the Resend
// set-up, the rebuild commit and the daily webhook check.
import { describe, expect, it } from 'vitest';
import { readAlerts } from '../src/alerts.js';
import { runDispatcher } from '../src/dispatcher/run.js';
import { appJwt, appManifest, appName, pkcs1ToPkcs8 } from '../src/github-app.js';
import { createWorker, type Env } from '../src/index.js';
import { resolveEnv, STORED } from '../src/stored.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const ORIGIN = 'https://writer.example.com';

/** A DER length at `at`: the length and where the contents start. */
function derLength(der: Uint8Array, at: number): [number, number] {
  const first = der[at] ?? 0;
  if (first < 0x80) return [first, at + 1];
  let length = 0;
  for (let i = 1; i <= (first & 0x7f); i++) length = length * 256 + (der[at + i] ?? 0);
  return [length, at + 1 + (first & 0x7f)];
}

/** The PKCS#1 key inside a PKCS#8 one: the contents of its OCTET STRING. */
function unwrapPkcs8(der: Uint8Array): Uint8Array {
  let [, at] = derLength(der, 1); // the outer SEQUENCE
  at += 3; // INTEGER 0
  const [algorithm, next] = derLength(der, at + 1); // the AlgorithmIdentifier SEQUENCE
  at = next + algorithm;
  const [length, start] = derLength(der, at + 1); // the OCTET STRING
  return der.slice(start, start + length);
}

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// The app's key as GitHub hands it over: PKCS#1 PEM, "BEGIN RSA PRIVATE KEY".
const PAIR = (await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)) as CryptoKeyPair;
const PKCS8 = new Uint8Array(
  (await crypto.subtle.exportKey('pkcs8', PAIR.privateKey)) as ArrayBuffer,
);
const PKCS1 = unwrapPkcs8(PKCS8);
const privateKey = `-----BEGIN RSA PRIVATE KEY-----\n${(base64(PKCS1).match(/.{1,64}/g) ?? []).join('\n')}\n-----END RSA PRIVATE KEY-----\n`;

const APP = {
  id: 7,
  slug: 'writer-example-com-cms',
  clientId: 'Iv1.app',
  clientSecret: 'app-secret',
  pem: privateKey,
  owner: 'ana-writer',
  htmlUrl: 'https://github.com/apps/writer-example-com-cms',
  createdAt: '2026-11-20T00:00:00.000Z',
};

const NEWSLETTER = {
  enabled: false,
  provider: 'resend',
  fromName: '',
  fromEmail: 'news@writer.example.com',
  replyTo: '',
  defaultSend: true,
  testTo: '',
  consentNotice: 'Notice',
  welcome: { enabled: false, subject: 'W', body: '' },
  startedAt: null,
  maxConfirmationsPerDay: 90,
  providerOptions: { resend: { segmentId: '' }, kit: { formId: '', testTagId: '' } },
};

const BUNDLE = {
  nextScheduledAt: null,
  repo: 'owner/site',
  settings: {
    site: {
      title: 'Field Notes',
      url: ORIGIN,
      language: 'en',
      postalAddress: '1 Road',
      contactEmail: 'me@writer.example.com',
    },
    newsletter: NEWSLETTER,
    consentNoticeVersion: null,
    modules: [],
  },
};

/** The bundle with a scheduled time, and the newsletter off. */
const bundleWith = (nextScheduledAt: string | null) => ({ ...BUNDLE, nextScheduledAt });

const stateOf = (db: TestD1, key: string) =>
  (db.query('SELECT value FROM state WHERE key = ?', key)[0]?.value as string | undefined) ?? null;
const putState = (db: TestD1, key: string, value: string) =>
  db.query('INSERT INTO state (key, value, updated_at) VALUES (?, ?, ?)', key, value, 'x');

/** A fake of GitHub and Resend: each request is logged and answered by the first matching route. */
function fakeApis(routes: Record<string, (body: unknown) => Response | Promise<Response>>) {
  const log: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = init?.method ?? 'GET';
    // JSON, or a form, as OAuth's token endpoint takes.
    const body =
      typeof init?.body !== 'string'
        ? null
        : init.body.startsWith('{')
          ? (JSON.parse(init.body) as unknown)
          : Object.fromEntries(new URLSearchParams(init.body));
    const auth = new Headers(init?.headers).get('Authorization');
    log.push({ method, url, body, auth });
    const route = routes[`${method} ${url}`] ?? routes[`${method} ${url.split('?')[0] ?? url}`];
    if (route === undefined) return new Response('not mocked', { status: 599 });
    return route(body);
  }) as typeof fetch;
  return { fetch: fetcher, log };
}

function worker(env: Partial<Env>, apis = fakeApis({}), bundle: object = BUNDLE) {
  const db = sqliteD1();
  const full = { DB: db, TOKEN_SECRET: 'x'.repeat(40), ...env } as unknown as Env;
  const instance = createWorker(
    {},
    { bundle: bundle as never, now: () => new Date('2026-11-20T10:00:00Z'), fetch: apis.fetch },
  );
  const call = async (path: string, init: RequestInit = {}) =>
    (await instance.fetch?.(new Request(`${ORIGIN}${path}`, init) as never, full, {
      waitUntil: () => undefined,
    } as unknown as ExecutionContext)) as Response;
  return { db, env: full, call, apis };
}

describe('resolveEnv', () => {
  it('reads nothing when the secrets give every value', async () => {
    const db = sqliteD1();
    const env = {
      DB: db,
      GITHUB_CLIENT_ID: 'id',
      GITHUB_CLIENT_SECRET: 'secret',
      RESEND_API_KEY: 're_x',
      KIT_API_KEY: 'kit_x',
      PROVIDER_WEBHOOK_SECRET: 'whsec_x',
    } as unknown as Env;
    const before = db.calls;
    expect(await resolveEnv(env, ['github', 'webhook'])).toBe(env);
    expect(db.calls).toBe(before);
  });

  it('fills what the secrets lack from state, in one read, and a secret wins', async () => {
    const db = sqliteD1();
    putState(db, STORED.app, JSON.stringify(APP));
    putState(db, STORED.resendKey, 're_stored');
    putState(db, STORED.resendSegment, JSON.stringify({ id: 'seg_1' }));
    putState(db, STORED.resendWebhook, JSON.stringify({ id: 'wh', url: 'u', secret: 'whsec_s' }));
    const env = { DB: db, KIT_API_KEY: 'kit_secret' } as unknown as Env;
    const before = db.calls;
    const out = await resolveEnv(env, ['github', 'provider', 'webhook']);
    expect(db.calls - before).toBe(1);
    expect(out).toMatchObject({
      GITHUB_CLIENT_ID: 'Iv1.app',
      GITHUB_CLIENT_SECRET: 'app-secret',
      RESEND_API_KEY: 're_stored',
      KIT_API_KEY: 'kit_secret',
      PROVIDER_WEBHOOK_SECRET: 'whsec_s',
      resendSegmentId: 'seg_1',
    });
    const withSecrets = await resolveEnv(
      { ...env, GITHUB_CLIENT_ID: 'mine', GITHUB_CLIENT_SECRET: 'mine-s' },
      ['github'],
    );
    expect(withSecrets.GITHUB_CLIENT_ID).toBe('mine');
  });
});

describe('the app manifest', () => {
  it("names the app after the site's address, within GitHub's 34 characters", () => {
    const q7k2 = () => 'q7k2';
    expect(appName('my-site.ana.workers.dev', q7k2)).toBe('my-site.ana CMS q7k2');
    expect(appName('fieldnotes.example', q7k2)).toBe('fieldnotes.example CMS q7k2');
    expect(appName('fieldnotes.example')).not.toBe(appName('fieldnotes.example'));
    const long = appName('a-very-long-worker-name.a-long-account-name.workers.dev', () => 'q7k2');
    expect(long).toBe('a-very-long-worker-name CMS q7k2');
    expect(long.length).toBeLessThanOrEqual(34);
  });

  it("asks for §9.1's permissions, no webhook, and the site's own addresses", () => {
    expect(appManifest(ORIGIN, 'X CMS')).toMatchObject({
      url: ORIGIN,
      hook_attributes: { active: false },
      redirect_url: `${ORIGIN}/oauth/setup/callback`,
      callback_urls: [`${ORIGIN}/oauth/callback`],
      setup_url: `${ORIGIN}/admin/`,
      public: false,
      request_oauth_on_install: false,
      default_permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
    });
  });
});

describe('Connect GitHub', () => {
  it('needs ADMIN_LOGINS first', async () => {
    const t = worker({});
    const response = await t.call('/oauth/setup');
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('ADMIN_LOGINS');
  });

  it('posts the manifest to GitHub with a state that the cookie holds too', async () => {
    const t = worker({ ADMIN_LOGINS: 'Ana-Writer' });
    const response = await t.call('/oauth/setup');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Security-Policy')).toContain(
      'form-action https://github.com',
    );
    const html = await response.text();
    const state = /action="https:\/\/github\.com\/settings\/apps\/new\?state=([\w-]+)"/.exec(
      html,
    )?.[1];
    expect(state).toBeDefined();
    expect(response.headers.get('Set-Cookie')).toContain(`shell_oauth_state=${state ?? ''};`);
    const manifest = JSON.parse(
      (/name="manifest" value="([^"]*)"/.exec(html)?.[1] ?? '').replace(/&quot;/g, '"'),
    ) as { redirect_url: string; name: string };
    expect(manifest.redirect_url).toBe(`${ORIGIN}/oauth/setup/callback`);
    expect(manifest.name).toMatch(/^writer\.example\.com CMS [a-z2-9]{4}$/);
    expect(html).toContain('<b>ana-writer</b>');
  });

  it('says so when the secrets already sign people in', async () => {
    const t = worker({ ADMIN_LOGINS: 'ana', GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 's' });
    expect(await (await t.call('/oauth/setup')).text()).toContain('GitHub is already connected');
  });

  const conversion = (owner: { login: string; type: string }) =>
    fakeApis({
      'POST https://api.github.com/app-manifests/the-code/conversions': () =>
        Response.json(
          {
            id: 7,
            slug: APP.slug,
            client_id: APP.clientId,
            client_secret: APP.clientSecret,
            pem: APP.pem,
            webhook_secret: null,
            html_url: APP.htmlUrl,
            owner,
          },
          { status: 201 },
        ),
    });
  const callbackWith = (t: ReturnType<typeof worker>, state = 's1', cookie = 's1') =>
    t.call(`/oauth/setup/callback?code=the-code&state=${state}`, {
      headers: { Cookie: `shell_oauth_state=${cookie}` },
    });

  it('keeps the app when an admin owns it, and points to its install page', async () => {
    const t = worker(
      { ADMIN_LOGINS: 'Ana-Writer' },
      conversion({ login: 'ana-writer', type: 'User' }),
    );
    expect(await (await t.call('/oauth/setup/status')).json<unknown>()).toEqual({
      connected: false,
    });
    const response = await callbackWith(t);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`href="${APP.htmlUrl}"`);
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(JSON.parse(stateOf(t.db, STORED.app) ?? '{}')).toMatchObject({
      id: 7,
      clientId: APP.clientId,
      owner: 'ana-writer',
    });
    expect(t.apis.log[0]?.auth).toBeNull(); // the code is the only credential
    expect(await (await t.call('/oauth/setup/status')).json<unknown>()).toEqual({
      connected: true,
    });
    // Sign-in now starts with the stored client ID.
    const start = await t.call('/oauth/authorize?provider=github&site_id=x&scope=repo');
    expect(new URL(start.headers.get('Location') ?? '').searchParams.get('client_id')).toBe(
      APP.clientId,
    );
  });

  it('refuses an app another account owns, and keeps nothing', async () => {
    const t = worker(
      { ADMIN_LOGINS: 'ana-writer' },
      conversion({ login: 'mallory', type: 'User' }),
    );
    const response = await callbackWith(t);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('This app belongs to another account');
    expect(stateOf(t.db, STORED.app)).toBeNull();
  });

  it("refuses an organisation's app, which the guide's manual steps cover", async () => {
    const t = worker(
      { ADMIN_LOGINS: 'ana-writer' },
      conversion({ login: 'ana-writer', type: 'Organization' }),
    );
    const response = await callbackWith(t);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('belongs to an organisation');
  });

  it('refuses a state that the cookie does not hold', async () => {
    const t = worker(
      { ADMIN_LOGINS: 'ana-writer' },
      conversion({ login: 'ana-writer', type: 'User' }),
    );
    expect((await callbackWith(t, 's1', 'other')).status).toBe(400);
    expect(t.apis.log).toHaveLength(0);
  });
});

describe('Get started', () => {
  const resend = (extra: Record<string, (body: unknown) => Response | Promise<Response>> = {}) => {
    const made = { domains: [] as { id: string; name: string; status: string }[] };
    return fakeApis({
      'GET https://api.github.com/user': () => Response.json({ login: 'ana-writer' }),
      'GET https://api.resend.com/domains': () =>
        Response.json({ object: 'list', data: made.domains }),
      'POST https://api.resend.com/segments': () =>
        Response.json({ object: 'segment', id: 'seg_9' }),
      'POST https://api.resend.com/webhooks': () =>
        Response.json({ object: 'webhook', id: 'wh_1', signing_secret: 'whsec_c2VjcmV0' }),
      'POST https://api.resend.com/domains': (body) => {
        const name = (body as { name: string }).name;
        made.domains.push({ id: 'dom_1', name, status: 'not_started' });
        return Response.json({ id: 'dom_1', name, status: 'not_started', records: [] });
      },
      'GET https://api.resend.com/domains/dom_1': () =>
        Response.json({
          id: 'dom_1',
          name: 'writer.example.com',
          status: 'not_started',
          records: [
            {
              record: 'DKIM',
              type: 'TXT',
              name: 'resend._domainkey',
              value: 'p=MIG',
              status: 'not_started',
              ttl: 'Auto',
            },
            {
              record: 'SPF',
              type: 'MX',
              name: 'send',
              value: 'feedback-smtp.example.com',
              priority: 10,
              status: 'not_started',
              ttl: 'Auto',
            },
          ],
        }),
      ...extra,
    });
  };
  const admin = (t: ReturnType<typeof worker>, path: string, body?: unknown) =>
    t.call(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ghu_token',
        'X-Shell-Admin': '1',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  it('refuses a provider body that is null or over 64 KB, before it does anything', async () => {
    const t = worker({ ADMIN_LOGINS: 'ana-writer' }, resend());
    expect((await admin(t, '/api/admin/provider', null)).status).toBe(400);
    expect(
      (await admin(t, '/api/admin/provider', { provider: 'resend', apiKey: 'x'.repeat(70_000) }))
        .status,
    ).toBe(413);
  });

  it('sets up afresh when the key is for another Resend account, and copies subscribers in', async () => {
    for (const held of [false, true]) {
      const t = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        resend({
          'GET https://api.resend.com/segments/seg_old': () =>
            held
              ? Response.json({ object: 'segment', id: 'seg_old', name: 'Old' })
              : Response.json({ name: 'not_found', message: 'Not found' }, { status: 404 }),
        }),
      );
      const old = { id: 'wh_old', url: `${ORIGIN}/api/hooks/resend`, secret: 'whsec_b2xk' };
      putState(t.db, STORED.resendSegment, JSON.stringify({ id: 'seg_old' }));
      putState(t.db, STORED.resendWebhook, JSON.stringify(old));
      t.db.query(
        "INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, updated_at) VALUES ('S1', 'ana@example.com', 'active', 'form:/', 'resend', 'c_old', 'x', 'x')",
      );
      const response = await admin(t, '/api/admin/provider', {
        provider: 'resend',
        apiKey: 're_b',
      });
      expect(response.status).toBe(200);
      expect((await response.json<{ problems: string[] }>()).problems).toEqual([]);
      const segment = JSON.parse(stateOf(t.db, STORED.resendSegment) ?? '{}') as { id?: string };
      const webhook = JSON.parse(stateOf(t.db, STORED.resendWebhook) ?? '{}') as { id?: string };
      const ref = t.db.query('SELECT provider_ref FROM subscribers')[0]?.provider_ref;
      expect([segment.id, webhook.id, ref], String(held)).toEqual(
        held ? ['seg_old', 'wh_old', 'c_old'] : ['seg_9', 'wh_1', null],
      );
    }
  });

  it('keeps a Resend key, then makes the segment, the webhook and the domain', async () => {
    const t = worker({ ADMIN_LOGINS: 'ana-writer' }, resend());
    const before = await (
      await admin(t, '/api/admin/setup')
    ).json<{
      provider: { key: string | null };
    }>();
    expect(before.provider.key).toBeNull();

    const response = await admin(t, '/api/admin/provider', {
      provider: 'resend',
      apiKey: ' re_live ',
    });
    expect(response.status).toBe(200);
    const facts = await response.json<Record<string, unknown> & { problems: string[] }>();
    expect(facts.problems).toEqual([]);
    expect(facts).toMatchObject({
      provider: {
        key: 'stored',
        segment: 'created',
        webhook: 'created',
        domain: { name: 'writer.example.com', status: 'not_started' },
      },
      dmarc: 'v=DMARC1; p=none',
    });
    expect(JSON.stringify(facts)).not.toContain('re_live');
    expect(JSON.stringify(facts)).not.toContain('whsec_');
    expect(stateOf(t.db, STORED.resendKey)).toBe('re_live');
    expect(JSON.parse(stateOf(t.db, STORED.resendWebhook) ?? '{}')).toEqual({
      id: 'wh_1',
      url: `${ORIGIN}/api/hooks/resend`,
      secret: 'whsec_c2VjcmV0',
    });
    expect(t.apis.log.find((c) => c.url.endsWith('/webhooks'))?.body).toEqual({
      endpoint: `${ORIGIN}/api/hooks/resend`,
      events: [
        'contact.updated',
        'contact.deleted',
        'email.bounced',
        'email.suppressed',
        'email.complained',
      ],
    });
    expect(
      t.apis.log
        .filter((c) => c.url.includes('resend.com'))
        .every((c) => c.auth === 'Bearer re_live'),
    ).toBe(true);
    // A later look still says the key is the one Get started stored, not a Cloudflare secret.
    const later = await (await admin(t, '/api/admin/setup')).json<{ provider: { key: string } }>();
    expect(later.provider.key).toBe('stored');
  });

  describe('with Kit', () => {
    const kit = (create: () => Response) =>
      fakeApis({
        'GET https://api.github.com/user': () => Response.json({ login: 'ana-writer' }),
        'GET https://api.kit.com/v4/subscribers': () =>
          Response.json({ subscribers: [], pagination: { has_next_page: false } }),
        'POST https://api.kit.com/v4/webhook_endpoints': create,
      });

    it('makes the webhook at Connect, so confirmations arrive on day one (CP-0018 B2)', async () => {
      const t = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        kit(() => Response.json({ webhook_endpoint: { id: 9427, secret: 'kit_whsec' } })),
      );
      const response = await admin(t, '/api/admin/provider', { provider: 'kit', apiKey: 'kit_k' });
      expect(response.status).toBe(200);
      const facts = await response.json<{ problems: string[] }>();
      expect(facts.problems).toEqual([]);
      expect(JSON.stringify(facts)).not.toContain('kit_whsec');
      expect(JSON.parse(stateOf(t.db, 'kit.webhook') ?? '{}')).toEqual({
        id: '9427',
        url: `${ORIGIN}/api/hooks/kit`,
        secret: 'kit_whsec',
      });
      // Connecting again with the webhook in place makes no second one.
      await admin(t, '/api/admin/provider', { provider: 'kit' });
      expect(t.apis.log.filter((c) => c.url.endsWith('/webhook_endpoints'))).toHaveLength(1);
    });

    it('reports a plan without webhooks, or any other failure, and keeps the key', async () => {
      const refused = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        kit(() => new Response('{}', { status: 403 })),
      );
      const a = await admin(refused, '/api/admin/provider', { provider: 'kit', apiKey: 'kit_k' });
      expect((await a.json<{ problems: string[] }>()).problems).toEqual([
        "Kit's plan doesn't include webhooks, so changes made at Kit reach the site once a day.",
      ]);
      expect(stateOf(refused.db, 'kit.webhook')).toBeNull();
      const down = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        kit(() => new Response('{}', { status: 400 })),
      );
      const b = await admin(down, '/api/admin/provider', { provider: 'kit', apiKey: 'kit_k' });
      expect(b.status).toBe(200);
      expect((await b.json<{ problems: string[] }>()).problems).toEqual([
        expect.stringContaining("Kit didn't make the webhook") as unknown,
      ]);
      expect(stateOf(down.db, 'kit.webhook')).toBeNull();
      expect(stateOf(down.db, STORED.kitKey)).toBe('kit_k');
    });
  });

  it('refuses a key Resend refuses, and keeps nothing', async () => {
    const apis = fakeApis({
      'GET https://api.github.com/user': () => Response.json({ login: 'ana-writer' }),
      'GET https://api.resend.com/domains': () => new Response('{}', { status: 401 }),
    });
    const t = worker({ ADMIN_LOGINS: 'ana-writer' }, apis);
    const response = await admin(t, '/api/admin/provider', {
      provider: 'resend',
      apiKey: 're_bad',
    });
    expect(response.status).toBe(403);
    expect((await response.json<{ error: { message: string } }>()).error.message).toContain(
      'Resend refused that API key',
    );
    expect(stateOf(t.db, STORED.resendKey)).toBeNull();
  });

  it('reports sign-in, the settings and scheduling, and is for admins only', async () => {
    const t = worker({ ADMIN_LOGINS: 'ana-writer' }, resend());
    putState(t.db, STORED.app, JSON.stringify(APP));
    putState(t.db, 'github.tokens', 'expiring');
    const facts = await (await admin(t, '/api/admin/setup')).json<Record<string, unknown>>();
    expect(facts).toMatchObject({
      github: { connected: true, via: 'app', app: APP.slug, tokens: 'expiring' },
      site: { customDomain: true, titleSet: true, contactEmail: true, postalAddress: true },
      scheduling: 'github_app',
    });
    expect(JSON.stringify(facts)).not.toContain('app-secret');
    expect((await t.call('/api/admin/setup')).status).toBe(403);
  });

  it('offers Domain Connect only for a link that adds sending records alone (CP-0018 A3)', async () => {
    const link = (url: string) => () =>
      Response.json({
        object: 'connect_link',
        supported: true,
        dns_provider: 'cloudflare',
        links: [{ purpose: 'mail', url }],
      });
    const apply =
      'https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/resend.com/services/mail-send-and-receive-hybrid/apply?domain=writer.example.com';
    const factsWith = async (answer: () => Response) => {
      const t = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        resend({ 'GET https://api.resend.com/domains/dom_1/connect-link': answer }),
      );
      await admin(t, '/api/admin/provider', { provider: 'resend', apiKey: 're_live' });
      const facts = await (
        await admin(t, '/api/admin/setup')
      ).json<{
        provider: { domain: { connect: unknown } };
      }>();
      return facts.provider.domain.connect;
    };
    expect(await factsWith(link(`${apply}&groupId=dkim,outbound,mta`))).toEqual({
      url: `${apply}&groupId=dkim,outbound,mta`,
      dnsProvider: 'cloudflare',
    });
    // The inbound group, or no groups named (all of them), could move the domain's own mail.
    expect(await factsWith(link(`${apply}&groupId=dkim,outbound,inbound`))).toBeNull();
    expect(await factsWith(link(apply))).toBeNull();
    expect(
      await factsWith(() => Response.json({ object: 'connect_link', supported: false })),
    ).toBeNull();
    expect(await factsWith(() => new Response('down', { status: 500 }))).toBeNull();
  });

  it('sends one test email to the Test address, else the contact address (CP-0018 A3)', async () => {
    const t = worker(
      { ADMIN_LOGINS: 'ana-writer', RESEND_API_KEY: 're_live' },
      resend({ 'POST https://api.resend.com/emails': () => Response.json({ id: 'em_1' }) }),
    );
    const response = await admin(t, '/api/admin/test', {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true, to: 'me@writer.example.com' });
    const sent = t.apis.log.find((c) => c.url === 'https://api.resend.com/emails');
    expect(sent?.body).toMatchObject({
      from: '"Field Notes" <news@writer.example.com>',
      to: ['me@writer.example.com'],
      subject: 'A test from Field Notes',
    });
  });

  it('explains why a test can’t be sent yet', async () => {
    const reason = async (env: Partial<Env>, bundle: object) => {
      const t = worker({ ADMIN_LOGINS: 'ana-writer', ...env }, resend(), bundle);
      const response = await admin(t, '/api/admin/test', {});
      return [
        response.status,
        (await response.json<{ error: { message: string } }>()).error.message,
      ];
    };
    const newsletter = (over: object) => ({
      ...BUNDLE,
      settings: { ...BUNDLE.settings, newsletter: { ...NEWSLETTER, ...over } },
    });
    expect(await reason({}, BUNDLE)).toEqual([409, 'Connect Resend first.']);
    expect((await reason({ RESEND_API_KEY: 're_live' }, newsletter({ fromEmail: '' })))[0]).toBe(
      409,
    );
    expect((await reason({ KIT_API_KEY: 'kit' }, newsletter({ provider: 'kit' })))[1]).toMatch(
      /^Kit sends tests to its test tag/,
    );
  });

  describe('Connect Resend (CP-0018 A3)', () => {
    const CLIENT = `${ORIGIN}/oauth/resend/client`;
    const REDIRECT = `${ORIGIN}/oauth/resend/callback`;
    const TOKEN = 'POST https://api.resend.com/oauth/token';
    const b64url = (bytes: ArrayBuffer) =>
      btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    /** Resend's token endpoint, checking PKCE against the challenge the authorize URL carried. */
    const tokens = (challenge: () => string) => ({
      [TOKEN]: async (body: unknown) => {
        const form = body as Record<string, string>;
        if (form.grant_type === 'authorization_code') {
          const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(form.code_verifier ?? ''),
          );
          if (
            b64url(digest) !== challenge() ||
            form.code !== 'code_1' ||
            form.client_id !== CLIENT ||
            form.redirect_uri !== REDIRECT
          )
            return Response.json({ error: 'invalid_grant' }, { status: 400 });
          return Response.json({
            access_token: 'at_1',
            token_type: 'Bearer',
            expires_in: 900,
            refresh_token: 'rt_1',
            scope: 'full_access',
          });
        }
        if (form.refresh_token === 'rt_1')
          return Response.json({
            access_token: 'at_2',
            token_type: 'Bearer',
            expires_in: 900,
            refresh_token: 'rt_2',
          });
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      },
    });

    async function connect(t: ReturnType<typeof worker>) {
      const started = await admin(t, '/api/admin/provider', { provider: 'resend', oauth: true });
      expect(started.status).toBe(200);
      const cookie =
        started.headers.getSetCookie().find((c) => c.startsWith('shell_resend=')) ?? '';
      expect(cookie).toMatch(
        /^shell_resend=[\w-]+; HttpOnly; Secure; SameSite=Lax; Path=\/oauth\/resend; Max-Age=900$/,
      );
      const url = new URL((await started.json<{ authorize: string }>()).authorize);
      return { url, cookie: cookie.split(';')[0] ?? '' };
    }

    it('serves the site’s client ID document, which holds no secret', async () => {
      const t = worker({});
      const response = await t.call('/oauth/resend/client');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        client_id: CLIENT,
        client_name: 'Field Notes',
        client_uri: ORIGIN,
        redirect_uris: [REDIRECT],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'full_access',
      });
    });

    it('connects with PKCE, keeps the grant in place of a pasted key, and sets Resend up', async () => {
      let challenge = '';
      const t = worker({ ADMIN_LOGINS: 'ana-writer' }, resend(tokens(() => challenge)));
      putState(t.db, STORED.resendKey, 're_old');
      const { url, cookie } = await connect(t);
      expect(`${url.origin}${url.pathname}`).toBe('https://api.resend.com/oauth/authorize');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        response_type: 'code',
        client_id: CLIENT,
        redirect_uri: REDIRECT,
        scope: 'full_access',
        code_challenge_method: 'S256',
      });
      challenge = url.searchParams.get('code_challenge') ?? '';
      const state = url.searchParams.get('state') ?? '';

      const back = await t.call(`/oauth/resend/callback?code=code_1&state=${state}`, {
        headers: { Cookie: cookie },
      });
      expect(back.status).toBe(200);
      expect(await back.text()).toContain('Resend is connected');
      expect(back.headers.get('Set-Cookie')).toContain('Max-Age=0');
      const grant = JSON.parse(stateOf(t.db, 'resend.oauth') ?? '{}') as Record<string, string>;
      expect(grant).toMatchObject({ access: 'at_1', refresh: 'rt_1', clientId: CLIENT });
      expect(grant.accessUntil).toBe('2026-11-20T10:15:00.000Z');
      expect(stateOf(t.db, STORED.resendKey)).toBeNull();
      expect(stateOf(t.db, 'resend.oauth.pending')).toBeNull();
      // The segment, the webhook and the domain were made with the access token.
      const made = t.apis.log.filter(
        (c) => c.url.startsWith('https://api.resend.com/') && !c.url.includes('/oauth/'),
      );
      expect(made.length).toBeGreaterThan(0);
      for (const c of made) expect(c.auth).toBe('Bearer at_1');
      expect(stateOf(t.db, STORED.resendSegment)).not.toBeNull();

      const facts = await (
        await admin(t, '/api/admin/setup')
      ).json<{
        provider: { key: string | null; oauthEnded: boolean };
      }>();
      expect(facts.provider).toMatchObject({ key: 'oauth', oauthEnded: false });

      // The same link a second time finds nothing pending.
      const again = await t.call(`/oauth/resend/callback?code=code_1&state=${state}`, {
        headers: { Cookie: cookie },
      });
      expect(again.status).toBe(400);
      expect(await again.text()).toContain('This link has expired');
    });

    it('refuses a callback without the browser’s cookie, or with another state', async () => {
      const t = worker({ ADMIN_LOGINS: 'ana-writer' }, resend(tokens(() => '')));
      const { url, cookie } = await connect(t);
      const state = url.searchParams.get('state') ?? '';
      expect((await t.call(`/oauth/resend/callback?code=code_1&state=${state}`)).status).toBe(400);
      const { cookie: second } = await connect(t);
      const other = await t.call(`/oauth/resend/callback?code=code_1&state=${state}`, {
        headers: { Cookie: second },
      });
      expect(other.status).toBe(400);
      expect(cookie).not.toBe(second);
      expect(t.apis.log.some((c) => c.url.includes('/oauth/token'))).toBe(false);
      expect(stateOf(t.db, 'resend.oauth')).toBeNull();
    });

    it('explains a declined connection and changes nothing', async () => {
      const t = worker({ ADMIN_LOGINS: 'ana-writer' });
      const response = await t.call('/oauth/resend/callback?error=access_denied&state=x');
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("You didn't approve the connection");
      expect(stateOf(t.db, 'resend.oauth')).toBeNull();
    });

    const grant = (until: string, extra: object = {}) =>
      JSON.stringify({
        access: 'at_1',
        accessUntil: until,
        refresh: 'rt_1',
        clientId: CLIENT,
        connectedAt: '2026-11-20T09:00:00.000Z',
        ...extra,
      });
    const deps = (apis: ReturnType<typeof fakeApis>) => ({
      now: () => new Date('2026-11-20T10:00:00Z'),
      fetch: apis.fetch,
    });

    it('uses the access token while it lasts, without calling Resend', async () => {
      const apis = fakeApis({});
      const db = sqliteD1();
      putState(db, 'resend.oauth', grant('2026-11-20T10:10:00.000Z'));
      const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
      expect(env.RESEND_API_KEY).toBe('at_1');
      expect(env.resendOauth).toBe(true);
      expect(apis.log).toHaveLength(0);
    });

    it('refreshes a token that ends within a minute, once, and keeps the new refresh token', async () => {
      const apis = fakeApis(tokens(() => ''));
      const db = sqliteD1();
      putState(db, 'resend.oauth', grant('2026-11-20T10:00:30.000Z'));
      const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
      expect(env.RESEND_API_KEY).toBe('at_2');
      expect(apis.log.map((c) => c.body)).toEqual([
        { grant_type: 'refresh_token', client_id: CLIENT, refresh_token: 'rt_1' },
      ]);
      const kept = JSON.parse(stateOf(db, 'resend.oauth') ?? '{}') as Record<string, unknown>;
      expect(kept).toMatchObject({
        access: 'at_2',
        refresh: 'rt_2',
        accessUntil: '2026-11-20T10:15:00.000Z',
      });
      expect(kept).not.toHaveProperty('claimedAt');
    });

    it('leaves the refresh to the run that claimed it, so a refresh token is never spent twice', async () => {
      const apis = fakeApis(tokens(() => ''));
      const db = sqliteD1();
      putState(
        db,
        'resend.oauth',
        grant('2026-11-20T09:59:00.000Z', { claimedAt: '2026-11-20T09:59:50.000Z' }),
      );
      const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
      expect(env.RESEND_API_KEY).toBeUndefined();
      expect(apis.log).toHaveLength(0);
    });

    it('uses the old token, still valid, while another run holds the refresh', async () => {
      const apis = fakeApis(tokens(() => ''));
      const db = sqliteD1();
      putState(
        db,
        'resend.oauth',
        grant('2026-11-20T10:00:30.000Z', { claimedAt: '2026-11-20T09:59:50.000Z' }),
      );
      const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
      expect(env.RESEND_API_KEY).toBe('at_1');
      expect(apis.log).toHaveLength(0);
    });

    it('keeps a connection made while an older grant was being refreshed', async () => {
      const replacement = JSON.stringify({
        access: 'at_new',
        accessUntil: '2026-11-20T11:00:00.000Z',
        refresh: 'rt_new',
        clientId: CLIENT,
        connectedAt: '2026-11-20T10:00:00.000Z',
      });
      for (const answer of [
        () => Response.json({ access_token: 'at_2', refresh_token: 'rt_2', expires_in: 900 }),
        () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
      ]) {
        const db = sqliteD1();
        putState(db, 'resend.oauth', grant('2026-11-20T10:00:30.000Z'));
        // The writer connects again while Resend answers the old grant's refresh.
        const apis = fakeApis({
          [TOKEN]: () => {
            db.query("UPDATE state SET value = ? WHERE key = 'resend.oauth'", replacement);
            return answer();
          },
        });
        const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
        expect(stateOf(db, 'resend.oauth')).toBe(replacement);
        expect(env.RESEND_API_KEY ?? 'at_new').toBe('at_new');
      }
    });

    it('marks the connection ended when Resend refuses the refresh token', async () => {
      const apis = fakeApis({
        [TOKEN]: () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
      });
      const db = sqliteD1();
      putState(db, 'resend.oauth', grant('2026-11-20T09:00:00.000Z'));
      const env = await resolveEnv({ DB: db } as unknown as Env, ['provider'], deps(apis));
      expect(env.RESEND_API_KEY).toBeUndefined();
      const kept = JSON.parse(stateOf(db, 'resend.oauth') ?? '{}') as Record<string, unknown>;
      expect(kept.ended).toBe('2026-11-20T10:00:00.000Z');
      expect(kept).not.toHaveProperty('claimedAt');
    });

    it('revokes the connection when a Resend key is pasted instead', async () => {
      const t = worker(
        { ADMIN_LOGINS: 'ana-writer' },
        resend({
          'POST https://api.resend.com/oauth/revoke': () => new Response(null, { status: 200 }),
        }),
      );
      putState(t.db, 'resend.oauth', grant('2026-11-20T10:10:00.000Z'));
      const response = await admin(t, '/api/admin/provider', {
        provider: 'resend',
        apiKey: 're_new',
      });
      expect(response.status).toBe(200);
      expect(t.apis.log.find((c) => c.url.endsWith('/oauth/revoke'))?.body).toEqual({
        token: 'rt_1',
        client_id: CLIENT,
      });
      expect(stateOf(t.db, 'resend.oauth')).toBeNull();
      expect(stateOf(t.db, STORED.resendKey)).toBe('re_new');
    });
  });
});

describe('the rebuild commit (dispatcher step 1)', () => {
  const github = (installation: Response) =>
    fakeApis({
      'GET https://api.github.com/repos/owner/site/installation': () => installation,
      'POST https://api.github.com/app/installations/42/access_tokens': () =>
        Response.json(
          { token: 'ghs_install', expires_at: '2026-11-20T11:00:00Z' },
          { status: 201 },
        ),
      'GET https://api.github.com/repos/owner/site/git/ref/heads/main': () =>
        Response.json({ object: { sha: 'head1' } }),
      'GET https://api.github.com/repos/owner/site/git/commits/head1': () =>
        Response.json({ tree: { sha: 'tree1' } }),
      'POST https://api.github.com/repos/owner/site/git/commits': () =>
        Response.json({ sha: 'new1' }, { status: 201 }),
      'PATCH https://api.github.com/repos/owner/site/git/refs/heads/main': () =>
        Response.json({ object: { sha: 'new1' } }),
    });

  it('makes an empty commit on the branch as the app, signed with its key', async () => {
    const db = sqliteD1();
    const apis = github(Response.json({ id: 42 }));
    const env = { DB: db, githubApp: APP } as unknown as Env;
    const result = await runDispatcher(
      env,
      { ...bundleWith('2026-11-20T09:00:00Z'), branch: 'main' },
      { now: () => new Date('2026-11-20T10:00:00Z'), fetch: apis.fetch },
    );
    expect(result).toMatchObject({ ran: true, steps: ['schedule:commit_made'] });
    const commit = apis.log.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'));
    expect(commit?.body).toEqual({
      message: 'Publish posts scheduled for 2026-11-20T09:00:00Z',
      tree: 'tree1',
      parents: ['head1'],
    });
    expect(apis.log.at(-1)?.body).toEqual({ sha: 'new1', force: false });
    expect(commit?.auth).toBe('Bearer ghs_install');
    expect(stateOf(db, 'schedule.for')).toBe('2026-11-20T09:00:00Z');

    // The JWT verifies with the app's public key, so the PKCS#1 key was imported right.
    const jwt = (apis.log[0]?.auth ?? '').replace('Bearer ', '');
    const [header = '', payload = '', signature = ''] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromBase64url(payload)))).toEqual({
      iat: Date.parse('2026-11-20T10:00:00Z') / 1000 - 60,
      exp: Date.parse('2026-11-20T10:00:00Z') / 1000 + 540,
      iss: APP.clientId,
    });
    expect(
      await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        PAIR.publicKey,
        fromBase64url(signature),
        new TextEncoder().encode(`${header}.${payload}`),
      ),
    ).toBe(true);
  });

  it('keeps the slashes of a branch such as release/2026', async () => {
    const db = sqliteD1();
    const apis = fakeApis({
      'GET https://api.github.com/repos/owner/site/installation': () => Response.json({ id: 42 }),
      'POST https://api.github.com/app/installations/42/access_tokens': () =>
        Response.json({ token: 'ghs_install' }, { status: 201 }),
      'GET https://api.github.com/repos/owner/site/git/ref/heads/release/2026': () =>
        Response.json({ object: { sha: 'head1' } }),
      'GET https://api.github.com/repos/owner/site/git/commits/head1': () =>
        Response.json({ tree: { sha: 'tree1' } }),
      'POST https://api.github.com/repos/owner/site/git/commits': () =>
        Response.json({ sha: 'new1' }, { status: 201 }),
      'PATCH https://api.github.com/repos/owner/site/git/refs/heads/release/2026': () =>
        Response.json({ object: { sha: 'new1' } }),
    });
    const env = { DB: db, githubApp: APP } as unknown as Env;
    const result = await runDispatcher(
      env,
      { ...bundleWith('2026-11-20T09:00:00Z'), branch: 'release/2026' },
      { now: () => new Date('2026-11-20T10:00:00Z'), fetch: apis.fetch },
    );
    expect(result).toMatchObject({ steps: ['schedule:commit_made'] });
  });

  it("raises a notice when GitHub refuses, such as an app that isn't installed", async () => {
    const db = sqliteD1();
    const apis = github(new Response('{}', { status: 404 }));
    const env = { DB: db, githubApp: APP } as unknown as Env;
    const result = await runDispatcher(env, bundleWith('2026-11-20T09:00:00Z'), {
      now: () => new Date('2026-11-20T10:00:00Z'),
      fetch: apis.fetch,
    });
    expect(result).toMatchObject({
      steps: expect.arrayContaining(['schedule:commit_failed']) as unknown,
    });
    expect((await readAlerts(db)).map((a) => a.kind)).toContain('schedule_app_failed');
    expect(stateOf(db, 'schedule.for')).toBeNull();
  });

  it('wraps a PKCS#1 key into exactly the PKCS#8 that Web Crypto writes', async () => {
    expect(PKCS1[0]).toBe(0x30); // a SEQUENCE, the RSAPrivateKey
    expect(pkcs1ToPkcs8(PKCS1)).toEqual(PKCS8);
    expect(await appJwt({ clientId: 'x', pem: APP.pem }, new Date())).toMatch(
      /^[\w-]+\.[\w-]+\.[\w-]+$/,
    );
  });
});

describe('the daily Resend webhook check', () => {
  it("re-makes the webhook Get started made when the site's address changes", async () => {
    const db = sqliteD1();
    putState(
      db,
      'resend.webhook',
      JSON.stringify({
        id: 'old',
        url: 'https://old.workers.dev/api/hooks/resend',
        secret: 'whsec_b2xk',
      }),
    );
    const apis = fakeApis({
      'POST https://api.resend.com/webhooks': () =>
        Response.json({ object: 'webhook', id: 'new', signing_secret: 'whsec_bmV3' }),
      'DELETE https://api.resend.com/webhooks/old': () => Response.json({ deleted: true }),
      // The monthly backup reminder goes to the contact address first.
      'POST https://api.resend.com/emails': () => Response.json({ id: 'email_1' }),
      'GET https://api.resend.com/contacts?limit=100&segment_id=seg': () =>
        Response.json({ data: [], has_more: false }),
    });
    const { resendProvider } = await import('@shinuchi/providers');
    const provider = resendProvider({
      apiKey: 're_x',
      segmentId: 'seg',
      site: {
        title: 'T',
        url: ORIGIN,
        language: 'en',
        fromName: 'T',
        fromEmail: 'n@writer.example.com',
        postalAddress: '',
        contactEmail: '',
      },
      version: '1',
      fetch: apis.fetch,
      sleep: () => Promise.resolve(),
    });
    const env = { DB: db } as unknown as Env;
    await runDispatcher(env, bundleWith(null), {
      now: () => new Date('2026-11-20T04:00:00Z'),
      provider,
      fetch: apis.fetch,
    });
    expect(JSON.parse(stateOf(db, 'resend.webhook') ?? '{}')).toEqual({
      id: 'new',
      url: 'https://writer.example.com/api/hooks/resend',
      secret: 'whsec_bmV3',
    });
    expect(apis.log.some((c) => c.method === 'DELETE' && c.url.endsWith('/webhooks/old'))).toBe(
      true,
    );
  });
});
