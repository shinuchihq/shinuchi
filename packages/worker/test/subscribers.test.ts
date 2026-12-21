// Subscribe, confirm and unsubscribe, with the security primitives (§12.4; Worker and newsletter tab).
import { ProviderError, type EmailProvider } from '@shinuchi/providers';
import { describe, expect, it, vi } from 'vitest';
import { normaliseEmail } from '../src/email-address.js';
import { createWorker, type Env } from '../src/index.js';
import { hmacKey, signToken, verifyToken } from '../src/tokens.js';
import { ulid } from '../src/ulid.js';
import { sqliteD1 } from './sqlite-d1.js';

const SITE = {
  title: 'My site',
  url: 'https://writer.example.com',
  language: 'en',
  postalAddress: '1 Road, Town',
  contactEmail: 'me@writer.example.com',
};
const NEWSLETTER = {
  enabled: true,
  provider: 'resend',
  fromName: '',
  fromEmail: 'news@writer.example.com',
  replyTo: '',
  defaultSend: true,
  testTo: '',
  consentNotice: 'Notice',
  welcome: { enabled: false, subject: 'Welcome', body: '' },
  startedAt: '2026-01-01T00:00:00Z',
  maxConfirmationsPerDay: 2,
  providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '', testTagId: '' } },
};

function fakeProvider() {
  const calls: { method: string; args: unknown[] }[] = [];
  const provider: EmailProvider = {
    id: 'resend',
    capabilities: {
      mode: 'broadcast',
      confirmations: 'shell',
      transactional: true,
      contactLimit: 1000,
    },
    upsertContact: (c) => {
      calls.push({ method: 'upsertContact', args: [c] });
      // An address that already left at the provider (CP-0013).
      return Promise.resolve(
        c.email.startsWith('quit')
          ? { ref: 'contact_1', ended: 'unsubscribed' as const }
          : { ref: 'contact_1' },
      );
    },
    removeContact: (...args) => {
      calls.push({ method: 'removeContact', args });
      return Promise.resolve();
    },
    sendConfirmation: (...args) => {
      calls.push({ method: 'sendConfirmation', args });
      return Promise.resolve();
    },
    sendTransactional: (m) => {
      calls.push({ method: 'sendTransactional', args: [m] });
      return Promise.resolve();
    },
  };
  return { provider, calls };
}

/** Holds each batch back a moment, so a second request reads the row before the first one writes. */
function slowBatches(db: { batch: (s: D1PreparedStatement[]) => Promise<unknown> }) {
  const batch = db.batch.bind(db);
  db.batch = (statements) =>
    new Promise((resolve) => setTimeout(resolve, 20)).then(() => batch(statements));
}

function setup(newsletter: Partial<typeof NEWSLETTER> = {}) {
  const db = sqliteD1();
  const env = { DB: db, TOKEN_SECRET: 'x'.repeat(40) } as unknown as Env;
  let clock = Date.parse('2026-11-12T10:00:00Z');
  const now = () => new Date(clock);
  const fake = fakeProvider();
  const pending: Promise<unknown>[] = [];
  const worker = createWorker(
    {},
    {
      bundle: {
        nextScheduledAt: null,
        repo: null,
        settings: {
          site: SITE,
          newsletter: { ...NEWSLETTER, ...newsletter },
          consentNoticeVersion: 'abcd1234',
          modules: [],
        },
      },
      now,
      provider: () => fake.provider,
      // The other provider, for a row still at Kit after a switch; its calls are logged as kit:*.
      adapter: (_env, id) =>
        id === 'resend'
          ? fake.provider
          : {
              ...fake.provider,
              id: 'kit',
              removeContact: (...args) => {
                fake.calls.push({ method: 'kit:removeContact', args });
                return Promise.resolve();
              },
            },
    },
  );
  const call = async (path: string, init: RequestInit & { ip?: string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set('CF-Connecting-IP', init.ip ?? '203.0.113.7');
    const response = (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, { ...init, headers }) as never,
      env,
      { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext,
    )) as Response;
    await Promise.all(pending.splice(0));
    return response;
  };
  const form = (fields: Record<string, string>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  const counter = (name: string) =>
    (db.query('SELECT value FROM counters WHERE name = ?', name)[0]?.value as number | undefined) ??
    0;
  const row = (email: string) =>
    db.query('SELECT * FROM subscribers WHERE email = ?', email)[0] as
      Record<string, string | null> | undefined;
  return {
    db,
    env,
    call,
    form,
    counter,
    row,
    calls: fake.calls,
    provider: fake.provider,
    advance: (ms: number) => {
      clock += ms;
    },
    now,
  };
}

describe('security primitives', () => {
  it('signs and checks tokens: the shape, then the MAC, and only then the expiry', async () => {
    const t = setup();
    const key = await hmacKey(t.env);
    const id = ulid(Date.parse('2026-11-12T10:00:00Z'));
    const token = await signToken(key, 'confirm', id, 2_000_000_000);
    expect(token).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.2000000000\.[A-Za-z0-9_-]{43}$/);
    expect(await verifyToken(key, 'confirm', token, 1_800_000_000)).toEqual({
      ok: true,
      id,
      expiry: 2_000_000_000,
    });
    expect(await verifyToken(key, 'confirm', token, 2_100_000_000)).toEqual({
      ok: false,
      code: 'token_expired',
    });
    expect(await verifyToken(key, 'unsubscribe', token, 0)).toEqual({
      ok: false,
      code: 'token_invalid',
    });
    // Change the MAC's first character: the last one holds 2 padding bits, so changing it can
    // leave the decoded MAC the same.
    const macAt = token.lastIndexOf('.') + 1;
    const tampered = `${token.slice(0, macAt)}${token[macAt] === 'A' ? 'B' : 'A'}${token.slice(macAt + 1)}`;
    expect(await verifyToken(key, 'confirm', tampered, 2_100_000_000)).toEqual({
      ok: false,
      code: 'token_invalid',
    });
    expect(await verifyToken(key, 'confirm', 'a.b', 0)).toEqual({
      ok: false,
      code: 'token_invalid',
    });
    const forever = await signToken(key, 'unsubscribe', id, 0);
    expect((await verifyToken(key, 'unsubscribe', forever, 9_999_999_999)).ok).toBe(true);
  });

  it('makes and keeps a key in state when TOKEN_SECRET is unset', async () => {
    const t = setup();
    const env = { DB: t.db } as unknown as Env;
    const key = await hmacKey(env);
    const again = await hmacKey(env);
    expect(key).toBe(again);
    expect(t.db.query("SELECT value FROM state WHERE key = 'token_secret'")[0]?.value).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
  });

  it('writes ULIDs in time order, in Crockford Base32', () => {
    const a = ulid(1_000),
      b = ulid(2_000);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });

  it.each([
    [' Ana@Example.COM ', 'ana@example.com'],
    ['ana@localhost', null],
    ['not an address', null],
    [`${'a'.repeat(250)}@b.co`, null],
  ])('normalises %j to %j', (input, output) => {
    expect(normaliseEmail(input)).toBe(output);
  });
});

describe('POST /api/subscribe', () => {
  it('makes a pending row with its consent event, counts it and sends the confirmation', async () => {
    const t = setup();
    const response = await t.call(
      '/api/subscribe',
      t.form({ email: 'Ana@Example.com', source: '/why-i-left/', website: '' }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/subscribe/check-email/');
    const row = t.row('ana@example.com');
    expect(row).toMatchObject({
      status: 'pending',
      source: '/why-i-left/',
      confirm_sent_at: '2026-11-12T10:00:00.000Z',
    });
    const consent = t.db.query('SELECT type, notice_version, evidence FROM consent_events')[0];
    expect(consent).toEqual({
      type: 'requested',
      notice_version: 'abcd1234',
      evidence: '{"page":"/why-i-left/"}',
    });
    expect(t.counter('status:pending')).toBe(1);
    expect(t.counter('confirmations:2026-11-12')).toBe(1);
    const [to, url] = t.calls.find((c) => c.method === 'sendConfirmation')?.args ?? [];
    expect(to).toBe('ana@example.com');
    expect(url).toMatch(
      /^https:\/\/writer\.example\.com\/api\/confirm\?t=[0-9A-Z]{26}\.\d+\.[\w-]{43}$/,
    );
  });

  it('answers JSON callers in JSON', async () => {
    const t = setup();
    const response = await t.call('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ana@example.com' }),
    });
    expect(await response.json()).toEqual({ ok: true });
    const bad = await t.call('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nope' }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'invalid_email' } });
  });

  it('gives the same reply to a filled honeypot, an active address and a repeat within a day, changing nothing', async () => {
    const t = setup();
    await t.call(
      '/api/subscribe',
      t.form({ email: 'bot@example.com', website: 'https://spam.example.org' }),
    );
    expect(t.row('bot@example.com')).toBeUndefined();
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    expect(t.calls.filter((c) => c.method === 'sendConfirmation')).toHaveLength(1);
    expect(t.db.query('SELECT COUNT(*) AS n FROM consent_events')[0]?.n).toBe(1);
  });

  it('refuses an address, sends forms to the error page, and is unavailable while the newsletter is off', async () => {
    const t = setup();
    const bad = await t.call('/api/subscribe', t.form({ email: 'nope' }));
    expect(bad.headers.get('Location')).toBe('/subscribe/error/?code=invalid_email#invalid_email');
    const off = setup({ enabled: false });
    expect(
      (await off.call('/api/subscribe', off.form({ email: 'ana@example.com' }))).headers.get(
        'Location',
      ),
    ).toBe('/subscribe/error/?code=unavailable#unavailable');
  });

  it('allows 5 requests an hour from one address, then replies the same and does nothing', async () => {
    const t = setup();
    for (let i = 0; i < 6; i++)
      await t.call('/api/subscribe', t.form({ email: `r${String(i)}@example.com` }));
    expect(t.row('r4@example.com')).toBeDefined();
    expect(t.row('r5@example.com')).toBeUndefined();
    expect(t.db.query('SELECT bucket FROM rate_buckets')[0]?.bucket).toMatch(
      /^ip:[0-9a-f]{16}:2026-11-12T10$/,
    );
  });

  it('takes two sign-ups of a new address at once as one, with the same reply to both', async () => {
    const t = setup();
    slowBatches(t.db);
    const replies = await Promise.all([
      t.call('/api/subscribe', t.form({ email: 'ana@example.com' })),
      t.call('/api/subscribe', t.form({ email: 'ana@example.com' })),
    ]);
    expect(replies.map((r) => r.status)).toEqual([303, 303]);
    expect(t.db.query('SELECT id FROM subscribers')).toHaveLength(1);
    expect(t.counter('status:pending')).toBe(1);
    expect(t.db.query("SELECT id FROM consent_events WHERE type = 'requested'")).toHaveLength(1);
    expect(t.calls.filter((c) => c.method === 'sendConfirmation')).toHaveLength(1);
  });

  it('counts a returning subscriber once when they sign up twice at once', async () => {
    const t = setup();
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    t.db.query("UPDATE subscribers SET status = 'unsubscribed'");
    t.db.query("UPDATE counters SET value = 0 WHERE name = 'status:pending'");
    t.db.query("UPDATE counters SET value = 1 WHERE name = 'status:unsubscribed'");
    slowBatches(t.db);
    await Promise.all([
      t.call('/api/subscribe', t.form({ email: 'ana@example.com' })),
      t.call('/api/subscribe', t.form({ email: 'ana@example.com' })),
    ]);
    expect([t.counter('status:unsubscribed'), t.counter('status:pending')]).toEqual([0, 1]);
  });

  it('keeps to the day’s cap when sign-ups arrive at once', async () => {
    const t = setup();
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        t.call('/api/subscribe', {
          ...t.form({ email: `p${String(n)}@example.com` }),
          ip: `198.51.100.${String(n)}`,
        }),
      ),
    );
    expect(t.calls.filter((c) => c.method === 'sendConfirmation')).toHaveLength(2);
    expect(t.counter('confirmations:2026-11-12')).toBe(2);
  });

  it('gives a refused confirmation’s place back, and keeps it while the outcome is unknown', async () => {
    const t = setup();
    t.provider.sendConfirmation = () => Promise.reject(new ProviderError('Invalid', true, 422));
    await t.call('/api/subscribe', t.form({ email: 'bad@example.com' }));
    expect(t.counter('confirmations:2026-11-12')).toBe(0);
    t.provider.sendConfirmation = () => Promise.reject(new ProviderError('timeout', false));
    await t.call('/api/subscribe', t.form({ email: 'slow@example.com' }));
    expect(t.counter('confirmations:2026-11-12')).toBe(1);
    expect(t.row('slow@example.com')?.confirm_sent_at).toBeNull();
  });

  it('queues confirmations past the day’s cap', async () => {
    const t = setup();
    for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
      await t.call('/api/subscribe', { ...t.form({ email: `${ip}@example.com` }), ip });
    }
    expect(t.calls.filter((c) => c.method === 'sendConfirmation')).toHaveLength(2);
    expect(t.row('198.51.100.3@example.com')?.confirm_sent_at).toBeNull();
  });
});

describe('confirm and unsubscribe', () => {
  async function pendingToken(t: ReturnType<typeof setup>) {
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    const url = t.calls.find((c) => c.method === 'sendConfirmation')?.args[1] as string;
    return new URL(url).searchParams.get('t') ?? '';
  }

  it('shows one button on GET, so a link scanner confirms no one', async () => {
    const t = setup();
    const token = await pendingToken(t);
    const page = await t.call(`/api/confirm?t=${token}`);
    expect(page.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('Confirm my subscription');
    expect(t.row('ana@example.com')?.status).toBe('pending');
  });

  it('makes the row active on POST, logs it, counts it and syncs the contact', async () => {
    const t = setup();
    const token = await pendingToken(t);
    const response = await t.call('/api/confirm', t.form({ t: token }));
    expect(response.headers.get('Location')).toBe('/subscribe/confirmed/');
    expect(t.row('ana@example.com')).toMatchObject({
      status: 'active',
      provider: 'resend',
      provider_ref: 'contact_1',
    });
    expect(t.counter('status:pending')).toBe(0);
    expect(t.counter('status:active')).toBe(1);
    expect(t.counter('active_provider:resend')).toBe(1);
    expect(
      t.db.query("SELECT evidence FROM consent_events WHERE type = 'confirmed'")[0]?.evidence,
    ).toBe('{"method":"link"}');
    expect((await t.call('/api/confirm', t.form({ t: token }))).headers.get('Location')).toBe(
      '/subscribe/confirmed/',
    );
    expect(t.counter('status:active')).toBe(1);
  });

  it('ends a confirmed row the provider holds as having left, and sends no welcome (CP-0013)', async () => {
    const t = setup({ welcome: { enabled: true, subject: 'Hi', body: 'Welcome' } });
    await t.call('/api/subscribe', t.form({ email: 'quit@example.com' }));
    const url = t.calls.find((c) => c.method === 'sendConfirmation')?.args[1] as string;
    const token = new URL(url).searchParams.get('t') ?? '';
    await t.call('/api/confirm', t.form({ t: token }));
    expect(t.row('quit@example.com')).toMatchObject({
      status: 'unsubscribed',
      provider_ref: 'contact_1',
    });
    expect([
      t.counter('status:active'),
      t.counter('status:unsubscribed'),
      t.counter('active_provider:resend'),
    ]).toEqual([0, 1, 0]);
    expect(t.calls.filter((c) => c.method === 'sendTransactional')).toEqual([]);
  });

  it('counts and logs a confirmation once when two POSTs race', async () => {
    const t = setup();
    const token = await pendingToken(t);
    slowBatches(t.db);
    await Promise.all([
      t.call('/api/confirm', t.form({ t: token })),
      t.call('/api/confirm', t.form({ t: token })),
    ]);
    expect([
      t.counter('status:pending'),
      t.counter('status:active'),
      t.counter('active_provider:resend'),
    ]).toEqual([0, 1, 1]);
    expect(t.db.query("SELECT id FROM consent_events WHERE type = 'confirmed'")).toHaveLength(1);
    // Only the request that confirmed syncs the contact, so the welcome email goes once too.
    expect(t.calls.filter((c) => c.method === 'upsertContact')).toHaveLength(1);
  });

  it('sends expired and invalid links to the error page', async () => {
    const t = setup();
    const token = await pendingToken(t);
    t.advance(8 * 24 * 60 * 60 * 1000);
    expect((await t.call(`/api/confirm?t=${token}`)).headers.get('Location')).toBe(
      '/subscribe/error/?code=token_expired#token_expired',
    );
    expect((await t.call('/api/confirm?t=nonsense')).headers.get('Location')).toBe(
      '/subscribe/error/?code=token_invalid#token_invalid',
    );
  });

  const links = (t: ReturnType<typeof setup>) =>
    t.calls
      .filter((c) => c.method === 'sendConfirmation')
      .map((c) => new URL(c.args[1] as string).searchParams.get('t') ?? '');

  it('doesn’t count a link made before the reader last left (§12.2)', async () => {
    const t = setup();
    const old = await pendingToken(t);
    await t.call('/api/confirm', t.form({ t: old }));
    t.advance(60_000);
    const id = t.row('ana@example.com')?.id ?? '';
    const leave = await signToken(await hmacKey(t.env), 'unsubscribe', id, 0);
    await t.call(`/api/unsubscribe?t=${leave}`, t.form({ from: 'page' }));
    t.advance(60_000);
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    expect(await (await t.call(`/api/confirm?t=${old}`)).text()).toContain(
      'This link no longer works',
    );
    const stale = await t.call('/api/confirm', t.form({ t: old }));
    expect(await stale.text()).toContain('This link no longer works');
    expect(t.row('ana@example.com')?.status).toBe('pending');
    await t.call('/api/confirm', t.form({ t: links(t).at(-1) ?? '' }));
    expect(t.row('ana@example.com')?.status).toBe('active');
  });

  it('still counts an earlier link of the same request after asking again', async () => {
    const t = setup();
    const first = await pendingToken(t);
    t.advance(2 * 24 * 60 * 60 * 1000);
    await t.call('/api/subscribe', t.form({ email: 'ana@example.com' }));
    expect(links(t)).toHaveLength(2);
    await t.call('/api/confirm', t.form({ t: first }));
    expect(t.row('ana@example.com')?.status).toBe('active');
  });

  async function activeToken(t: ReturnType<typeof setup>) {
    await t.call('/api/confirm', t.form({ t: await pendingToken(t) }));
    const id = t.row('ana@example.com')?.id ?? '';
    return signToken(await hmacKey(t.env), 'unsubscribe', id, 0);
  }

  it('unsubscribes at once on an RFC 8058 one-click POST, and removes the contact', async () => {
    const t = setup();
    const token = await activeToken(t);
    const response = await t.call(
      `/api/unsubscribe?t=${token}`,
      t.form({ 'List-Unsubscribe': 'One-Click' }),
    );
    expect([response.status, await response.text()]).toEqual([200, 'Unsubscribed']);
    expect(t.row('ana@example.com')?.status).toBe('unsubscribed');
    expect(t.counter('status:active')).toBe(0);
    expect(t.counter('status:unsubscribed')).toBe(1);
    expect(t.counter('active_provider:resend')).toBe(0);
    expect(t.calls.find((c) => c.method === 'removeContact')?.args).toEqual([
      'contact_1',
      'unsubscribed',
    ]);
    expect(
      (await t.call(`/api/unsubscribe?t=${token}`, t.form({ 'List-Unsubscribe': 'One-Click' })))
        .status,
    ).toBe(200);
    expect(t.counter('status:unsubscribed')).toBe(1);
  });

  it('counts and logs an unsubscribe once when two one-click POSTs race', async () => {
    const t = setup();
    const token = await activeToken(t);
    slowBatches(t.db);
    const post = () =>
      t.call(`/api/unsubscribe?t=${token}`, t.form({ 'List-Unsubscribe': 'One-Click' }));
    await Promise.all([post(), post()]);
    expect([
      t.counter('status:active'),
      t.counter('status:unsubscribed'),
      t.counter('active_provider:resend'),
    ]).toEqual([0, 1, 0]);
    expect(t.db.query("SELECT id FROM consent_events WHERE type = 'withdrawn'")).toHaveLength(1);
  });

  it("removes the contact at the row's own provider after a switch", async () => {
    const t = setup();
    const token = await activeToken(t);
    t.db.query("UPDATE subscribers SET provider = 'kit', provider_ref = 'kit_9'");
    await t.call(`/api/unsubscribe?t=${token}`, t.form({ 'List-Unsubscribe': 'One-Click' }));
    expect(t.calls.filter((c) => c.method.endsWith('removeContact'))).toEqual([
      { method: 'kit:removeContact', args: ['kit_9', 'unsubscribed'] },
    ]);
  });

  it('takes the one-click POST as multipart/form-data, as RFC 8058 §3.2 says a mail client should send it', async () => {
    const t = setup();
    const token = await activeToken(t);
    const body = new FormData();
    body.set('List-Unsubscribe', 'One-Click');
    const response = await t.call(`/api/unsubscribe?t=${token}`, { method: 'POST', body });
    expect([response.status, await response.text()]).toEqual([200, 'Unsubscribed']);
    expect(t.row('ana@example.com')?.status).toBe('unsubscribed');
  });

  it('refuses a body whose Content-Length is over the limit without reading it', async () => {
    const t = setup();
    const request = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(10 * 1024 * 1024),
      },
      body: 'email=ana%40example.com',
    };
    expect((await t.call('/api/subscribe', request)).status).toBe(413);
    expect(t.row('ana@example.com')).toBeUndefined();
  });

  it('refuses a multipart body over 4 KB', async () => {
    const t = setup();
    const token = await activeToken(t);
    const body = new FormData();
    body.set('List-Unsubscribe', 'One-Click');
    body.set('padding', 'x'.repeat(5000));
    const response = await t.call(`/api/unsubscribe?t=${token}`, { method: 'POST', body });
    expect(response.status).toBe(413);
    expect(t.row('ana@example.com')?.status).toBe('active');
  });

  it('shows one button on GET, and lands on /unsubscribed/ from the page', async () => {
    const t = setup();
    const token = await activeToken(t);
    expect(await (await t.call(`/api/unsubscribe?t=${token}`)).text()).toContain(
      '>Unsubscribe</button>',
    );
    expect(
      (await t.call(`/api/unsubscribe?t=${token}`, t.form({ from: 'page' }))).headers.get(
        'Location',
      ),
    ).toBe('/unsubscribed/');
  });

  it('answers a bad token with 400 for one-click, and offers a new link otherwise', async () => {
    const t = setup();
    expect(
      (await t.call('/api/unsubscribe?t=bad', t.form({ 'List-Unsubscribe': 'One-Click' }))).status,
    ).toBe(400);
    expect(await (await t.call('/api/unsubscribe?t=bad')).text()).toContain('email you a new one');
  });

  it('emails a fresh link to an active address, and replies the same for any other', async () => {
    const t = setup();
    await activeToken(t);
    const known = await (
      await t.call('/api/unsubscribe', t.form({ email: 'ana@example.com' }))
    ).text();
    const unknown = await (
      await t.call('/api/unsubscribe', t.form({ email: 'bo@example.com' }))
    ).text();
    expect(known).toBe(unknown);
    const sent = t.calls.filter((c) => c.method === 'sendTransactional');
    expect(sent).toHaveLength(1);
    expect((sent[0]?.args[0] as { to: string }).to).toBe('ana@example.com');
  });
});

describe('health', () => {
  it('reports ok: false for a TOKEN_SECRET under 32 characters', async () => {
    const worker = createWorker(
      {},
      {
        bundle: {
          nextScheduledAt: null,
          repo: null,
          settings: { site: SITE, newsletter: NEWSLETTER, consentNoticeVersion: null, modules: [] },
        },
      },
    );
    const env = { DB: sqliteD1(), TOKEN_SECRET: 'short' } as unknown as Env;
    const response = (await worker.fetch?.(
      new Request('https://writer.example.com/api/health') as never,
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    )) as Response;
    expect(await response.json()).toMatchObject({ ok: false });
  });
});
