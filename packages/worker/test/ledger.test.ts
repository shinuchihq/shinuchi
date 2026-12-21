// The subscriber ledger (§12.1, §12.2; Worker and newsletter tab, Database: Counters): every status
// change keeps the counters equal to the rows, once, even when two requests make the same change.
import { describe, expect, it } from 'vitest';
import { SQL } from '../src/db.js';
import { change, moved, prune, type Status } from '../src/ledger.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const AT = '2026-11-13T10:00:00Z';

function seed(db: TestD1, id: string, status: Status, provider: string | null = null) {
  db.query(
    "INSERT INTO subscribers (id, email, status, source, provider, created_at, updated_at) VALUES (?, ?, ?, 'form:/', ?, '2026-03-01T00:00:00Z', '2026-11-01T00:00:00Z')",
    id,
    `${id.toLowerCase()}@example.com`,
    status,
    provider,
  );
  db.query('UPDATE counters SET value = value + 1 WHERE name = ?', `status:${status}`);
  if (status === 'active' && provider !== null)
    db.query(
      'INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1',
      `active_provider:${provider}`,
    );
}

const counters = (db: TestD1): Record<string, unknown> =>
  Object.fromEntries(
    db
      .query(
        "SELECT name, value FROM counters WHERE name LIKE 'status:%' OR name LIKE 'active_provider:%'",
      )
      .filter((r) => r.value !== 0)
      .map((r) => [String(r.name), r.value]),
  );
const rows = (db: TestD1) =>
  db
    .query('SELECT id, status FROM subscribers ORDER BY id')
    .map((r) => `${String(r.id)}:${String(r.status)}`);
const events = (db: TestD1) =>
  db
    .query('SELECT subscriber_id, type FROM consent_events ORDER BY id')
    .map((r) => `${String(r.subscriber_id)}:${String(r.type)}`);

const consent = (type: string) => ({ type, noticeVersion: null, evidence: '{}', at: AT });

describe('the subscriber ledger', () => {
  const cases: {
    name: string;
    before: [string, Status, string | null][];
    /** `attempt` 2 is the racing request, which read the row before the first one wrote. */
    plan: (db: TestD1, attempt: number) => ReturnType<typeof change>;
    after: { rows: string[]; counters: Record<string, unknown>; events: string[] };
  }[] = [
    {
      name: 'a new sign-up',
      before: [],
      // Each request makes its own id for the address.
      plan: (db, attempt) =>
        change(db, {
          id: `N${String(attempt)}`,
          from: null,
          to: 'pending',
          write: [
            db
              .prepare(SQL.subscriberInsert)
              .bind(`N${String(attempt)}`, 'n@example.com', 'form:/', AT),
          ],
          consent: consent('requested'),
          provider: null,
        }),
      after: { rows: ['N1:pending'], counters: { 'status:pending': 1 }, events: ['N1:requested'] },
    },
    {
      name: 'a confirmation',
      before: [['P1', 'pending', null]],
      plan: (db) =>
        change(db, {
          id: 'P1',
          from: 'pending',
          to: 'active',
          write: [db.prepare(SQL.subscriberConfirm).bind('P1', AT, 'resend')],
          consent: consent('confirmed'),
          provider: 'resend',
        }),
      after: {
        rows: ['P1:active'],
        counters: { 'status:active': 1, 'active_provider:resend': 1 },
        events: ['P1:confirmed'],
      },
    },
    {
      name: 'an unsubscribe',
      before: [['A1', 'active', 'kit']],
      plan: (db) =>
        change(db, {
          id: 'A1',
          from: 'active',
          to: 'unsubscribed',
          write: [db.prepare(SQL.subscriberUnsubscribe).bind('A1', AT)],
          consent: consent('withdrawn'),
          provider: 'kit',
        }),
      after: {
        rows: ['A1:unsubscribed'],
        counters: { 'status:unsubscribed': 1 },
        events: ['A1:withdrawn'],
      },
    },
    {
      name: 'an erasure',
      before: [['A2', 'active', 'resend']],
      plan: (db) =>
        change(db, {
          id: 'A2',
          from: 'active',
          to: 'erased',
          write: [db.prepare(SQL.eraseRow).bind('A2', 'h', AT, 'active')],
          consent: consent('erased'),
          provider: 'resend',
        }),
      after: { rows: ['A2:erased'], counters: { 'status:erased': 1 }, events: ['A2:erased'] },
    },
    {
      name: 'an erasure merged into an earlier erased row',
      before: [
        ['E1', 'erased', null],
        ['U1', 'unsubscribed', null],
      ],
      plan: (db) =>
        change(db, {
          id: 'U1',
          from: 'unsubscribed',
          to: null,
          write: [
            db.prepare(SQL.eraseMerge).bind('U1', 'E1', 'unsubscribed'),
            db.prepare(SQL.eraseDelete).bind('U1', 'unsubscribed'),
          ],
          consent: { ...consent('erased'), subscriberId: 'E1' },
          provider: null,
        }),
      after: { rows: ['E1:erased'], counters: { 'status:erased': 1 }, events: ['E1:erased'] },
    },
  ];

  it.each(cases)(
    'counts $name once, even when it is made twice',
    async ({ before, plan, after }) => {
      const db = sqliteD1();
      for (const [id, status, provider] of before) seed(db, id, status, provider);
      const first = plan(db, 1);
      expect(first.won(await db.batch(first.statements))).toBe(true);
      // The same change again, as a racing request that read the row before the first wrote.
      const second = plan(db, 2);
      expect(second.won(await db.batch(second.statements))).toBe(false);
      expect(rows(db)).toEqual(after.rows);
      expect(counters(db)).toEqual(after.counters);
      expect(events(db)).toEqual(after.events);
    },
  );

  it('moves an active row to the new provider once', async () => {
    const db = sqliteD1();
    seed(db, 'A1', 'active', 'resend');
    for (let i = 0; i < 2; i++)
      await db.batch(moved(db, { id: 'A1', from: 'resend', to: 'kit', ref: 'k1', at: AT }));
    expect(counters(db)).toEqual({ 'status:active': 1, 'active_provider:kit': 1 });
  });

  it('prunes rows unconfirmed for 7 days, returning one that left before to its last state (CP-0012)', async () => {
    const db = sqliteD1();
    seed(db, 'NEW', 'pending');
    seed(db, 'BACK', 'pending');
    seed(db, 'BOUNCED', 'pending');
    db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES ('NEW', 'requested', 'x'), ('BACK', 'confirmed', 'x'), ('BACK', 'withdrawn', 'x'), ('BACK', 'requested', 'x'), ('BOUNCED', 'bounced', 'x')",
    );
    await db.batch(prune(db, '2026-11-06T00:00:00Z', AT));
    expect(rows(db)).toEqual(['BACK:unsubscribed', 'BOUNCED:bounced']);
    expect(counters(db)).toEqual({ 'status:unsubscribed': 1, 'status:bounced': 1 });
    expect(events(db)).toEqual([
      'BACK:confirmed',
      'BACK:withdrawn',
      'BACK:requested',
      'BOUNCED:bounced',
    ]);
  });
});
