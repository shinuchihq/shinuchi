// Provider webhooks and the events they apply, the adapter picker, and the welcome email (Worker and
// newsletter tab: Resend adapter and Kit adapter, Webhooks; The dispatcher, event table; §12.4).
import type { EmailProvider, TransactionalMessage } from '@shinuchi/providers';
import { describe, expect, it } from 'vitest';
import { applyEvents } from '../src/events.js';
import { createWorker, type Env } from '../src/index.js';
import { providerFor } from '../src/provider.js';
import { welcomeEmail } from '../src/welcome.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const SITE = {
  title: 'My site',
  url: 'https://writer.example.com',
  language: 'en',
  postalAddress: '1 Road\nTown',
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
  welcome: { enabled: false, subject: 'Welcome to {site}', body: '' },
  startedAt: '2026-01-01T00:00:00Z',
  maxConfirmationsPerDay: 10,
  providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '123', testTagId: '456' } },
};
const NOW = Date.parse('2026-11-13T10:00:00Z');
const SECRET = `whsec_${btoa('a-32-byte-secret-for-svix-tests')}`;
const KIT_SECRET = 'whsec_kit';

const bundle = (newsletter: Partial<typeof NEWSLETTER> = {}) => ({
  nextScheduledAt: null,
  repo: null,
  settings: {
    site: SITE,
    newsletter: { ...NEWSLETTER, ...newsletter },
    consentNoticeVersion: 'abcd1234',
    modules: [],
  },
});

function seed(db: TestD1, email: string, status: string, provider: string | null = 'resend') {
  const id = `01JBX8Q4M2C7RV5T9K3N6W0Y${String(Number(db.query('SELECT COUNT(*) AS n FROM subscribers')[0]?.n ?? 0)).padStart(2, '0')}`;
  db.query(
    "INSERT INTO subscribers (id, email, status, source, provider, created_at, updated_at) VALUES (?, ?, ?, 'form:/', ?, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
    id,
    email,
    status,
    provider,
  );
  db.query('UPDATE counters SET value = value + 1 WHERE name = ?', `status:${status}`);
  if (status === 'active' && provider !== null)
    db.query(
      'INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1',
      `active_provider:${provider}`,
    );
  return id;
}

function setup(env: Partial<Env> = {}) {
  const db = sqliteD1();
  const fullEnv = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    PROVIDER_WEBHOOK_SECRET: SECRET,
    ...env,
  } as unknown as Env;
  const worker = createWorker({}, { bundle: bundle(), now: () => new Date(NOW) });
  const call = async (path: string, init: RequestInit) =>
    (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, init) as never,
      fullEnv,
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )) as Response;
  const counter = (name: string) =>
    (db.query('SELECT value FROM counters WHERE name = ?', name)[0]?.value as number | undefined) ??
    0;
  const status = (email: string) =>
    db.query('SELECT status FROM subscribers WHERE email = ?', email)[0]?.status;
  return { db, call, counter, status };
}

async function svix(body: string, at = NOW, secret = SECRET) {
  const key = Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const t = String(Math.floor(at / 1000));
  const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`msg_1.${t}.${body}`));
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': 'msg_1',
      'svix-timestamp': t,
      'svix-signature': `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`,
    },
    body,
  };
}

async function kitSigned(body: string, at = NOW) {
  const k = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(KIT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const t = String(Math.floor(at / 1000));
  const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Kit-Signature': `t=${t},v1=${hex}` },
    body,
  };
}

describe('POST /api/hooks/resend', () => {
  it('unsubscribes an active row on a verified event, with its consent event and counters', async () => {
    const t = setup();
    const id = seed(t.db, 'ana@example.com', 'active');
    const body = JSON.stringify({
      type: 'contact.updated',
      created_at: '2026-11-13T09:59:00Z',
      data: { id: 'c1', email: 'Ana@Example.com', unsubscribed: true },
    });
    const response = await t.call('/api/hooks/resend', await svix(body));
    expect(response.status).toBe(204);
    expect(t.status('ana@example.com')).toBe('unsubscribed');
    expect(
      t.db.query('SELECT type, evidence FROM consent_events WHERE subscriber_id = ?', id),
    ).toEqual([{ type: 'withdrawn', evidence: '{"provider_event":"msg_1:0"}' }]);
    expect([
      t.counter('status:active'),
      t.counter('status:unsubscribed'),
      t.counter('active_provider:resend'),
    ]).toEqual([0, 1, 0]);
    // A repeat changes nothing.
    expect((await t.call('/api/hooks/resend', await svix(body))).status).toBe(204);
    expect(t.counter('status:unsubscribed')).toBe(1);
  });

  it('marks every bounced address, and ignores unknown addresses', async () => {
    const t = setup();
    seed(t.db, 'a@example.com', 'active');
    seed(t.db, 'b@example.com', 'unsubscribed');
    const body = JSON.stringify({
      type: 'email.bounced',
      created_at: '2026-11-13T09:59:00Z',
      data: { to: ['a@example.com', 'b@example.com', 'nobody@example.com'] },
    });
    expect((await t.call('/api/hooks/resend', await svix(body))).status).toBe(204);
    expect([t.status('a@example.com'), t.status('b@example.com')]).toEqual(['bounced', 'bounced']);
    expect(t.counter('status:bounced')).toBe(2);
  });

  it('answers 401 for a bad signature, 400 for a stale one, 415 for non-JSON and 413 when too big', async () => {
    const t = setup();
    const body = JSON.stringify({ type: 'email.complained', data: { to: ['a@example.com'] } });
    const signed = await svix(body);
    expect(
      (await t.call('/api/hooks/resend', { ...signed, body: body.replace('a@', 'b@') })).status,
    ).toBe(401);
    expect((await t.call('/api/hooks/resend', await svix(body, NOW - 400_000))).status).toBe(400);
    expect(
      (
        await t.call('/api/hooks/resend', {
          ...signed,
          headers: { ...signed.headers, 'Content-Type': 'text/plain' },
        })
      ).status,
    ).toBe(415);
    expect(
      (await t.call('/api/hooks/resend', { ...signed, body: 'x'.repeat(65 * 1024) })).status,
    ).toBe(413);
    const noSecret = setup({ PROVIDER_WEBHOOK_SECRET: '' });
    expect((await noSecret.call('/api/hooks/resend', signed)).status).toBe(401);
  });
});

describe('POST /api/hooks/kit', () => {
  it("confirms a pending row with Kit's id, using the secret the Worker keeps", async () => {
    const t = setup();
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('kit.webhook', ?, '2026-11-13T00:00:00Z')",
      JSON.stringify({
        id: '31',
        url: 'https://writer.example.com/api/hooks/kit',
        secret: KIT_SECRET,
      }),
    );
    const id = seed(t.db, 'ana@example.com', 'pending', null);
    const body = JSON.stringify({
      delivery_id: 1,
      events: [
        {
          id: 'ev1',
          type: 'subscriber.activated',
          created: '2026-11-13T09:59:00Z',
          data: { subscriber: { id: 987654, email_address: 'ana@example.com', state: 'active' } },
        },
      ],
    });
    expect((await t.call('/api/hooks/kit', await kitSigned(body))).status).toBe(204);
    expect(
      t.db.query(
        'SELECT status, provider, provider_ref, confirmed_at FROM subscribers WHERE id = ?',
        id,
      )[0],
    ).toEqual({
      status: 'active',
      provider: 'kit',
      provider_ref: '987654',
      confirmed_at: '2026-11-13T10:00:00.000Z',
    });
    expect(
      t.db.query("SELECT notice_version, evidence FROM consent_events WHERE type = 'confirmed'"),
    ).toEqual([{ notice_version: 'abcd1234', evidence: '{"provider_event":"ev1"}' }]);
    expect([
      t.counter('status:pending'),
      t.counter('status:active'),
      t.counter('active_provider:kit'),
    ]).toEqual([0, 1, 1]);
  });

  it('ignores an activation from before the reader’s latest request, as a late retry sends', async () => {
    const t = setup();
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('kit.webhook', ?, '2026-11-13T00:00:00Z')",
      JSON.stringify({ id: '31', url: 'x', secret: KIT_SECRET }),
    );
    const id = seed(t.db, 'ana@example.com', 'pending', 'kit');
    for (const [type, at] of [
      ['requested', '2026-11-10T00:00:00.000Z'],
      ['confirmed', '2026-11-10T01:00:00.000Z'],
      ['withdrawn', '2026-11-12T00:00:00.000Z'],
      ['requested', '2026-11-13T09:00:00.500Z'],
    ])
      t.db.query(
        'INSERT INTO consent_events (subscriber_id, type, at) VALUES (?, ?, ?)',
        id,
        type ?? '',
        at ?? '',
      );
    const activated = (created: string) =>
      JSON.stringify({
        events: [
          {
            id: created,
            type: 'subscriber.activated',
            created,
            data: { subscriber: { id: 7, email_address: 'ana@example.com' } },
          },
        ],
      });
    await t.call('/api/hooks/kit', await kitSigned(activated('2026-11-10T01:00:00Z')));
    expect(t.status('ana@example.com')).toBe('pending');
    // Kit's times have whole seconds, so the second of the request itself counts.
    await t.call('/api/hooks/kit', await kitSigned(activated('2026-11-13T09:00:00Z')));
    expect(t.status('ana@example.com')).toBe('active');
  });

  it('answers 401 while the Worker holds no Kit secret', async () => {
    const t = setup();
    const body = JSON.stringify({ events: [] });
    expect((await t.call('/api/hooks/kit', await kitSigned(body))).status).toBe(401);
  });
});

describe('applyEvents', () => {
  const opts = { provider: 'resend', noticeVersion: 'v1', now: new Date(NOW) };

  it('follows the event table, in order, for several events on one address', async () => {
    const db = sqliteD1();
    seed(db, 'a@example.com', 'active');
    seed(db, 'e@example.com', 'erased', null);
    const changed = await applyEvents(
      db,
      [
        { id: '1', type: 'confirmed', email: 'a@example.com', at: '' },
        { id: '2', type: 'bounced', email: 'a@example.com', at: '' },
        { id: '3', type: 'complained', email: 'a@example.com', at: '' },
        { id: '4', type: 'unsubscribed', email: 'a@example.com', at: '' },
        { id: '5', type: 'complained', email: 'e@example.com', at: '' },
      ],
      opts,
    );
    expect(changed).toBe(2);
    expect(db.query('SELECT type FROM consent_events ORDER BY id').map((r) => r.type)).toEqual([
      'bounced',
      'complained',
    ]);
    expect(
      db.query("SELECT status FROM subscribers WHERE email = 'a@example.com'")[0]?.status,
    ).toBe('complained');
  });

  it('applies an event once when two deliveries of it race', async () => {
    const db = sqliteD1();
    seed(db, 'a@example.com', 'active');
    const before = (name: string) =>
      db.query('SELECT value FROM counters WHERE name = ?', name)[0]?.value as number;
    const counts = () => [before('status:active'), before('status:unsubscribed')];
    const [active, unsubscribed] = counts();
    const event = { id: '1', type: 'unsubscribed' as const, email: 'a@example.com', at: '' };
    await Promise.all([applyEvents(db, [event], opts), applyEvents(db, [event], opts)]);
    expect(counts()).toEqual([(active ?? 0) - 1, (unsubscribed ?? 0) + 1]);
    expect(db.query("SELECT id FROM consent_events WHERE type = 'withdrawn'")).toHaveLength(1);
  });

  it('costs one lookup per 50 addresses and one batch', async () => {
    const db = sqliteD1();
    for (let i = 0; i < 50; i++) seed(db, `u${String(i)}@example.com`, 'active');
    const before = db.calls;
    await applyEvents(
      db,
      Array.from({ length: 100 }, (_, i) => ({
        id: String(i),
        type: 'unsubscribed' as const,
        email: `u${String(i)}@example.com`,
        at: '',
      })),
      opts,
    );
    expect(db.calls - before).toBe(3);
    expect(
      db.query("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'unsubscribed'")[0]?.n,
    ).toBe(50);
  });
});

describe('providerFor', () => {
  const env = (over: Partial<Env>) => ({ DB: sqliteD1(), ...over }) as unknown as Env;
  const deps = { now: () => new Date(NOW) };

  it('picks the adapter from newsletter.provider, or null while its key or option is missing', () => {
    expect(providerFor(env({ RESEND_API_KEY: 're_x' }), bundle(), deps)?.id).toBe('resend');
    expect(providerFor(env({}), bundle(), deps)).toBeNull();
    expect(
      providerFor(
        env({ RESEND_API_KEY: 're_x' }),
        bundle({ providerOptions: { ...NEWSLETTER.providerOptions, resend: { segmentId: '' } } }),
        deps,
      ),
    ).toBeNull();
    expect(providerFor(env({ KIT_API_KEY: 'k' }), bundle({ provider: 'kit' }), deps)?.id).toBe(
      'kit',
    );
    expect(
      providerFor(
        env({ KIT_API_KEY: 'k' }),
        bundle({
          provider: 'kit',
          providerOptions: { ...NEWSLETTER.providerOptions, kit: { formId: '', testTagId: '' } },
        }),
        deps,
      ),
    ).toBeNull();
  });
});

describe('the welcome email', () => {
  it('renders the welcome Markdown with the one-click unsubscribe headers and footer', () => {
    const message = welcomeEmail({
      to: 'ana@example.com',
      subject: 'Welcome to {site}',
      body: 'Hi, **thanks** for joining {site}.\nRead *the archive*: [archive](https://writer.example.com/archive/).\n\n<script>x</script>',
      site: { ...SITE, fromName: 'My site', fromEmail: 'news@writer.example.com' },
      unsubscribeUrl: 'https://writer.example.com/api/unsubscribe?t=ID.0.mac',
      idempotencyKey: 'welcome:ID:2026-11-13T10:00:00.000Z',
    });
    expect(message.subject).toBe('Welcome to My site');
    expect(message.html).toContain(
      'Hi, <strong>thanks</strong> for joining My site. Read <em>the archive</em>: <a href="https://writer.example.com/archive/" style="color:#1c1b19;">archive</a>.',
    );
    expect(message.html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(message.html).toContain('1 Road<br>\nTown');
    expect(message.text).toBe(
      "Hi, thanks for joining My site. Read the archive: archive (https://writer.example.com/archive/).\n\n<script>x</script>\n\n--\nYou're receiving this because you subscribed to My site at https://writer.example.com.\nUnsubscribe: https://writer.example.com/api/unsubscribe?t=ID.0.mac\n1 Road\nTown\n",
    );
    expect(message.headers).toEqual({
      'List-Unsubscribe': '<https://writer.example.com/api/unsubscribe?t=ID.0.mac>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('leaves the marks in a link’s address alone, in both parts', () => {
    const message = welcomeEmail({
      to: 'ana@example.com',
      subject: 'Welcome',
      body: 'See [the *drafts*](https://example.com/_drafts_/a*b*c) and _this_.',
      site: { ...SITE, fromName: 'My site', fromEmail: 'news@writer.example.com' },
      unsubscribeUrl: 'https://writer.example.com/api/unsubscribe?t=ID.0.mac',
      idempotencyKey: 'welcome:ID:x',
    });
    expect(message.html).toContain(
      'See <a href="https://example.com/_drafts_/a*b*c" style="color:#1c1b19;">the <em>drafts</em></a> and <em>this</em>.',
    );
    expect(message.text).toContain('See the drafts (https://example.com/_drafts_/a*b*c) and this.');
  });

  it('goes out after a confirmation when welcome is on, keyed by subscriber and confirmation time', async () => {
    const db = sqliteD1();
    const sent: TransactionalMessage[] = [];
    let confirmUrl = '';
    const provider: EmailProvider = {
      id: 'resend',
      capabilities: { mode: 'broadcast', confirmations: 'shell', transactional: true },
      upsertContact: () => Promise.resolve({ ref: 'c1' }),
      removeContact: () => Promise.resolve(),
      sendConfirmation: (_to, url) => {
        confirmUrl = url;
        return Promise.resolve();
      },
      sendTransactional: (m) => {
        sent.push(m);
        return Promise.resolve();
      },
    };
    const worker = createWorker(
      {},
      {
        bundle: bundle({
          welcome: { enabled: true, subject: 'Welcome to {site}', body: 'Hello.' },
        }),
        now: () => new Date(NOW),
        provider: () => provider,
      },
    );
    const pending: Promise<unknown>[] = [];
    const call = async (path: string, fields: Record<string, string>) => {
      const response = (await worker.fetch?.(
        new Request(`https://writer.example.com${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'CF-Connecting-IP': '203.0.113.9',
          },
          body: new URLSearchParams(fields).toString(),
        }) as never,
        { DB: db, TOKEN_SECRET: 'x'.repeat(40) } as unknown as Env,
        { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext,
      )) as Response;
      await Promise.all(pending.splice(0));
      return response;
    };
    await call('/api/subscribe', { email: 'ana@example.com' });
    const token = new URL(confirmUrl).searchParams.get('t') ?? '';
    await call('/api/confirm', { t: token });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('Welcome to My site');
    expect(sent[0]?.idempotencyKey).toBe(
      `welcome:${token.split('.')[0] ?? ''}:2026-11-13T10:00:00.000Z`,
    );
    expect(sent[0]?.headers?.['List-Unsubscribe']).toMatch(
      /^<https:\/\/writer\.example\.com\/api\/unsubscribe\?t=[0-9A-Z]{26}\.0\.[\w-]{43}>$/,
    );
  });
});
