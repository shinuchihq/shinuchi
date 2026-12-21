// Admin access and the admin endpoints (§12.6; Worker and newsletter tab, Admin endpoints; Interfaces
// tab, Worker API and Tokens and cookies).
import type { EmailProvider, ProviderEvent } from '@shinuchi/providers';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/crypto.js';
import { createWorker, type Env } from '../src/index.js';
import { raiseAlert, readAlerts } from '../src/alerts.js';
import { csvCell } from '../src/routes/admin.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const SITE = {
  title: 'My site',
  url: 'https://writer.example.com',
  language: 'en',
  postalAddress: '1 Road',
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
  welcome: { enabled: false, subject: 'W', body: '' },
  startedAt: '2026-11-01T00:00:00Z',
  maxConfirmationsPerDay: 90,
  providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '1', testTagId: '2' } },
};

function fakeProvider(id: 'resend' | 'kit', changes: ProviderEvent[] = []) {
  const log: { method: string; args: unknown[] }[] = [];
  const provider: EmailProvider = {
    id,
    capabilities: {
      mode: 'broadcast',
      confirmations: 'shell',
      transactional: true,
      contactLimit: 1000,
    },
    upsertContact: (c) => {
      log.push({ method: 'upsertContact', args: [c] });
      if (c.email.startsWith('fail')) return Promise.reject(new Error('boom'));
      const ref = `${id}-${c.email}`;
      // An address that already left at the provider (CP-0013).
      return Promise.resolve(
        c.email.startsWith('quit') ? { ref, ended: 'unsubscribed' as const } : { ref },
      );
    },
    removeContact: (...args) => {
      log.push({ method: 'removeContact', args });
      return Promise.resolve();
    },
    listChanges: () => Promise.resolve({ events: changes }),
  };
  return { provider, log };
}

function setup(
  options: { logins?: string; github?: string | null; provider?: 'resend' | 'kit' } = {},
) {
  const db = sqliteD1();
  const env = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    ADMIN_LOGINS: options.logins ?? ' Ana-Writer , bo ',
    RESEND_API_KEY: 're_x',
    KIT_API_KEY: 'kit_x',
  } as unknown as Env;
  let githubCalls = 0;
  const changes: ProviderEvent[] = [
    { id: 'r1', type: 'unsubscribed', email: 'left@example.com', at: '' },
  ];
  const fake = fakeProvider(options.provider ?? 'resend', changes);
  const other = fakeProvider(options.provider === 'kit' ? 'resend' : 'kit', changes);
  const worker = createWorker(
    {},
    {
      bundle: {
        nextScheduledAt: '2026-11-20T03:30:00Z',
        repo: 'owner/site',
        settings: {
          site: SITE,
          newsletter: { ...NEWSLETTER, provider: options.provider ?? 'resend' },
          consentNoticeVersion: 'abcd1234',
          modules: [],
        },
      },
      now: () => new Date('2026-11-13T10:00:00Z'),
      provider: () => fake.provider,
      adapter: (_env, id) => (id === fake.provider.id ? fake.provider : other.provider),
      fetch: ((url: string) => {
        githubCalls += 1;
        expect(url).toBe('https://api.github.com/user');
        const login = options.github === undefined ? 'ana-writer' : options.github;
        return Promise.resolve(
          login === null ? new Response('', { status: 401 }) : Response.json({ login }),
        );
      }) as typeof fetch,
    },
  );
  const call = async (
    path: string,
    init: RequestInit & { cookie?: string; bearer?: boolean } = {},
  ) => {
    const headers = new Headers(init.headers);
    if (init.bearer !== false) headers.set('Authorization', 'Bearer ghu_token');
    if (init.cookie !== undefined) headers.set('Cookie', init.cookie);
    return (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, { ...init, headers }) as never,
      env,
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )) as Response;
  };
  const post = (path: string, body: unknown, extra: RequestInit & { cookie?: string } = {}) =>
    call(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shell-Admin': '1' },
      body: JSON.stringify(body),
      ...extra,
    });
  return { db, call, post, log: fake.log, old: other.provider, githubCalls: () => githubCalls };
}

function seed(
  db: TestD1,
  id: string,
  email: string,
  status: string,
  provider: string | null = null,
  ref: string | null = null,
) {
  db.query(
    "INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, updated_at) VALUES (?, ?, ?, 'form:/', ?, ?, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
    id,
    email,
    status,
    provider,
    ref,
  );
  db.query('UPDATE counters SET value = value + 1 WHERE name = ?', `status:${status}`);
  if (status === 'active' && provider !== null)
    db.query(
      'INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1',
      `active_provider:${provider}`,
    );
}

const counter = (db: TestD1, name: string) =>
  (db.query('SELECT value FROM counters WHERE name = ?', name)[0]?.value as number | undefined) ??
  0;

describe('admin access', () => {
  it('refuses everyone while ADMIN_LOGINS is empty', async () => {
    const t = setup({ logins: '' });
    const response = await t.call('/api/admin/stats');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: {
        code: 'not_allowed',
        message:
          'No one can manage subscribers yet. Add your GitHub login as the ADMIN_LOGINS secret.',
      },
    });
  });

  it('admits a listed GitHub login, case-insensitively, and sets a 12-hour cookie that skips the check', async () => {
    const t = setup();
    const first = await t.call('/api/admin/stats');
    expect(first.status).toBe(200);
    const setCookie = first.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toMatch(
      /^shell_admin=ana-writer\.\d+\.[\w-]{43}; HttpOnly; Secure; SameSite=Strict; Path=\/api\/admin; Max-Age=43200$/,
    );
    const value = setCookie.split(';')[0] ?? '';
    expect((await t.call('/api/admin/stats', { cookie: value, bearer: false })).status).toBe(200);
    expect(t.githubCalls()).toBe(1);
  });

  it('refuses a login not on the list, a bad token, and a POST without X-Shell-Admin', async () => {
    const other = setup({ github: 'mallory' });
    const response = await other.call('/api/admin/stats');
    expect(response.status).toBe(403);
    expect((await response.json<{ error: { message: string } }>()).error.message).toBe(
      "Your GitHub account (@mallory) isn't allowed to manage subscribers. Ask the site owner to add it to ADMIN_LOGINS.",
    );
    expect((await setup({ github: null }).call('/api/admin/stats')).status).toBe(403);
    const t = setup();
    const noHeader = await t.call('/api/admin/erase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com' }),
    });
    expect(noHeader.status).toBe(403);
  });

  it('drops a cookie whose login was removed from ADMIN_LOGINS', async () => {
    const t = setup();
    const value =
      ((await t.call('/api/admin/stats')).headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    const removed = setup({ logins: 'bo' });
    expect((await removed.call('/api/admin/stats', { cookie: value, bearer: false })).status).toBe(
      403,
    );
  });
});

describe('GET /api/admin/stats', () => {
  it('answers in the Interfaces shape', async () => {
    const t = setup();
    seed(t.db, 'A1', 'a@example.com', 'active', 'resend', 'r1');
    seed(t.db, 'P1', 'p@example.com', 'pending');
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('dispatch.last', '2026-11-13T09:45:00.000Z', 'x')",
    );
    expect(await (await t.call('/api/admin/stats')).json()).toEqual({
      counts: { pending: 1, active: 1, unsubscribed: 0, bounced: 0, complained: 0, erased: 0 },
      provider: 'resend',
      contactLimit: 1000,
      activeByProvider: { resend: 1 },
      nextScheduledAt: '2026-11-20T03:30:00Z',
      lastDispatchAt: '2026-11-13T09:45:00.000Z',
      alerts: [],
    });
  });

  it('counts subscribers waiting to reach the provider only when asked (CP-0018 A6)', async () => {
    const t = setup();
    seed(t.db, 'A1', 'a@example.com', 'active', 'resend', 'r1');
    seed(t.db, 'A2', 'b@example.com', 'active', 'resend');
    seed(t.db, 'A3', 'c@example.com', 'active', 'resend');
    seed(t.db, 'P1', 'p@example.com', 'pending');
    expect(await (await t.call('/api/admin/stats')).json()).not.toHaveProperty('waiting');
    expect(
      (await (await t.call('/api/admin/stats?waiting=1')).json<{ waiting: number }>()).waiting,
    ).toBe(2);
  });
});

describe('POST /api/admin/alerts/dismiss (CP-0018 A9)', () => {
  const notice = (kind: string, key: string) => ({
    kind,
    key,
    at: '2026-11-13T09:00:00Z',
    message: `${kind} happened.`,
  });

  it('hides one notice, or all, and keeps them so the same cause waits a day', async () => {
    const t = setup();
    for (const a of [notice('send_failed', 'issue:a'), notice('held_no_address', 'site')])
      await raiseAlert(t.db, a);
    const one = await t.post('/api/admin/alerts/dismiss', { kind: 'send_failed', key: 'issue:a' });
    expect((await one.json<{ alerts: { kind: string }[] }>()).alerts.map((a) => a.kind)).toEqual([
      'held_no_address',
    ]);
    const stats = await (await t.call('/api/admin/stats')).json<{ alerts: unknown[] }>();
    expect(stats.alerts).toHaveLength(1);
    // Raised again the same day, a dismissed notice stays dismissed.
    expect(await raiseAlert(t.db, notice('send_failed', 'issue:a'))).toBe(false);
    const all = await t.post('/api/admin/alerts/dismiss', { all: true });
    expect(await all.json()).toEqual({ alerts: [] });
    expect(await readAlerts(t.db)).toHaveLength(2);
    expect((await t.post('/api/admin/alerts/dismiss', { kind: 1 })).status).toBe(400);
  });
});

describe('GET /api/admin/subscribers', () => {
  it('writes RFC 4180 CSV with consent events, making formula starters text', async () => {
    const t = setup();
    seed(t.db, 'A1', '=cmd@example.com', 'active');
    t.db.query("UPDATE subscribers SET source = 'form:/a,b/' WHERE id = 'A1'");
    t.db.query(
      "INSERT INTO consent_events (subscriber_id, type, notice_version, at) VALUES ('A1', 'requested', 'v1', '2026-11-01T00:00:00Z')",
    );
    const response = await t.call('/api/admin/subscribers');
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="subscribers.csv"',
    );
    expect(response.headers.get('Link')).toBeNull();
    expect(await response.text()).toBe(
      'id,email,status,source,created_at,confirmed_at,ended_at,consent_events\r\n' +
        'A1,\'=cmd@example.com,active,"form:/a,b/",2026-11-01T00:00:00Z,,,"[{""type"":""requested"",""at"":""2026-11-01T00:00:00Z"",""notice_version"":""v1""}]"\r\n',
    );
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('a"b')).toBe('"a""b"');
    // OWASP's CSV injection list also has tab, CR, LF and the full-width ＝ ＋ － ＠
    // (community.owasp.org/attacks/CSV_Injection).
    expect(csvCell('\t=1')).toBe("'\t=1");
    expect(csvCell('\r=1')).toBe('"\'\r=1"');
    expect(csvCell('\n=1')).toBe('"\'\n=1"');
    expect(csvCell('＝1')).toBe("'＝1");
  });

  it('pages 1,000 rows at a time with a Link to the next page', async () => {
    const t = setup();
    for (let i = 0; i < 1001; i++)
      seed(t.db, `S${String(i).padStart(5, '0')}`, `u${String(i)}@example.com`, 'active');
    const first = await t.call('/api/admin/subscribers');
    expect(first.headers.get('Link')).toBe('</api/admin/subscribers?cursor=S00999>; rel="next"');
    expect((await first.text()).split('\r\n')).toHaveLength(1002);
    const second = await t.call('/api/admin/subscribers?cursor=S00999');
    expect(second.headers.get('Link')).toBeNull();
    expect((await second.text()).trim().split('\r\n')).toHaveLength(2);
  });
});

/**
 * The real Resend adapter behind a fake API where every contact already exists, so each costs three
 * calls; counts the calls that reach Resend.
 */
function existingContacts() {
  const db = sqliteD1();
  const env = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    ADMIN_LOGINS: 'ana-writer',
    RESEND_API_KEY: 're_x',
  } as unknown as Env;
  let resendCalls = 0;
  const worker = createWorker(
    {},
    {
      bundle: {
        nextScheduledAt: null,
        repo: 'owner/site',
        settings: { site: SITE, newsletter: NEWSLETTER, consentNoticeVersion: 'v', modules: [] },
      },
      now: () => new Date('2026-11-13T10:00:00Z'),
      sleep: () => Promise.resolve(),
      fetch: ((input: string, init?: RequestInit) => {
        if (input === 'https://api.github.com/user')
          return Promise.resolve(Response.json({ login: 'ana-writer' }));
        resendCalls += 1;
        if (init?.method === 'POST' && input === 'https://api.resend.com/contacts')
          return Promise.resolve(
            Response.json({ message: 'Contact already exists' }, { status: 409 }),
          );
        return Promise.resolve(Response.json({ id: 'c_1' }));
      }) as typeof fetch,
    },
  );
  const post = async (path: string, body: unknown) =>
    (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ghu_token',
          'Content-Type': 'application/json',
          'X-Shell-Admin': '1',
        },
        body: JSON.stringify(body),
      }) as never,
      env,
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )) as Response;
  return { db, post, resendCalls: () => resendCalls };
}

describe('the admin batch budget (D27)', () => {
  it('stops syncing an import before the provider calls pass the budget, leaving the rest unsynced', async () => {
    const t = existingContacts();
    const rows = Array.from({ length: 40 }, (_, i) => ({ email: `p${String(i)}@example.com` }));
    const response = await t.post('/api/admin/import', { file: 'list.csv', rows });
    expect(response.status).toBe(200);
    expect(t.resendCalls()).toBeLessThanOrEqual(42);
    const { results } = await response.json<{ results: { result: string }[] }>();
    expect(results.every((r) => r.result === 'added')).toBe(true);
    const unsynced = t.db.query(
      "SELECT COUNT(*) AS n FROM subscribers WHERE status = 'active' AND provider_ref IS NULL",
    )[0]?.n;
    expect(unsynced).toBe(26);
  });
});

describe('POST /api/admin/import', () => {
  it('counts only the rows it changed when a confirm or a sign-up lands mid-import', async () => {
    const t = setup();
    seed(t.db, 'P1', 'pend@example.com', 'pending');
    // Between the import's lookup and its batch: the reader confirms, and a sign-up of new@ arrives.
    const batch = t.db.batch.bind(t.db);
    let first = true;
    t.db.batch = (statements) => {
      if (first) {
        first = false;
        t.db.query("UPDATE subscribers SET status = 'active', provider = 'resend' WHERE id = 'P1'");
        t.db.query("UPDATE counters SET value = value - 1 WHERE name = 'status:pending'");
        t.db.query("UPDATE counters SET value = value + 1 WHERE name = 'status:active'");
        t.db.query(
          "INSERT INTO counters (name, value) VALUES ('active_provider:resend', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1",
        );
        seed(t.db, 'N1', 'new@example.com', 'pending');
      }
      return batch(statements);
    };
    const request = {
      file: 'list.csv',
      rows: [{ email: 'pend@example.com' }, { email: 'new@example.com' }],
    };
    const response = await t.post('/api/admin/import', request);
    expect(response.status).toBe(503);
    expect([
      counter(t.db, 'status:pending'),
      counter(t.db, 'status:active'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([1, 1, 1]);
    expect(t.db.query("SELECT id FROM consent_events WHERE type = 'imported'")).toEqual([]);
    expect(t.log).toEqual([]);
    expect(await response.json()).toMatchObject({ error: { code: 'unavailable' } });

    const retry = await t.post('/api/admin/import', request);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({
      results: [
        { email: 'pend@example.com', result: 'skipped', reason: 'active' },
        { email: 'new@example.com', result: 'activated' },
      ],
    });
    expect(t.log).toEqual([
      { method: 'upsertContact', args: [{ email: 'new@example.com', subscriberId: 'N1' }] },
    ]);
  });

  it('credits one activation once when two copies of a page land in the same millisecond', async () => {
    const t = setup();
    seed(t.db, 'P1', 'pend@example.com', 'pending');
    const request = { file: 'list.csv', rows: [{ email: 'pend@example.com' }] };
    // Both copies read P1 as pending; the second runs whole before the first one's batch.
    const batch = t.db.batch.bind(t.db);
    let second: Promise<Response> | null = null;
    t.db.batch = async (statements) => {
      if (second === null) {
        second = t.post('/api/admin/import', request);
        await second;
      }
      return batch(statements);
    };
    const first = await t.post('/api/admin/import', request);
    const outcomes = await Promise.all(
      [first, await (second as unknown as Promise<Response>)].map((r) => r.json()),
    );
    expect(outcomes).toEqual([
      { results: [{ email: 'pend@example.com', result: 'skipped', reason: 'active' }] },
      { results: [{ email: 'pend@example.com', result: 'activated' }] },
    ]);
    expect([
      counter(t.db, 'status:pending'),
      counter(t.db, 'status:active'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([0, 1, 1]);
    expect(t.db.query("SELECT subscriber_id FROM consent_events WHERE type = 'imported'")).toEqual([
      { subscriber_id: 'P1' },
    ]);
    expect(t.log).toEqual([
      { method: 'upsertContact', args: [{ email: 'pend@example.com', subscriberId: 'P1' }] },
    ]);
  });

  it('gives a repeated address the same outcome as its first copy', async () => {
    const t = setup();
    seed(t.db, 'U1', 'left@example.com', 'unsubscribed');
    const response = await t.post('/api/admin/import', {
      file: 'list.csv',
      rows: [
        { email: 'left@example.com' },
        { email: 'Left@Example.com' },
        { email: 'new@example.com' },
        { email: 'new@example.com' },
      ],
    });
    expect((await response.json<{ results: unknown[] }>()).results).toEqual([
      { email: 'left@example.com', result: 'skipped', reason: 'unsubscribed' },
      { email: 'left@example.com', result: 'skipped', reason: 'unsubscribed' },
      { email: 'new@example.com', result: 'added' },
      { email: 'new@example.com', result: 'skipped', reason: 'active' },
    ]);
  });

  it('adds new addresses, activates pending ones and never brings back anyone who left', async () => {
    const t = setup();
    seed(t.db, 'P1', 'pending@example.com', 'pending');
    seed(t.db, 'U1', 'left@example.com', 'unsubscribed');
    seed(t.db, 'E1', `erased:${await sha256Hex('gone@example.com')}`, 'erased');
    const response = await t.post('/api/admin/import', {
      file: 'substack.csv',
      rows: [
        { email: 'New@Example.com' },
        { email: 'pending@example.com' },
        { email: 'left@example.com' },
        { email: 'gone@example.com' },
        { email: 'not an address' },
        { email: 'new@example.com' },
        { email: "'fail@example.com" },
      ],
    });
    expect(await response.json()).toEqual({
      results: [
        { email: 'new@example.com', result: 'added' },
        { email: 'pending@example.com', result: 'activated' },
        { email: 'left@example.com', result: 'skipped', reason: 'unsubscribed' },
        { email: 'gone@example.com', result: 'skipped', reason: 'erased' },
        { email: 'not an address', result: 'invalid' },
        { email: 'new@example.com', result: 'skipped', reason: 'active' },
        { email: 'fail@example.com', result: 'provider_error' },
      ],
    });
    expect(
      t.db.query(
        "SELECT email, status, source, provider, provider_ref FROM subscribers WHERE status = 'active' ORDER BY email",
      ),
    ).toEqual([
      {
        email: 'fail@example.com',
        status: 'active',
        source: 'import:substack.csv',
        provider: 'resend',
        provider_ref: null,
      },
      {
        email: 'new@example.com',
        status: 'active',
        source: 'import:substack.csv',
        provider: 'resend',
        provider_ref: 'resend-new@example.com',
      },
      {
        email: 'pending@example.com',
        status: 'active',
        source: 'import:substack.csv',
        provider: 'resend',
        provider_ref: 'resend-pending@example.com',
      },
    ]);
    expect(
      t.db
        .query("SELECT evidence FROM consent_events WHERE type = 'imported'")
        .map((r) => r.evidence),
    ).toEqual(['{"file":"substack.csv"}', '{"file":"substack.csv"}', '{"file":"substack.csv"}']);
    expect([
      counter(t.db, 'status:active'),
      counter(t.db, 'status:pending'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([3, 0, 3]);
  });

  it('doesn’t activate someone who left and has since asked again without confirming (§12.6)', async () => {
    const t = setup();
    seed(t.db, 'B1', 'back@example.com', 'pending');
    t.db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES ('B1', 'requested', 'x'), ('B1', 'confirmed', 'x'), ('B1', 'complained', 'x'), ('B1', 'requested', 'x')",
    );
    const response = await t.post('/api/admin/import', {
      file: 'old.csv',
      rows: [{ email: 'back@example.com' }],
    });
    expect(await response.json()).toEqual({
      results: [{ email: 'back@example.com', result: 'skipped', reason: 'complained' }],
    });
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'pending' }]);
    expect(t.log).toEqual([]);
  });

  it('records an imported address the provider holds as having left as skipped and left (CP-0013)', async () => {
    const t = setup();
    const response = await t.post('/api/admin/import', {
      file: 'substack.csv',
      rows: [{ email: 'quit@example.com' }],
    });
    expect(await response.json()).toEqual({
      results: [{ email: 'quit@example.com', result: 'skipped', reason: 'unsubscribed' }],
    });
    expect(t.db.query('SELECT status, provider_ref FROM subscribers')).toEqual([
      { status: 'unsubscribed', provider_ref: 'resend-quit@example.com' },
    ]);
    expect(
      t.db.query('SELECT type, evidence FROM consent_events ORDER BY id').map((r) => r.type),
    ).toEqual(['imported', 'withdrawn']);
    expect([
      counter(t.db, 'status:active'),
      counter(t.db, 'status:unsubscribed'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([0, 1, 0]);
  });

  it('refuses a request without a file name or with more than 40 rows', async () => {
    const t = setup();
    expect(
      (await t.post('/api/admin/import', { file: '', rows: [{ email: 'a@example.com' }] })).status,
    ).toBe(400);
    expect(
      (
        await t.post('/api/admin/import', {
          file: 'f',
          rows: Array.from({ length: 41 }, () => ({ email: 'a@example.com' })),
        })
      ).status,
    ).toBe(400);
  });
});

describe('POST /api/admin/erase', () => {
  it('replaces the address with its hash, keeps the consent record and removes the contact', async () => {
    const t = setup();
    seed(t.db, 'A1', 'ana@example.com', 'active', 'resend', 'c1');
    expect(await (await t.post('/api/admin/erase', { email: 'Ana@Example.com' })).json()).toEqual({
      ok: true,
      id: 'A1',
      provider: 'deleted',
    });
    expect(t.db.query("SELECT email, status FROM subscribers WHERE id = 'A1'")[0]).toEqual({
      email: `erased:${await sha256Hex('ana@example.com')}`,
      status: 'erased',
    });
    expect(
      t.db.query("SELECT evidence FROM consent_events WHERE type = 'erased'")[0]?.evidence,
    ).toBe('{"by":"admin"}');
    expect(t.log.filter((c) => c.method === 'removeContact').map((c) => c.args)).toEqual([
      ['c1', 'erased'],
    ]);
    expect([
      counter(t.db, 'status:active'),
      counter(t.db, 'status:erased'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([0, 1, 0]);
    // A second erase finds the erased form and changes nothing.
    expect(await (await t.post('/api/admin/erase', { email: 'ana@example.com' })).json()).toEqual({
      ok: true,
      id: 'A1',
      provider: 'none',
    });
    expect(
      await (await t.post('/api/admin/erase', { email: 'nobody@example.com' })).json(),
    ).toEqual({ ok: true, id: null, provider: 'none' });
  });

  it('reads the row again when a confirm lands between its read and its batch', async () => {
    const t = setup();
    seed(t.db, 'P1', 'ana@example.com', 'pending');
    const batch = t.db.batch.bind(t.db);
    let first = true;
    t.db.batch = (statements) => {
      if (first) {
        first = false;
        t.db.query("UPDATE subscribers SET status = 'active', provider = 'resend' WHERE id = 'P1'");
        t.db.query("UPDATE counters SET value = value - 1 WHERE name = 'status:pending'");
        t.db.query("UPDATE counters SET value = value + 1 WHERE name = 'status:active'");
        t.db.query(
          "INSERT INTO counters (name, value) VALUES ('active_provider:resend', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1",
        );
      }
      return batch(statements);
    };
    expect((await t.post('/api/admin/erase', { email: 'ana@example.com' })).status).toBe(200);
    expect(t.db.query("SELECT status FROM subscribers WHERE id = 'P1'")[0]?.status).toBe('erased');
    expect([
      counter(t.db, 'status:pending'),
      counter(t.db, 'status:active'),
      counter(t.db, 'status:erased'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([0, 0, 1, 0]);
  });

  it('erases someone who subscribed again after an earlier erasure, keeping one erased record', async () => {
    const t = setup();
    const erased = `erased:${await sha256Hex('ana@example.com')}`;
    seed(t.db, 'E1', erased, 'erased');
    t.db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES ('E1', 'erased', '2026-11-02T00:00:00Z')",
    );
    seed(t.db, 'A2', 'ana@example.com', 'active', 'resend', 'c2');
    t.db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES ('A2', 'confirmed', '2026-11-03T00:00:00Z')",
    );
    const response = await t.post('/api/admin/erase', { email: 'ana@example.com' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, id: 'E1', provider: 'deleted' });
    expect(t.db.query('SELECT id, email, status FROM subscribers')).toEqual([
      { id: 'E1', email: erased, status: 'erased' },
    ]);
    expect(
      t.db
        .query('SELECT subscriber_id, type FROM consent_events ORDER BY id')
        .map((r) => [r.subscriber_id, r.type]),
    ).toEqual([
      ['E1', 'erased'],
      ['E1', 'confirmed'],
      ['E1', 'erased'],
    ]);
    expect(t.log.filter((c) => c.method === 'removeContact').map((c) => c.args)).toEqual([
      ['c2', 'erased'],
    ]);
    expect([
      counter(t.db, 'status:active'),
      counter(t.db, 'status:erased'),
      counter(t.db, 'active_provider:resend'),
    ]).toEqual([0, 1, 0]);
  });
});

describe('POST /api/admin/sync', () => {
  it('pulls the old provider’s changes first, then moves every active subscriber in pages of 40', async () => {
    const t = setup({ provider: 'kit' });
    seed(t.db, 'L1', 'left@example.com', 'active', 'resend', 'r-left');
    for (let i = 0; i < 41; i++)
      seed(
        t.db,
        `S${String(i).padStart(3, '0')}`,
        `u${String(i)}@example.com`,
        'active',
        'resend',
        `r${String(i)}`,
      );
    const first = await (await t.post('/api/admin/sync', { from: 'resend' })).json();
    expect(first).toEqual({ pulled: 1, pushed: 0, next: '0' });
    expect(t.db.query("SELECT status FROM subscribers WHERE id = 'L1'")[0]?.status).toBe(
      'unsubscribed',
    );
    const second = await (
      await t.post('/api/admin/sync?cursor=0', { from: 'resend' })
    ).json<{ next: string }>();
    expect(second).toEqual({ pulled: 0, pushed: 40, next: 'S039' });
    const third = await (
      await t.post(`/api/admin/sync?cursor=${second.next}`, { from: 'resend' })
    ).json();
    expect(third).toEqual({ pulled: 0, pushed: 1, next: null });
    expect(
      t.db.query(
        "SELECT COUNT(*) AS n FROM subscribers WHERE status = 'active' AND provider = 'kit' AND provider_ref LIKE 'kit-%'",
      )[0]?.n,
    ).toBe(41);
    expect([counter(t.db, 'active_provider:resend'), counter(t.db, 'active_provider:kit')]).toEqual(
      [0, 41],
    );
  });

  it('reads every page of the old provider’s changes before it pushes anyone', async () => {
    const t = setup({ provider: 'kit' });
    seed(t.db, 'S1', 'left@example.com', 'active', 'resend', 'r1');
    const asked: [string, string | undefined][] = [];
    t.old.listChanges = (since, cursor) => {
      asked.push([since, cursor]);
      const n = Number(cursor ?? 0);
      const page = Array.from({ length: 100 }, (_, i) => ({
        id: `${String(n)}-${String(i)}`,
        type: 'unsubscribed' as const,
        email: `p${String(n)}-${String(i)}@example.com`,
        at: '',
      }));
      return Promise.resolve(
        n < 25
          ? { events: page, next: String(n + 1) }
          : { events: [{ id: 'last', type: 'unsubscribed', email: 'left@example.com', at: '' }] },
      );
    };
    let cursor: string | null = null;
    let requests = 0;
    do {
      const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      const before = t.db.calls;
      const reply: { next: string | null } = await (
        await t.post(`/api/admin/sync${query}`, { from: 'resend' })
      ).json();
      // D1 allows 50 queries an invocation on the Free plan.
      expect(t.db.calls - before).toBeLessThanOrEqual(45);
      cursor = reply.next;
      requests += 1;
    } while (cursor !== null && requests < 40);
    expect(requests).toBeGreaterThan(2);
    expect(asked.map(([, c]) => c)).toEqual([
      undefined,
      ...Array.from({ length: 25 }, (_, i) => String(i + 1)),
    ]);
    expect(new Set(asked.map(([since]) => since))).toEqual(new Set(['2026-11-01T00:00:00Z']));
    expect(t.log.filter((c) => c.method === 'upsertContact')).toHaveLength(0);
  });

  it('starts the pull again for a cursor that belongs to another switch', async () => {
    const t = setup({ provider: 'kit' });
    seed(t.db, 'S1', 'stay@example.com', 'active', 'resend', 'r1');
    const cursor = `pull.${btoa(JSON.stringify({ from: 'kit', to: 'resend', since: 'x', next: '9' }))}`;
    const reply = await (
      await t.post(`/api/admin/sync?cursor=${encodeURIComponent(cursor)}`, { from: 'resend' })
    ).json();
    expect(reply).toEqual({ pulled: 0, pushed: 0, next: '0' });
  });

  it('ends a moved subscriber the new provider holds as having left (CP-0013)', async () => {
    const t = setup({ provider: 'kit' });
    seed(t.db, 'Q1', 'quit@example.com', 'active', 'resend', 'r-quit');
    seed(t.db, 'S1', 'stay@example.com', 'active', 'resend', 'r-stay');
    expect(await (await t.post('/api/admin/sync?cursor=0', { from: 'resend' })).json()).toEqual({
      pulled: 0,
      pushed: 2,
      next: null,
    });
    expect(
      t.db.query('SELECT id, status, provider, provider_ref FROM subscribers ORDER BY id'),
    ).toEqual([
      { id: 'Q1', status: 'unsubscribed', provider: 'kit', provider_ref: 'kit-quit@example.com' },
      { id: 'S1', status: 'active', provider: 'kit', provider_ref: 'kit-stay@example.com' },
    ]);
    expect([
      counter(t.db, 'active_provider:resend'),
      counter(t.db, 'active_provider:kit'),
      counter(t.db, 'status:active'),
      counter(t.db, 'status:unsubscribed'),
    ]).toEqual([0, 1, 1, 1]);
  });

  it('refuses "from" naming the current provider', async () => {
    const t = setup();
    expect((await t.post('/api/admin/sync', { from: 'resend' })).status).toBe(400);
  });
});
