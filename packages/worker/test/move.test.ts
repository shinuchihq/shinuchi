// The subscriber half of moving a site (CP-0026; gate G4, §2; §12.6): one site's list is exported
// through its Worker, read with the editor's own code, and imported into a new site with an empty
// database and the other email provider. F-ROUNDTRIP does the same on real accounts. The addresses'
// half is scripts/check-move.mjs.
import { describe, expect, it } from 'vitest';
import {
  exportPageError,
  joinPages,
  parseCsv,
  readImport,
} from '../../core/src/cms/browser/subscribers.js';
import { createWorker, type Env } from '../src/index.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const FILE = 'subscribers-2026-12-29.csv';
const ENDED = {
  unsubscribed: 'withdrawn',
  bounced: 'bounced',
  complained: 'complained',
} as const;

/** A site on its own database, with the real adapter for its provider behind a fake API. */
function site(provider: 'resend' | 'kit') {
  const db = sqliteD1();
  const env = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    ADMIN_LOGINS: 'ana-writer',
    RESEND_API_KEY: 're_x',
    KIT_API_KEY: 'kit_x',
  } as unknown as Env;
  /** The addresses given to the provider as contacts who get the newsletter. */
  const contacts: string[] = [];
  const worker = createWorker(
    {},
    {
      bundle: {
        nextScheduledAt: null,
        repo: 'owner/site',
        settings: {
          site: {
            title: 'My site',
            url: 'https://writer.example.com',
            language: 'en',
            postalAddress: '1 Road',
            contactEmail: 'me@writer.example.com',
          },
          newsletter: {
            enabled: true,
            provider,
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
          },
          consentNoticeVersion: 'abcd1234',
          modules: [],
        },
      },
      now: () => new Date('2026-12-29T10:00:00Z'),
      sleep: () => Promise.resolve(),
      fetch: ((url: string, init?: RequestInit) => {
        if (url === 'https://api.github.com/user')
          return Promise.resolve(Response.json({ login: 'ana-writer' }));
        if (init?.method === 'POST' && url === 'https://api.kit.com/v4/subscribers') {
          const body = JSON.parse(init.body as string) as { email_address: string; state: string };
          if (body.state === 'active') contacts.push(body.email_address);
          return Promise.resolve(
            Response.json({ subscriber: { id: contacts.length, state: 'active' } }),
          );
        }
        return Promise.resolve(Response.json({ id: 'c_1' }));
      }) as typeof fetch,
    },
  );
  const call = async (path: string, body?: unknown) =>
    (await worker.fetch?.(
      new Request(`https://writer.example.com${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: 'Bearer ghu_token',
          'Content-Type': 'application/json',
          'X-Shell-Admin': '1',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }) as never,
      env,
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )) as Response;
  return { db, call, contacts };
}

type Reader = 'pending' | 'active' | keyof typeof ENDED;

/** A reader as the sign-up, confirm and provider events leave them, with each consent record. */
function addReader(db: TestD1, n: number, email: string, status: Reader) {
  const id = `R${String(n).padStart(5, '0')}`;
  db.query(
    `INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, updated_at)
     VALUES (?, ?, ?, 'form:/a,b/', ?, ?, '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z')`,
    id,
    email,
    status,
    status === 'active' ? 'resend' : null,
    status === 'active' ? `c_${id}` : null,
  );
  db.query('UPDATE counters SET value = value + 1 WHERE name = ?', `status:${status}`);
  const record = (type: string, notice: string | null, at: string) =>
    db.query(
      'INSERT INTO consent_events (subscriber_id, type, notice_version, at) VALUES (?, ?, ?, ?)',
      id,
      type,
      notice,
      at,
    );
  record('requested', 'abcd1234', '2026-11-02T00:00:00Z');
  if (status === 'pending') return;
  record('confirmed', 'abcd1234', '2026-11-02T00:05:00Z');
  if (status !== 'active') record(ENDED[status], null, '2026-11-20T00:00:00Z');
}

/** The addresses with a status, in order. */
const emails = (db: TestD1, status: string) =>
  db
    .query('SELECT email FROM subscribers WHERE status = ? ORDER BY email', status)
    .map((row) => row.email);

/** Every page of the export, joined as Subscribers → Export joins them. */
async function exportFile(call: ReturnType<typeof site>['call']) {
  const pages: string[] = [];
  let next: string | undefined = '/api/admin/subscribers';
  while (next !== undefined) {
    const response = await call(next);
    const text = await response.text();
    const header = pages[0]?.split('\r\n', 1)[0] ?? null;
    expect(exportPageError(pages.length + 1, response.status, text, header)).toBeNull();
    pages.push(text);
    next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('Link') ?? '')?.[1];
  }
  return { pages: pages.length, text: joinPages(pages) };
}

/** Sends a file's addresses 40 at a time, as Subscribers → Import does. */
async function importFile(call: ReturnType<typeof site>['call'], text: string) {
  const file = readImport(text);
  expect(file.error).toBeUndefined();
  const results: string[] = [];
  for (let i = 0; i < file.emails.length; i += 40) {
    const rows = file.emails.slice(i, i + 40).map((email) => ({ email }));
    const response = await call('/api/admin/import', { file: FILE, rows });
    expect(response.status).toBe(200);
    const body = await response.json<{ results: { result: string }[] }>();
    results.push(...body.results.map((r) => r.result));
  }
  return { file, results };
}

describe('moving to a new site and email provider (CP-0026, §2 G4)', () => {
  it('keeps every active reader, brings back nobody who left, and takes every consent record in the file', async () => {
    const old = site('resend');
    // Over one export page of 1,000, with every state on both pages.
    const states: Reader[] = ['active', 'unsubscribed', 'pending', 'bounced', 'complained'];
    let n = 0;
    for (; n < 1010; n++)
      addReader(old.db, n, `reader${String(n)}@example.com`, states[n % 10] ?? 'unsubscribed');
    // Addresses a spreadsheet or a careless CSV reader would change.
    for (const email of ['=sum@example.com', '+tag@example.com', "o'neil+news@example.com"])
      addReader(old.db, n++, email, 'active');
    addReader(old.db, n++, 'gone@example.com', 'active');
    expect((await old.call('/api/admin/erase', { email: 'gone@example.com' })).status).toBe(200);

    const exported = await exportFile(old.call);
    expect(exported.pages).toBe(2);

    // The file holds every reader and every consent record, whatever their state.
    const [header = [], ...rows] = parseCsv(exported.text);
    expect(rows).toHaveLength(n);
    const consent = header.indexOf('consent_events');
    expect(
      rows.flatMap((row) =>
        (JSON.parse(row[consent] ?? '') as { type: string; at: string }[]).map((event) => [
          row[0],
          event.type,
          event.at,
        ]),
      ),
    ).toEqual(
      old.db
        .query('SELECT subscriber_id, type, at FROM consent_events ORDER BY subscriber_id, id')
        .map((event) => [event.subscriber_id, event.type, event.at]),
    );
    expect(exported.text).not.toContain('gone@example.com');

    const moved = site('kit');
    const { file, results } = await importFile(moved.call, exported.text);
    const active = emails(old.db, 'active');
    expect(active).toHaveLength(104);
    expect(results).toEqual(active.map(() => 'added'));

    // The same active readers, at the new provider too, and nobody else in any state.
    expect(emails(moved.db, 'active')).toEqual(active);
    expect(moved.db.query('SELECT COUNT(*) AS n FROM subscribers')[0]?.n).toBe(active.length);
    expect([...moved.contacts].sort()).toEqual(active);
    const stats = await (
      await moved.call('/api/admin/stats')
    ).json<{ counts: Record<string, number>; activeByProvider: Record<string, number> }>();
    expect(stats.counts.active).toBe(active.length);
    expect(stats.activeByProvider).toEqual({ kit: active.length });

    // Everyone else is named as left out: those who ended, the erased one, and those never confirmed.
    expect(file.optedOut).toHaveLength(809);
    expect(file.unconfirmed).toEqual(emails(old.db, 'pending').sort(byRow(rows)));

    // The new site's own record of each reader names the file, which holds the older ones.
    expect(
      moved.db.query('SELECT DISTINCT type, evidence FROM consent_events').map((event) => ({
        ...event,
      })),
    ).toEqual([{ type: 'imported', evidence: JSON.stringify({ file: FILE }) }]);

    // Importing the same file again changes nothing.
    const again = await importFile(moved.call, exported.text);
    expect(new Set(again.results)).toEqual(new Set(['skipped']));
    expect(emails(moved.db, 'active')).toEqual(active);
  });
});

/** Orders addresses as the file lists them. */
function byRow(rows: readonly string[][]) {
  const place = new Map(rows.map((row, i) => [row[1], i]));
  return (a: unknown, b: unknown) => (place.get(String(a)) ?? 0) - (place.get(String(b)) ?? 0);
}
