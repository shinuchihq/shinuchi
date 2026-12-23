// The dispatcher's lock, step 1 (scheduled posts) and finish, the ping gate and /api/health (§12.5;
// Worker and newsletter tab, The dispatcher, Alerts, Database).
import { describe, expect, it, vi } from 'vitest';
import { mergeAlerts, MESSAGES, readAlerts, type Alert } from '../src/alerts.js';
import { Budget } from '../src/budget.js';
import { pingAllowsRun, runDispatcher, scheduleCheck } from '../src/dispatcher/run.js';
import { createWorker, type Env } from '../src/index.js';
import { VERSION } from '../src/version.js';
import { sqliteD1 } from './sqlite-d1.js';

const HOOK = 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/example';
const minutes = (n: number) => n * 60_000;

/** A bundle with the newsletter off, so only scheduling and the daily work have anything to do. */
export const bundleWith = (nextScheduledAt: string | null) => ({
  nextScheduledAt,
  repo: 'owner/site',
  settings: {
    site: {
      title: 'My site',
      url: 'https://writer.example.com',
      language: 'en',
      postalAddress: '',
      contactEmail: '',
    },
    newsletter: {
      enabled: false,
      provider: 'resend',
      testTo: '',
      maxConfirmationsPerDay: 90,
      startedAt: null,
      providerOptions: { resend: { segmentId: '' }, kit: { formId: '', testTagId: '' } },
    },
    consentNoticeVersion: null,
    modules: [],
  },
});

function setup(overrides: Partial<Env> = {}) {
  const db = sqliteD1();
  const env = { DB: db, DEPLOY_HOOK_URL: HOOK, ...overrides } as unknown as Env;
  let clock = Date.parse('2026-11-12T10:00:00Z');
  const now = () => new Date(clock);
  const advance = (ms: number) => {
    clock += ms;
  };
  const hook = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ success: true })));
  const state = (key: string) =>
    (db.query('SELECT value FROM state WHERE key = ?', key)[0]?.value as string | undefined) ??
    null;
  return { db, env, now, advance, hook, state };
}

describe('the run lock', () => {
  it('lets one run at a time hold it, and releases it at the end', async () => {
    const t = setup();
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('dispatch.lock', '2026-11-12T10:00:30.000Z', 'x')",
    );
    expect(await runDispatcher(t.env, bundleWith(null), { now: t.now })).toEqual({
      ran: false,
      reason: 'locked',
    });
    t.advance(31_000); // the held lock has expired, as after a crashed run
    const result = await runDispatcher(t.env, bundleWith(null), { now: t.now });
    expect(result.ran).toBe(true);
    expect(t.state('dispatch.lock')).toBe('2026-11-12T10:00:31.000Z');
    expect(t.state('dispatch.last')).toBe('2026-11-12T10:00:31.000Z');
    t.advance(1); // released means expired as of the release time
    expect((await runDispatcher(t.env, bundleWith(null), { now: t.now })).ran).toBe(true);
  });

  it('costs three D1 calls when there is nothing to do', async () => {
    const t = setup();
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('daily.last', '2026-11-12', 'x')",
    );
    const before = t.db.calls;
    const result = await runDispatcher(t.env, bundleWith(null), { now: t.now });
    expect(result).toEqual({
      ran: true,
      steps: [
        'schedule:none',
        'issues:none',
        'tests:none',
        'confirmations:0',
        'synced:0',
        'daily:none',
      ],
      calls: 3,
    });
    expect(t.db.calls - before).toBe(3);
  });
});

describe('step 1: scheduled posts', () => {
  const run = (t: ReturnType<typeof setup>, nextScheduledAt: string | null) =>
    runDispatcher(t.env, bundleWith(nextScheduledAt), { now: t.now, fetch: t.hook });

  it('waits for a time still ahead', async () => {
    const t = setup();
    expect(await run(t, '2026-11-12T10:05:00Z')).toMatchObject({
      steps: expect.arrayContaining(['schedule:none']) as unknown,
    });
    expect(t.hook).not.toHaveBeenCalled();
  });

  it('calls the deploy hook once when the time has passed, and again only after 30 minutes', async () => {
    const t = setup();
    const due = '2026-11-12T09:55:00Z';
    expect(await run(t, due)).toMatchObject({ steps: ['schedule:hook_called'] });
    expect(t.hook).toHaveBeenCalledTimes(1);
    const [url, init] = t.hook.mock.calls[0] ?? [];
    expect(url).toBe(HOOK);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
    expect(t.state('schedule.for')).toBe(due);
    expect(t.state('schedule.hook_at')).toBe('2026-11-12T10:00:00.000Z');

    t.advance(minutes(15));
    expect(await run(t, due)).toMatchObject({
      steps: expect.arrayContaining(['schedule:waiting']) as unknown,
    });
    expect(t.hook).toHaveBeenCalledTimes(1);

    t.advance(minutes(16)); // no newer build within 30 minutes
    expect(await run(t, due)).toMatchObject({ steps: ['schedule:hook_called'] });
    expect(t.hook).toHaveBeenCalledTimes(2);
  });

  it('calls it at once for a different scheduled time', async () => {
    const t = setup();
    await run(t, '2026-11-12T09:55:00Z');
    t.advance(minutes(1));
    await run(t, '2026-11-12T09:58:00Z');
    expect(t.hook).toHaveBeenCalledTimes(2);
  });

  it('stores nothing when the hook fails, so the next run tries again', async () => {
    const t = setup();
    t.hook.mockResolvedValueOnce(new Response('no', { status: 500 }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run(t, '2026-11-12T09:55:00Z')).toMatchObject({
      steps: expect.arrayContaining(['schedule:hook_failed']) as unknown,
    });
    expect(t.state('schedule.for')).toBeNull();
    t.advance(minutes(15));
    expect(await run(t, '2026-11-12T09:55:00Z')).toMatchObject({ steps: ['schedule:hook_called'] });
  });

  it('raises one notice, not a call, while DEPLOY_HOOK_URL is unset', async () => {
    const t = setup({ DEPLOY_HOOK_URL: '' });
    t.db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('daily.last', '2026-11-12', 'x')",
    );
    expect(await run(t, '2026-11-12T09:55:00Z')).toMatchObject({
      steps: expect.arrayContaining(['schedule:hook_missing']) as unknown,
    });
    t.advance(minutes(15));
    await run(t, '2026-11-12T09:55:00Z');
    expect(t.hook).not.toHaveBeenCalled();
    const alerts = await readAlerts(t.db);
    expect(alerts).toEqual([
      {
        kind: 'schedule_hook_missing',
        key: '2026-11-12T09:55:00Z',
        // Raised again on the later run, but written once a day.
        at: '2026-11-12T10:00:00.000Z',
        message: MESSAGES.schedule_hook_missing,
      },
    ]);
  });
});

describe('the ping gate', () => {
  it('starts at most one run a minute', async () => {
    const t = setup();
    expect(await pingAllowsRun(t.env, t.now())).toBe(true);
    t.advance(30_000);
    expect(await pingAllowsRun(t.env, t.now())).toBe(false);
    t.advance(31_000);
    expect(await pingAllowsRun(t.env, t.now())).toBe(true);
  });
});

describe('the minutely check for a due post (CP-0018 A2)', () => {
  const at = (iso: string) => ({ scheduledTime: Date.parse(iso) }) as ScheduledController;
  async function tick(t: ReturnType<typeof setup>, due: string | null, when: string) {
    const waitUntil = vi.fn();
    const w = createWorker({}, { bundle: bundleWith(due), now: t.now, fetch: t.hook });
    await w.scheduled?.(at(when), t.env, { waitUntil } as unknown as ExecutionContext);
    await waitUntil.mock.calls[0]?.[0];
  }

  it('reads nothing between quarters while no post is due', async () => {
    const t = setup();
    const prepare = vi.spyOn(t.db, 'prepare');
    await tick(t, '2026-11-12T10:30:00Z', '2026-11-12T10:07:00Z');
    await tick(t, null, '2026-11-12T10:08:00Z');
    expect(prepare).not.toHaveBeenCalled();
    expect(t.hook).not.toHaveBeenCalled();
  });

  it('asks for the rebuild within a minute of the time, once, and runs the whole dispatcher on the quarter', async () => {
    const t = setup();
    const due = '2026-11-12T09:58:00Z';
    await tick(t, due, '2026-11-12T09:59:00Z');
    expect(t.hook).toHaveBeenCalledTimes(1);
    expect(t.state('schedule.for')).toBe(due);
    expect(t.state('dispatch.last')).toBeNull();
    t.advance(minutes(1));
    await tick(t, due, '2026-11-12T10:01:00Z');
    expect(t.hook).toHaveBeenCalledTimes(1);
    await tick(t, null, '2026-11-12T10:15:00Z');
    expect(t.state('dispatch.last')).not.toBeNull();
  });

  it('leaves a failed ask to the quarter-hourly run, and stays within 10 calls', async () => {
    const t = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    t.hook.mockResolvedValueOnce(new Response('no', { status: 500 }));
    const due = '2026-11-12T09:58:00Z';
    const budget = vi.spyOn(Budget.prototype, 'count');
    expect(await scheduleCheck(t.env, bundleWith(due), { now: t.now, fetch: t.hook })).toBe(
      'hook_failed',
    );
    expect(budget.mock.calls.length).toBeLessThanOrEqual(10);
    budget.mockRestore();
    expect(await scheduleCheck(t.env, bundleWith(due), { now: t.now, fetch: t.hook })).toBe(
      'waiting',
    );
    expect(t.hook).toHaveBeenCalledTimes(1);
    t.advance(minutes(2));
    expect(
      await runDispatcher(t.env, bundleWith(due), { now: t.now, fetch: t.hook }),
    ).toMatchObject({ steps: ['schedule:hook_called'] });
    expect(t.hook).toHaveBeenCalledTimes(2);
  });
});

describe('the Worker routes', () => {
  function worker(t: ReturnType<typeof setup>) {
    const waitUntil = vi.fn();
    const w = createWorker({}, { bundle: bundleWith(null), now: t.now });
    const call = (url: string, init?: RequestInit) =>
      w.fetch?.(new Request(url, init) as never, t.env, {
        waitUntil,
      } as unknown as ExecutionContext) as Promise<Response>;
    return { w, call, waitUntil };
  }

  it('reports the last run and the sends that need attention in /api/health', async () => {
    const t = setup();
    const { call } = worker(t);
    expect(await (await call('https://writer.example.com/api/health')).json()).toEqual({
      ok: true,
      version: VERSION,
      lastDispatchAt: null,
      needsAttention: 0,
    });
    await runDispatcher(t.env, bundleWith(null), { now: t.now });
    t.db.query(
      "INSERT INTO sends (key, kind, post_id, status, provider, claimed_at) VALUES ('issue:a', 'issue', 'a', 'needs_attention', 'resend', '2026-11-11T10:00:00.000Z'), ('issue:b', 'issue', 'b', 'needs_attention', 'resend', '2026-11-01T10:00:00.000Z')",
    );
    expect(await (await call('https://writer.example.com/api/health')).json()).toEqual({
      ok: true,
      version: VERSION,
      lastDispatchAt: '2026-11-12T10:00:00.000Z',
      needsAttention: 1,
    });
  });

  it('still answers /api/health, with ok false, when the database is not ready', async () => {
    const t = setup();
    t.db.query('DROP TABLE state');
    const { call } = worker(t);
    expect(await (await call('https://writer.example.com/api/health')).json()).toMatchObject({
      ok: false,
    });
  });

  it('starts a run from the ping only on the site’s own host, at most once a minute', async () => {
    const t = setup();
    const { call, waitUntil } = worker(t);
    const preview = await call('https://abc123-site.workers.dev/api/internal/deployed', {
      method: 'POST',
    });
    expect(preview.status).toBe(202);
    expect(waitUntil).not.toHaveBeenCalled();
    await call('https://writer.example.com/api/internal/deployed', { method: 'POST' });
    await call('https://writer.example.com/api/internal/deployed', { method: 'POST' });
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it('tells a ping from a newer build to retry, without closing the gate (CP-0018 C2)', async () => {
    const t = setup();
    const waitUntil = vi.fn();
    const w = createWorker(
      {},
      { bundle: { ...bundleWith(null), builtAt: '2026-12-16T06:00:00Z' }, now: t.now },
    );
    const ping = (body?: string) =>
      w.fetch?.(
        new Request('https://writer.example.com/api/internal/deployed', {
          method: 'POST',
          ...(body === undefined ? {} : { body, headers: { 'Content-Type': 'application/json' } }),
        }) as never,
        t.env,
        { waitUntil } as unknown as ExecutionContext,
      ) as Promise<Response>;
    const newer = await ping(JSON.stringify({ builtAt: '2026-12-16T06:05:00Z' }));
    expect(newer.status).toBe(503);
    expect(newer.headers.get('Retry-After')).toBe('10');
    expect(await newer.json()).toMatchObject({ error: { code: 'unavailable' } });
    expect(waitUntil).not.toHaveBeenCalled();
    // The same build, an older one, no body or a malformed one: runs as before.
    expect((await ping(JSON.stringify({ builtAt: '2026-12-16T06:00:00Z' }))).status).toBe(202);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    t.advance(61_000);
    expect((await ping('not json')).status).toBe(202);
    expect(waitUntil).toHaveBeenCalledTimes(2);
    t.advance(61_000);
    expect((await ping(JSON.stringify({ builtAt: 'later' }))).status).toBe(202);
    expect(waitUntil).toHaveBeenCalledTimes(3);
  });

  it('runs the dispatcher from the Cron Trigger', async () => {
    const t = setup();
    const { w, waitUntil } = worker(t);
    await w.scheduled?.({} as ScheduledController, t.env, {
      waitUntil,
    } as unknown as ExecutionContext);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0]?.[0];
    expect(t.state('dispatch.last')).toBe('2026-11-12T10:00:00.000Z');
  });
});

describe('helpers', () => {
  it('replaces a notice of the same kind and key, drops old ones and keeps 20', () => {
    const at = (iso: string): Alert => ({ kind: 'k', key: iso, at: iso, message: 'm' });
    const now = Date.parse('2026-11-12T10:00:00Z');
    const list = [at('2026-11-11T00:00:00Z'), at('2026-10-01T00:00:00Z')];
    expect(mergeAlerts(list, { ...at('2026-11-11T00:00:00Z'), message: 'new' }, now)).toEqual([
      { ...at('2026-11-11T00:00:00Z'), message: 'new' },
    ]);
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...at('2026-11-10T00:00:00Z'),
      key: String(i),
    }));
    expect(mergeAlerts(many, at('2026-11-12T00:00:00Z'), now)).toHaveLength(20);
  });

  it('stops a budget at its call count or its time', () => {
    let t = 0;
    const budget = new Budget(3, 1000, () => t);
    budget.count(2);
    expect(budget.allows()).toBe(true);
    expect(budget.allows(2)).toBe(false);
    t = 1000;
    expect(budget.allows()).toBe(false);
  });

  it('counts each D1 statement, each batch once, each fetch and each provider call', async () => {
    const budget = new Budget(40, 20_000);
    const env = budget.env({ DB: sqliteD1() } as unknown as Env);
    await env.DB.prepare('SELECT 1').first();
    await env.DB.prepare('SELECT ?1').bind(2).all();
    await env.DB.batch([env.DB.prepare('SELECT 1'), env.DB.prepare('SELECT 2')]);
    await budget.fetch(() => Promise.resolve(new Response('')))('https://example.com/');
    expect(budget.used).toBe(4);
    const double = {
      id: 'resend',
      capabilities: { mode: 'broadcast', confirmations: 'shell', transactional: true },
      upsertContact: () => Promise.resolve({ ref: 'c' }),
      removeContact: () => Promise.resolve(),
    } as const;
    // A test double's call counts once; an adapter's counts the fetches it really made.
    await budget.provider(double)?.upsertContact({ email: 'a@example.com', subscriberId: 'S' });
    expect(budget.used).toBe(5);
    let fetches = 0;
    const adapter = {
      ...double,
      upsertContact: () => {
        fetches += 3;
        return Promise.resolve({ ref: 'c' });
      },
    };
    await budget
      .provider(adapter, () => fetches)
      ?.upsertContact({ email: 'a@example.com', subscriberId: 'S' });
    expect(budget.used).toBe(8);
    budget.hold(30);
    expect([budget.allows(2), budget.allows(3)]).toEqual([true, false]);
  });
});
