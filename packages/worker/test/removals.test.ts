// A contact leaves the provider even when the first removal fails (§12.6, §12.7; Worker and
// newsletter tab, Removing contacts): the removal is queued in the same batch as the row's change,
// and the dispatcher retries it until the provider takes it.
import { ProviderError, type EmailProvider } from '@shinuchi/providers';
import { describe, expect, it } from 'vitest';
import { readAlerts } from '../src/alerts.js';
import { sha256Hex } from '../src/crypto.js';
import { applyEvents, upserted } from '../src/events.js';
import { createWorker, type Env } from '../src/index.js';
import { hmacKey, signToken } from '../src/tokens.js';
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
const ID = '01JBX8Q4M2C7RV5T9K3N6W0YZA';
const ID2 = '01JBX8Q4M2C7RV5T9K3N6W0YZB';

function fakeProvider(id: 'resend' | 'kit') {
  const removed: string[] = [];
  /** The error removals fail with, or null while they work. */
  const control: { error: Error | null } = { error: null };
  const provider: EmailProvider = {
    id,
    capabilities: { mode: 'broadcast', confirmations: 'shell', transactional: true },
    upsertContact: (c) => Promise.resolve({ ref: `${id}-${c.subscriberId}` }),
    removeContact: (ref) => {
      if (control.error !== null) return Promise.reject(control.error);
      removed.push(ref);
      return Promise.resolve();
    },
  };
  return { provider, removed, control };
}

function setup(configured: 'resend' | 'kit' = 'resend', db: TestD1 = sqliteD1()) {
  const env = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    ADMIN_LOGINS: 'ana',
    RESEND_API_KEY: 're_x',
    KIT_API_KEY: 'kit_x',
    ASSETS: { fetch: () => Promise.resolve(Response.json({ items: [] })) },
  } as unknown as Env;
  let clock = Date.parse('2026-11-13T01:00:00Z');
  const resend = fakeProvider('resend');
  const kit = fakeProvider('kit');
  const adapters = { resend, kit };
  const worker = createWorker(
    {},
    {
      bundle: {
        nextScheduledAt: null,
        repo: null,
        settings: {
          site: SITE,
          newsletter: { ...NEWSLETTER, provider: configured },
          consentNoticeVersion: 'v1',
          modules: [],
        },
      },
      now: () => new Date(clock),
      provider: () => adapters[configured].provider,
      adapter: (_env, id) => adapters[id].provider,
      fetch: () => Promise.resolve(Response.json({ login: 'ana' })),
    },
  );
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
  } as unknown as ExecutionContext;
  const call = async (path: string, init: RequestInit) => {
    const response = (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, init) as never,
      env,
      ctx,
    )) as Response;
    await Promise.all(pending.splice(0));
    return response;
  };
  const leave = async (id = ID) =>
    call(`/api/unsubscribe?t=${await signToken(await hmacKey(env), 'unsubscribe', id, 0)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
  const erase = (email: string) =>
    call('/api/admin/erase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shell-Admin': '1',
        Authorization: 'Bearer t',
      },
      body: JSON.stringify({ email }),
    });
  const post = (path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shell-Admin': '1',
        Authorization: 'Bearer t',
      },
      body: JSON.stringify(body),
    });
  const dispatch = async () => {
    clock += 15 * 60_000;
    await worker.scheduled?.({} as never, env, ctx);
    await Promise.all(pending.splice(0));
  };
  const jobs = () =>
    db.query("SELECT key, value FROM state WHERE key LIKE 'removal:%' ORDER BY key");
  return { db, env, leave, erase, post, dispatch, jobs, resend, kit };
}

function seed(
  db: TestD1,
  id: string,
  email: string,
  status: string,
  provider: string | null = 'resend',
  ref: string | null = 'c1',
) {
  db.query(
    "INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, updated_at) VALUES (?, ?, ?, 'form:/', ?, ?, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
    id,
    email,
    status,
    provider,
    ref,
  );
}

const outage = () => new ProviderError('temporary outage', false);

/** Puts one due issue in the build's outbox; returns what `provider` is then asked to do with it. */
function withIssue(t: ReturnType<typeof setup>, provider: EmailProvider = t.resend.provider) {
  const asked: { sent: string[]; looked: string[] } = { sent: [], looked: [] };
  provider.sendBroadcast = (issue) => {
    asked.sent.push(issue.key);
    return Promise.resolve({ ref: 'b' });
  };
  provider.getBroadcast = (ref) => {
    asked.looked.push(ref);
    return Promise.resolve({ state: 'sent' });
  };
  const item = {
    key: 'issue:p',
    kind: 'issue',
    postId: 'p',
    url: 'https://writer.example.com/p/',
    publishedAt: '2026-11-12T00:00:00Z',
    subject: 'P',
    preheader: 'P',
    html: '/p.html',
    text: '/p.txt',
    contentHash: 'a',
  };
  t.env.ASSETS.fetch = (input: RequestInfo | URL) =>
    Promise.resolve(
      new URL((input as Request).url).pathname === '/_shell/outbox.json'
        ? Response.json({ items: [item] })
        : new Response('body'),
    );
  return asked;
}

/** Queued removals of contacts c0, c1, …, as left by earlier failures. */
function queue(db: TestD1, count: number) {
  for (let n = 0; n < count; n++)
    db.query(
      "INSERT INTO state (key, value, updated_at) VALUES (?, ?, '2026-11-12T00:00:00.000Z')",
      `removal:resend:c${String(n)}`,
      JSON.stringify({ id: ID, provider: 'resend', ref: `c${String(n)}`, reason: 'unsubscribed' }),
    );
}

describe('removing a contact from the provider', () => {
  it('leaves nothing queued when the first removal works', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    await t.leave();
    expect(t.resend.removed).toEqual(['c1']);
    expect(t.jobs()).toEqual([]);
  });

  it('finishes an unsubscribe that failed at the provider on a later run', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = outage();
    expect((await t.leave()).status).toBe(200);
    await t.dispatch();
    expect(t.jobs()).toHaveLength(1);
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual(['c1']);
    expect(t.jobs()).toEqual([]);
  });

  it('finishes an erasure that failed at the provider, keeping no address', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = outage();
    expect(await (await t.erase('ana@example.com')).json()).toMatchObject({ provider: 'none' });
    expect(JSON.stringify(t.jobs())).not.toContain('example.com');
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual(['c1']);
    expect(t.jobs()).toEqual([]);
  });

  it('keeps the removal when an erasure merges the row into an earlier erased one', async () => {
    const t = setup();
    seed(t.db, ID2, `erased:${await sha256Hex('ana@example.com')}`, 'erased', null, null);
    seed(t.db, ID, 'ana@example.com', 'active', 'resend', 'c2');
    t.resend.control.error = outage();
    await t.erase('ana@example.com');
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual(['c2']);
  });

  it('drops the removal, without a call, once the reader is subscribed there again', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = outage();
    await t.leave();
    // Confirmed again, with the contact still to be synced.
    t.db.query("UPDATE subscribers SET status = 'active', provider_ref = NULL");
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual([]);
    expect(t.jobs()).toEqual([]);
  });

  it('drops the removal once the reader has subscribed again at the new provider', async () => {
    // Removing an old Resend contact now would send a contact.deleted webhook, ending the new consent.
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = outage();
    await t.leave();
    t.db.query("UPDATE subscribers SET status = 'active', provider = 'kit', provider_ref = 'k9'");
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual([]);
    expect(t.jobs()).toEqual([]);
  });

  it('goes to the provider that holds the contact after a switch', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = outage();
    await t.leave();
    t.resend.control.error = null;
    await t.dispatch();
    expect([t.resend.removed, t.kit.removed]).toEqual([['c1'], []]);
  });

  it('removes a contact whose sync finished after its row had left', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'unsubscribed', 'resend', null);
    await t.env.DB.batch(
      upserted(t.env.DB, { id: ID, provider: 'resend' }, { ref: 'late' }, '2026-11-13T00:00:00Z'),
    );
    await t.dispatch();
    expect(t.resend.removed).toEqual(['late']);
  });

  it('cancels a queued removal when the same contact is synced for a new consent', async () => {
    const t = setup();
    seed(t.db, ID2, 'old@example.com', 'unsubscribed');
    t.resend.control.error = outage();
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('removal:resend:c1', ?, 'x')",
      JSON.stringify({ id: ID2, provider: 'resend', ref: 'c1', reason: 'unsubscribed' }),
    );
    seed(t.db, ID, 'ana@example.com', 'active', 'resend', null);
    await t.env.DB.batch(
      upserted(t.env.DB, { id: ID, provider: 'resend' }, { ref: 'c1' }, '2026-11-13T00:00:00Z'),
    );
    expect(t.jobs()).toEqual([]);
  });

  it('removes the contact when another provider reports that the reader left', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active', 'kit', 'k1');
    await applyEvents(
      t.env.DB,
      [{ id: 'e1', type: 'unsubscribed', email: 'ana@example.com', at: '' }],
      { provider: 'resend', noticeVersion: null, now: new Date('2026-11-13T00:00:00Z') },
    );
    await t.dispatch();
    expect(t.kit.removed).toEqual(['k1']);
  });

  it('queues nothing when Kit, holding the contact, reports it', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active', 'kit', 'k1');
    await applyEvents(
      t.env.DB,
      [{ id: 'e1', type: 'unsubscribed', email: 'ana@example.com', at: '' }],
      { provider: 'kit', noticeVersion: null, now: new Date('2026-11-13T00:00:00Z') },
    );
    expect(t.jobs()).toEqual([]);
  });

  it('deletes the contact at Resend even when Resend reports it, since it counts toward the limit (CP-0018 A7)', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    await applyEvents(
      t.env.DB,
      [{ id: 'e1', type: 'unsubscribed', email: 'ana@example.com', at: '' }],
      { provider: 'resend', noticeVersion: null, now: new Date('2026-11-13T00:00:00Z') },
    );
    expect(keys(t.jobs())).toEqual(['removal:resend:c1']);
  });

  it('doesn’t take a provider’s active state as a new confirmation while a removal waits', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'pending', 'kit', 'k1');
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('removal:kit:k1', ?, 'x')",
      JSON.stringify({ id: ID, provider: 'kit', ref: 'k1', reason: 'unsubscribed' }),
    );
    await applyEvents(
      t.env.DB,
      [{ id: 'r', type: 'confirmed', email: 'ana@example.com', at: '2026-11-13T00:00:00Z' }],
      { provider: 'kit', noticeVersion: null, now: new Date('2026-11-13T00:00:00Z') },
    );
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'pending' }]);
  });

  it('tells the writer when the provider refuses, and keeps trying', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    t.resend.control.error = new ProviderError('not allowed', true, 422);
    await t.leave();
    await t.dispatch();
    expect(t.jobs()).toHaveLength(1);
    expect((await readAlerts(t.env.DB)).map((a) => [a.kind, a.message])).toEqual([
      [
        'removal_refused',
        "Resend refused to remove someone who left your list. Delete contact c1 in Resend's dashboard.",
      ],
    ]);
  });

  it('asks a provider that timed out only once a run', async () => {
    const t = setup();
    queue(t.db, 3);
    let calls = 0;
    t.resend.provider.removeContact = () => {
      calls += 1;
      return Promise.reject(outage());
    };
    await t.dispatch();
    expect(calls).toBe(1);
    expect(t.jobs()).toHaveLength(3);
  });

  it('gets to the others when one contact’s removal keeps timing out', async () => {
    const t = setup();
    queue(t.db, 3);
    const removed: string[] = [];
    t.resend.provider.removeContact = (ref) => {
      if (ref === 'c0') return Promise.reject(outage());
      removed.push(ref);
      return Promise.resolve();
    };
    await t.dispatch();
    await t.dispatch();
    expect(removed).toEqual(['c1', 'c2']);
  });

  it('leaves room to send when many removals are refused for good', async () => {
    const t = setup();
    queue(t.db, 12);
    t.resend.control.error = new ProviderError('no', true, 422);
    const asked = withIssue(t);
    // Ten are tried a run, so the other two hold the first run's issue.
    await t.dispatch();
    expect(asked.sent).toEqual([]);
    await t.dispatch();
    expect(asked.sent).toEqual(['issue:p']);
    // One notice a run.
    expect((await readAlerts(t.env.DB)).filter((a) => a.kind === 'removal_refused')).toHaveLength(
      2,
    );
  });
});

describe('holding issues while a removal waits (§12.5, CP-0016)', () => {
  it('holds them, with a notice, until the sending provider takes the removal', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    const asked = withIssue(t);
    t.resend.control.error = outage();
    await t.leave();
    await t.dispatch();
    expect(asked.sent).toEqual([]);
    expect(t.db.query('SELECT key FROM sends')).toEqual([]);
    expect((await readAlerts(t.env.DB)).map((a) => [a.kind, a.key, a.message])).toEqual([
      [
        'held_removals',
        'resend',
        'Newsletters are on hold until Resend removes everyone who left your list. The site tries again every 15 minutes.',
      ],
    ]);
    t.resend.control.error = null;
    await t.dispatch();
    expect([t.resend.removed, asked.sent]).toEqual([['c1'], ['issue:p']]);
  });

  it('holds them while the removal hasn’t been tried', async () => {
    const t = setup();
    queue(t.db, 11);
    const asked = withIssue(t);
    await t.dispatch();
    expect([t.resend.removed.length, asked.sent]).toEqual([10, []]);
    await t.dispatch();
    expect([t.resend.removed.length, asked.sent]).toEqual([11, ['issue:p']]);
  });

  it('holds them while the provider refuses the key', async () => {
    const t = setup();
    queue(t.db, 1);
    const asked = withIssue(t);
    t.resend.control.error = new ProviderError('bad key', true, 401);
    await t.dispatch();
    expect(asked.sent).toEqual([]);
  });

  it('sends in the run where the provider refuses that contact for good', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'active');
    const asked = withIssue(t);
    t.resend.control.error = new ProviderError('not allowed', true, 422);
    await t.leave();
    await t.dispatch();
    expect(asked.sent).toEqual(['issue:p']);
    expect(t.jobs()).toHaveLength(1);
  });

  it('doesn’t hold for a contact once refused, tried this run or not, whatever fails next', async () => {
    const t = setup();
    queue(t.db, 11);
    t.db.query("UPDATE state SET value = json_set(value, '$.refused', 1)");
    const asked = withIssue(t);
    t.resend.control.error = outage();
    await t.dispatch();
    expect(asked.sent).toEqual(['issue:p']);
  });

  it('holds again when a refused contact is queued anew, until the provider answers', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'unsubscribed');
    queue(t.db, 2);
    t.db.query("UPDATE state SET value = json_set(value, '$.refused', 1)");
    const asked = withIssue(t);
    t.resend.control.error = outage();
    // Erasing queues the row's contact, c1, again.
    await t.erase('ana@example.com');
    await t.dispatch();
    expect(asked.sent).toEqual([]);
  });

  it('doesn’t hold for a removal that waits at another provider', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    const asked = withIssue(t, t.kit.provider);
    t.resend.control.error = outage();
    await t.leave();
    await t.dispatch();
    expect([asked.sent, t.jobs().length]).toEqual([['issue:p'], 1]);
  });

  it('leaves an unfinished issue alone, since asking Resend can send a draft', async () => {
    const t = setup();
    queue(t.db, 1);
    const asked = withIssue(t);
    t.db.query(
      "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES ('issue:p', 'issue', 'p', 'claimed', 1, 'resend', '2026-11-13T00:00:00.000Z')",
    );
    t.resend.control.error = outage();
    await t.dispatch();
    expect(asked.looked).toEqual([]);
    expect(t.db.query('SELECT status FROM sends')).toEqual([{ status: 'claimed' }]);
    expect((await readAlerts(t.env.DB)).map((a) => a.kind)).toEqual(['held_removals']);
    // The removal goes first in a run, so the same run can then ask.
    t.resend.control.error = null;
    await t.dispatch();
    expect(asked.looked).toEqual(['issue:p']);
    expect(t.db.query('SELECT status FROM sends')).toEqual([{ status: 'sent' }]);
  });
});

const kept = (db: TestD1) =>
  db.query("SELECT key, value FROM state WHERE key LIKE 'kept:%' ORDER BY key");
const keys = (rows: Record<string, unknown>[]) => rows.map((r) => String(r.key));
const move = (t: ReturnType<typeof setup>, from: 'resend' | 'kit') =>
  t.post('/api/admin/sync?cursor=0', { from });
const leaveEvent = (
  provider: 'resend' | 'kit',
  type: 'unsubscribed' | 'bounced' = 'unsubscribed',
) => [{ id: `e-${provider}`, type, email: 'ana@example.com', at: '' }] as const;
const apply = (
  t: ReturnType<typeof setup>,
  provider: 'resend' | 'kit',
  type: 'unsubscribed' | 'bounced' = 'unsubscribed',
) =>
  applyEvents(t.env.DB, leaveEvent(provider, type), {
    provider,
    noticeVersion: null,
    now: new Date('2026-11-13T00:00:00Z'),
  });

describe('notices about an earlier contact (§12.2, §12.6)', () => {
  const deleted = (ref: string) =>
    [{ id: `d-${ref}`, type: 'unsubscribed', email: 'ana@example.com', at: '', ref }] as const;
  const options = {
    provider: 'resend',
    noticeVersion: null,
    now: new Date('2026-11-13T00:00:00Z'),
  };

  it('ignores a late deletion of the contact a reader had before subscribing again', async () => {
    const t = setup();
    // Subscribed again and confirmed: the row now holds the new contact c2.
    seed(t.db, ID, 'ana@example.com', 'active', 'resend', 'c2');
    expect(await applyEvents(t.env.DB, deleted('c1'), options)).toBe(0);
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'active' }]);
    await t.dispatch();
    expect(t.resend.removed).toEqual([]);
  });

  it('still ends the subscription for a notice about the current contact, or one with no contact', async () => {
    for (const event of [deleted('c2'), leaveEvent('resend')]) {
      const t = setup();
      seed(t.db, ID, 'ana@example.com', 'active', 'resend', 'c2');
      expect(await applyEvents(t.env.DB, event, options)).toBe(1);
      expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'unsubscribed' }]);
    }
  });
});

describe('remembering the contact a switch leaves behind (§12.6, CP-0017)', () => {
  it('remembers the old contact, with no address, when a switch moves a reader', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    expect((await move(t, 'resend')).status).toBe(200);
    expect(kept(t.db)).toEqual([
      { key: `kept:${ID}:resend`, value: JSON.stringify({ provider: 'resend', ref: 'c1' }) },
    ]);
  });

  it('remembers nothing for a reader with no contact at the old provider', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active', 'resend', null);
    await move(t, 'resend');
    expect(kept(t.db)).toEqual([]);
  });

  it('forgets it when the reader is moved back, because the contact is theirs again', async () => {
    const t = setup('resend');
    seed(t.db, ID, 'ana@example.com', 'active', 'kit', 'k1');
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES (?, ?, 'x')",
      `kept:${ID}:resend`,
      JSON.stringify({ provider: 'resend', ref: 'c1' }),
    );
    await move(t, 'kit');
    expect(keys(kept(t.db))).toEqual([`kept:${ID}:kit`]);
  });

  it('removes the old contact when the reader unsubscribes, even while the provider is down', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    await move(t, 'resend');
    t.resend.control.error = outage();
    await t.leave();
    expect(kept(t.db)).toEqual([]);
    expect(keys(t.jobs())).toEqual(['removal:resend:c1']);
    expect(t.kit.removed).toEqual([`kit-${ID}`]);
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual(['c1']);
    expect(t.jobs()).toEqual([]);
  });

  it('removes the old contact when the reader is erased', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    await move(t, 'resend');
    await t.erase('ana@example.com');
    expect(JSON.stringify(t.jobs())).not.toContain('example.com');
    await t.dispatch();
    expect([t.resend.removed, t.kit.removed]).toEqual([['c1'], [`kit-${ID}`]]);
    expect([kept(t.db), t.jobs()]).toEqual([[], []]);
  });

  it('removes only the contact that still needs it when one provider reports the reader left', async () => {
    const old = setup('kit');
    seed(old.db, ID, 'ana@example.com', 'active');
    await move(old, 'resend');
    await apply(old, 'resend');
    // Resend keeps the contact it reported, so it is deleted there too (CP-0018 A7).
    expect(keys(old.jobs()).sort()).toEqual([`removal:kit:kit-${ID}`, 'removal:resend:c1']);
    expect(kept(old.db)).toEqual([]);

    const current = setup('kit');
    seed(current.db, ID, 'ana@example.com', 'active');
    await move(current, 'resend');
    await apply(current, 'kit');
    expect(keys(current.jobs())).toEqual(['removal:resend:c1']);
    expect(kept(current.db)).toEqual([]);
  });

  it('removes the old contact when the new provider already holds the reader as having left', async () => {
    const t = setup('kit');
    t.kit.provider.upsertContact = () => Promise.resolve({ ref: 'k9', ended: 'unsubscribed' });
    seed(t.db, ID, 'ana@example.com', 'active');
    await move(t, 'resend');
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'unsubscribed' }]);
    expect(keys(t.jobs())).toEqual(['removal:resend:c1']);
    expect(kept(t.db)).toEqual([]);
  });

  it('keeps the old contact, without a call, when the reader is subscribed again by the time it is due', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    await move(t, 'resend');
    t.resend.control.error = outage();
    await t.leave();
    // Confirmed again at the new provider before the old contact's removal was tried.
    t.db.query("UPDATE subscribers SET status = 'active', provider = 'kit', provider_ref = 'k9'");
    t.resend.control.error = null;
    await t.dispatch();
    expect(t.resend.removed).toEqual([]);
    expect(t.jobs()).toEqual([]);
    expect(keys(kept(t.db))).toEqual([`kept:${ID}:resend`]);
  });

  it('doesn’t let a removal that went through end a sign-up waiting for its confirmation', async () => {
    const t = setup();
    seed(t.db, ID, 'ana@example.com', 'pending');
    expect(await apply(t, 'resend')).toBe(0);
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'pending' }]);
    // A bounce still ends it.
    expect(await apply(t, 'resend', 'bounced')).toBe(1);
    expect(t.db.query('SELECT status FROM subscribers')).toEqual([{ status: 'bounced' }]);
  });

  it('removes first the contacts at the provider that sends, so a full line of old ones can’t block it', async () => {
    const t = setup('kit');
    queue(t.db, 10);
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('removal:kit:k1', ?, '2026-11-12T12:00:00.000Z')",
      JSON.stringify({ id: ID, provider: 'kit', ref: 'k1', reason: 'unsubscribed' }),
    );
    t.resend.control.error = outage();
    await t.dispatch();
    expect(t.kit.removed).toEqual(['k1']);
  });
});

describe('holding issues until everyone has moved (§12.5, CP-0017)', () => {
  it('holds them, with a notice, until the switch has moved every reader', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:resend', 1)");
    const asked = withIssue(t, t.kit.provider);
    await t.dispatch();
    expect(asked.sent).toEqual([]);
    expect(t.db.query('SELECT key FROM sends')).toEqual([]);
    expect((await readAlerts(t.env.DB)).map((a) => [a.kind, a.key, a.message])).toEqual([
      [
        'held_switch',
        'kit',
        'Newsletters are on hold until your subscribers have moved to Kit. Open Subscribers and press Move subscribers.',
      ],
    ]);
    await move(t, 'resend');
    await t.dispatch();
    expect(asked.sent).toEqual(['issue:p']);
  });

  it('doesn’t hold them for readers already at the provider that sends', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active', 'kit', 'k1');
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:kit', 1)");
    const asked = withIssue(t, t.kit.provider);
    await t.dispatch();
    expect(asked.sent).toEqual(['issue:p']);
  });

  it('leaves an unfinished issue alone while readers are still to move', async () => {
    const t = setup('kit');
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:resend', 1)");
    const asked = withIssue(t, t.kit.provider);
    t.db.query(
      "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES ('issue:p', 'issue', 'p', 'claimed', 1, 'kit', '2026-11-13T00:00:00.000Z')",
    );
    await t.dispatch();
    expect(asked.looked).toEqual([]);
    expect(t.db.query('SELECT status FROM sends')).toEqual([{ status: 'claimed' }]);
    expect((await readAlerts(t.env.DB)).map((a) => a.kind)).toEqual(['held_switch']);
  });
});

describe('switching back (CP-0017)', () => {
  it('mails nobody who left in between', async () => {
    const t = setup('kit');
    seed(t.db, ID, 'ana@example.com', 'active');
    seed(t.db, ID2, 'bo@example.com', 'active', 'resend', 'c2');
    await move(t, 'resend');
    // Ana leaves while on Kit, and Resend is down when her old contact is to go.
    t.resend.control.error = outage();
    await t.leave();
    await t.dispatch();
    // Back to Resend: the same database, the other provider configured.
    const back = setup('resend', t.db);
    back.resend.control.error = outage();
    const asked = withIssue(back);
    await back.post('/api/admin/sync?cursor=0', { from: 'kit' });
    await back.dispatch();
    // Bo is back at Resend, Ana's contact is still there, and the issue waits for its removal.
    expect(keys(back.jobs())).toEqual(['removal:resend:c1']);
    expect(asked.sent).toEqual([]);
    back.resend.control.error = null;
    await back.dispatch();
    expect(back.resend.removed).toEqual(['c1']);
    expect(asked.sent).toEqual(['issue:p']);
    expect(t.db.query("SELECT id, provider FROM subscribers WHERE status = 'active'")).toEqual([
      { id: ID2, provider: 'resend' },
    ]);
  });
});
