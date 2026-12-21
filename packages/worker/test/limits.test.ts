// The Worker-limits tests (M4.6; Tooling and release tab, Tests: Worker limits; §13.3). Every named
// statement's query plan against 100,000 synthetic subscribers; the calls each request handler makes;
// and a dispatcher run at that size, within its 40 counted calls.
import type { EmailProvider } from '@shinuchi/providers';
import { beforeAll, describe, expect, it } from 'vitest';
import { SQL } from '../src/db.js';
import { runDispatcher } from '../src/dispatcher/run.js';
import { createWorker, type Env } from '../src/index.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const SIZE = 100_000;
const STATUSES = [
  'active',
  'active',
  'active',
  'active',
  'pending',
  'unsubscribed',
  'bounced',
  'complained',
  'erased',
];

/** 100,000 subscribers in every status, with consent events and some sends. */
function bigDatabase(): TestD1 {
  const db = sqliteD1();
  db.query('BEGIN');
  for (let i = 0; i < SIZE; i++) {
    const id = `01JC${String(i).padStart(22, '0')}`;
    const status = STATUSES[i % STATUSES.length] ?? 'active';
    const day = String((i % 28) + 1).padStart(2, '0');
    db.query(
      "INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, confirm_sent_at, updated_at) VALUES (?, ?, ?, 'form:/', 'resend', ?, ?, ?, ?)",
      id,
      `user${String(i)}@example.com`,
      status,
      i % 10 === 0 ? null : `c${String(i)}`,
      `2026-10-${day}T00:00:00Z`,
      i % 7 === 0 ? null : `2026-10-${day}T00:01:00Z`,
      `2026-10-${day}T00:00:00Z`,
    );
    db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES (?, 'requested', '2026-10-01T00:00:00Z')",
      id,
    );
  }
  for (let i = 0; i < 500; i++) {
    db.query(
      "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES (?, 'issue', ?, 'sent', 1, 'resend', '2026-10-01T00:00:00Z')",
      `issue:p${String(i)}`,
      `p${String(i)}`,
    );
  }
  db.query('COMMIT');
  return db;
}

/** The statement with its `IN` lists filled, and one null per parameter. */
function runnable(name: string, sql: string): { sql: string; params: null[] } {
  let full = sql;
  if (/ IN$/.test(sql)) full = `${sql} (?1, ?2, ?3)`;
  const numbers = [...full.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
  const count = numbers.length === 0 ? 0 : Math.max(...numbers);
  expect(full, name).not.toMatch(/'\s*\+|\$\{/); // bound parameters only
  return { sql: full, params: Array.from({ length: count }, () => null) };
}

// The export and the sync walk every row by design (Database: Statement rules).
const MAY_SCAN = new Set(['exportPage', 'exportConsent', 'syncPage']);

describe('query plans at 100,000 subscribers', () => {
  let db: TestD1;
  beforeAll(() => {
    db = bigDatabase();
  }, 60_000);

  it('never scans the subscribers or consent_events tables outside the export and the sync', () => {
    const scans: string[] = [];
    for (const [name, sql] of Object.entries(SQL)) {
      const { sql: full, params } = runnable(name, sql);
      const plan = db.query(`EXPLAIN QUERY PLAN ${full}`, ...params).map((r) => String(r.detail));
      for (const step of plan) {
        if (/^SCAN (subscribers|consent_events)\b/.test(step) && !MAY_SCAN.has(name))
          scans.push(`${name}: ${step}`);
      }
    }
    expect(scans).toEqual([]);
  });

  it('serves the export and the sync from the primary key and the status index, not a full scan', () => {
    for (const name of ['exportPage', 'syncPage'] as const) {
      const { sql, params } = runnable(name, SQL[name]);
      const plan = db.query(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => String(r.detail));
      expect(
        plan.some((step) => step.startsWith('SEARCH subscribers')),
        `${name}: ${plan.join(' | ')}`,
      ).toBe(true);
    }
  });
});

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
  testTo: 'test@writer.example.com',
  consentNotice: 'Notice',
  welcome: { enabled: true, subject: 'Welcome', body: 'Hello.' },
  startedAt: '2026-10-01T00:00:00Z',
  maxConfirmationsPerDay: 90,
  providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '1', testTagId: '2' } },
};
const bundle = {
  nextScheduledAt: null,
  repo: 'owner/site',
  settings: { site: SITE, newsletter: NEWSLETTER, consentNoticeVersion: 'v1', modules: [] },
};

/** A provider that counts its calls; each is one subrequest. */
function countingProvider() {
  let calls = 0;
  let confirmUrl = '';
  const count = <T>(value: T) => {
    calls += 1;
    return Promise.resolve(value);
  };
  const provider: EmailProvider = {
    id: 'resend',
    capabilities: {
      mode: 'broadcast',
      confirmations: 'shell',
      transactional: true,
      contactLimit: 1000,
    },
    upsertContact: () => count({ ref: 'c' }),
    removeContact: () => count(undefined),
    sendConfirmation: (_to, url) => {
      confirmUrl = url;
      return count(undefined);
    },
    sendTransactional: () => count(undefined),
    sendBroadcast: () => count({ ref: 'b' }),
    getBroadcast: () => count({ state: 'sent' as const }),
    listChanges: () => count({ events: [] }),
  };
  return { provider, calls: () => calls, confirmUrl: () => confirmUrl };
}

describe('calls per request handler (at most 10)', () => {
  // With the secrets in Cloudflare, and with the values Get started keeps in `state` (CP-0004),
  // which cost one more read.
  it.each([['secrets'], ['stored values']])(
    'subscribe, confirm, the confirm page, unsubscribe and a 100-event webhook stay within 10 counted calls, with %s',
    async (kind) => {
      const db = sqliteD1();
      const stored = kind === 'stored values';
      const counting = countingProvider();
      const worker = createWorker(
        {},
        { bundle, now: () => new Date('2026-11-13T10:00:00Z'), provider: () => counting.provider },
      );
      const secret = `whsec_${btoa('k'.repeat(24))}`;
      if (stored) {
        db.query(
          "INSERT INTO state (key, value, updated_at) VALUES ('resend.webhook', ?, 'x'), ('provider.resend.key', 're_x', 'x')",
          JSON.stringify({ id: 'wh', url: 'https://writer.example.com/api/hooks/resend', secret }),
        );
      }
      const env = {
        DB: db,
        TOKEN_SECRET: 'x'.repeat(40),
        ...(stored
          ? {}
          : { PROVIDER_WEBHOOK_SECRET: secret, RESEND_API_KEY: 're_x', KIT_API_KEY: 'kit_x' }),
      } as unknown as Env;
      const pending: Promise<unknown>[] = [];
      const measure = async (path: string, init: RequestInit) => {
        const before = db.calls + counting.calls();
        const response = (await worker.fetch?.(
          new Request(`https://writer.example.com${path}`, init) as never,
          env,
          { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext,
        )) as Response;
        await Promise.all(pending.splice(0));
        return { response, calls: db.calls + counting.calls() - before };
      };
      const form = (fields: Record<string, string>) => ({
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'CF-Connecting-IP': '203.0.113.1',
        },
        body: new URLSearchParams(fields).toString(),
      });

      const subscribe = await measure('/api/subscribe', form({ email: 'ana@example.com' }));
      const token = new URL(counting.confirmUrl()).searchParams.get('t') ?? '';
      const page = await measure(`/api/confirm?t=${token}`, { method: 'GET' });
      const confirm = await measure('/api/confirm', form({ t: token }));
      const id = token.split('.')[0] ?? '';
      const unsubscribe = await measure(`/api/unsubscribe?t=${id}.0.x`, { method: 'GET' });

      // 100 events, the most Kit sends at once; Resend's shape, signed as Svix signs it.
      for (let i = 0; i < 100; i++) {
        db.query(
          "INSERT INTO subscribers (id, email, status, source, created_at, updated_at) VALUES (?, ?, 'active', 'form:/', 'x', 'x')",
          `S${String(i).padStart(3, '0')}`,
          `h${String(i)}@example.com`,
        );
      }
      const body = JSON.stringify({
        type: 'email.bounced',
        created_at: '2026-11-13T09:59:00Z',
        data: { to: Array.from({ length: 100 }, (_, i) => `h${String(i)}@example.com`) },
      });
      const t = String(Math.floor(Date.parse('2026-11-13T10:00:00Z') / 1000));
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode('k'.repeat(24)),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const mac = await crypto.subtle.sign(
        'HMAC',
        key,
        new TextEncoder().encode(`msg.${t}.${body}`),
      );
      const hook = await measure('/api/hooks/resend', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'svix-id': 'msg',
          'svix-timestamp': t,
          'svix-signature': `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`,
        },
        body,
      });
      expect(hook.response.status).toBe(204);
      expect(db.query("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'bounced'")[0]?.n).toBe(
        100,
      );

      for (const [name, calls] of Object.entries({ subscribe, page, confirm, unsubscribe, hook })) {
        expect(calls.calls, `${name} with ${kind}`).toBeLessThanOrEqual(10);
      }
    },
  );
});

describe('the dispatcher at 100,000 subscribers', () => {
  it('keeps every run within 40 counted calls, finishing the daily work over later runs', async () => {
    const db = bigDatabase();
    const counting = countingProvider();
    const env = {
      DB: db,
      TOKEN_SECRET: 'x'.repeat(40),
      ASSETS: { fetch: () => Promise.resolve(new Response('{"items":[]}')) },
    } as unknown as Env;
    let clock = Date.parse('2026-11-13T10:00:00Z');
    let daily = '';
    let runs = 0;
    let slowest = 0;
    while (daily !== 'daily:done' && runs < 10) {
      const before = db.calls + counting.calls();
      const started = performance.now();
      const result = await runDispatcher(env, bundle, {
        now: () => new Date(clock),
        provider: counting.provider,
      });
      slowest = Math.max(slowest, performance.now() - started);
      runs += 1;
      clock += 15 * 60_000;
      expect(result.ran).toBe(true);
      if (!result.ran) return;
      expect(result.calls).toBeLessThanOrEqual(40);
      expect(db.calls + counting.calls() - before).toBeLessThanOrEqual(40);
      daily = result.steps.find((s) => s.startsWith('daily:')) ?? '';
    }
    expect(daily).toBe('daily:done');
    // The prune removed every pending row older than 7 days, over an indexed range.
    expect(db.query("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'pending'")[0]?.n).toBe(
      0,
    );
    // Node isn't workerd, but a run that walked 100,000 rows in JavaScript would take far longer.
    expect(slowest).toBeLessThan(2_000);
  }, 60_000);
});
