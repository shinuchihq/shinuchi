// The admin endpoints behind the subscriber tools (§12.6; Interfaces tab, Worker API; Worker and
// newsletter tab, Admin endpoints): stats, the CSV export, import, erase and the provider switch.
// Access is checked before any of these run (admin.ts). Import and sync make at most 45 counted calls,
// because each row is one provider call (§13.3).
import { ProviderError, type UpsertResult } from '@shinuchi/providers';
import { dismissAlerts, readAlerts, visibleAlerts } from '../alerts.js';
import { COST } from '../budget.js';
import { sha256Hex } from '../crypto.js';
import { getState, SQL } from '../db.js';
import { normaliseEmail } from '../email-address.js';
import { applyEvents, ended, upserted } from '../events.js';
import { json, jsonError, readJsonObject } from '../http.js';
import { change, imported, moved, type Status } from '../ledger.js';
import type { Context } from '../context.js';
import { iso, newsletterSettings } from '../newsletter.js';
import { queueRemoval, removed as removalDone } from '../removals.js';
import { ulid } from '../ulid.js';

const STATUSES = ['pending', 'active', 'unsubscribed', 'bounced', 'complained', 'erased'] as const;
const PAGE = 1000;

/** A row starts syncing only while its worst case and the batch that stores refs still fit. */
const upsertFits = (ctx: Context) => ctx.budget.allows(COST.upsert + 1);

/**
 * GET /api/admin/stats, and with ?waiting=1 the count of active subscribers not yet at the provider
 * (CP-0018 A6). Only Subscribers asks for it, not the status line's minutely refresh, since it reads
 * up to 1,000 index rows.
 */
export async function stats(request: Request, ctx: Context): Promise<Response> {
  const asked = new URL(request.url).searchParams.get('waiting') === '1';
  const [counters, alerts, last, waiting] = await Promise.all([
    ctx.env.DB.prepare(SQL.adminCounters).all<{ name: string; value: number }>(),
    readAlerts(ctx.env.DB),
    getState(ctx.env.DB, 'dispatch.last'),
    asked ? ctx.env.DB.prepare(SQL.waitingCount).first<{ n: number }>() : null,
  ]);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<string, number>;
  const activeByProvider: Record<string, number> = {};
  for (const { name, value } of counters.results) {
    if (name.startsWith('status:')) counts[name.slice(7)] = value;
    else if (value > 0) activeByProvider[name.slice('active_provider:'.length)] = value;
  }
  return json({
    counts,
    provider: newsletterSettings(ctx.bundle).provider,
    contactLimit: ctx.provider?.capabilities.contactLimit ?? null,
    activeByProvider,
    nextScheduledAt: ctx.bundle.nextScheduledAt,
    lastDispatchAt: last,
    alerts: visibleAlerts(alerts),
    ...(asked ? { waiting: waiting?.n ?? 0 } : {}),
  });
}

/**
 * POST /api/admin/alerts/dismiss : { kind, key } for one notice, or { all: true } (CP-0018 A9).
 * Answers with the notices still shown.
 */
export async function dismiss(request: Request, ctx: Context): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const which =
    body.all === true
      ? ('all' as const)
      : typeof body.kind === 'string' && typeof body.key === 'string'
        ? { kind: body.kind, key: body.key }
        : null;
  if (which === null)
    return jsonError('not_allowed', 'Name a notice by its kind and key, or send all: true.', 400);
  return json({ alerts: await dismissAlerts(ctx.env.DB, which, iso(ctx.now())) });
}

/** One CSV cell, RFC 4180, with formula starters made text. */
export function csvCell(value: string | null): string {
  let text = value ?? '';
  // OWASP's list of formula starters (community.owasp.org/attacks/CSV_Injection).
  if (/^[=+\-@\t\r\n＝＋－＠]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** GET /api/admin/subscribers?cursor= : 1,000 rows a page, with their consent events. */
export async function exportSubscribers(request: Request, ctx: Context): Promise<Response> {
  const cursor = new URL(request.url).searchParams.get('cursor') ?? '';
  const [rows, events] = await ctx.env.DB.batch<Record<string, string | null>>([
    ctx.env.DB.prepare(SQL.exportPage).bind(cursor),
    ctx.env.DB.prepare(SQL.exportConsent).bind(cursor),
  ]);
  const consent = new Map<string, { type: string; at: string; notice_version: string | null }[]>();
  for (const e of events?.results ?? []) {
    const id = String(e.subscriber_id);
    const list = consent.get(id) ?? [];
    list.push({ type: String(e.type), at: String(e.at), notice_version: e.notice_version ?? null });
    consent.set(id, list);
  }
  const header = 'id,email,status,source,created_at,confirmed_at,ended_at,consent_events';
  const results = rows?.results ?? [];
  const lines = results.map((r) =>
    [
      r.id,
      r.email,
      r.status,
      r.source,
      r.created_at,
      r.confirmed_at,
      r.ended_at,
      JSON.stringify(consent.get(String(r.id)) ?? []),
    ]
      .map((v) => csvCell(v ?? null))
      .join(','),
  );
  const headers: Record<string, string> = {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="subscribers.csv"',
  };
  const last = results[results.length - 1];
  if (results.length === PAGE && last !== undefined)
    headers.Link = `</api/admin/subscribers?cursor=${encodeURIComponent(String(last.id))}>; rel="next"`;
  return new Response(`${[header, ...lines].join('\r\n')}\r\n`, { headers });
}

type ImportResult =
  | { email: string; result: 'added' | 'activated' | 'invalid' | 'provider_error' }
  | { email: string; result: 'skipped'; reason: Exclude<Status, 'pending'> };

interface ImportRow {
  id: string;
  email: string;
  status: Status;
  left_as: 'withdrawn' | 'bounced' | 'complained' | null;
}

function skipImport(
  email: string,
  byEmail: ReadonlyMap<string, ImportRow>,
  hash: string,
): ImportResult | null {
  if (byEmail.has(`erased:${hash}`)) return { email, result: 'skipped', reason: 'erased' };
  const row = byEmail.get(email);
  // A pending reader who left before returns only by confirming their own request (§12.2).
  const status = row?.status === 'pending' ? row.left_as : row?.status;
  return status
    ? { email, result: 'skipped', reason: status === 'withdrawn' ? 'unsubscribed' : status }
    : null;
}

/** POST /api/admin/import : { file, rows }, 1 to 40 rows. */
export async function importSubscribers(request: Request, ctx: Context): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const file = typeof body.file === 'string' ? body.file.trim() : '';
  const rows = Array.isArray(body.rows) ? (body.rows as unknown[]) : [];
  if (file.length < 1 || file.length > 200 || rows.length < 1 || rows.length > 40)
    return jsonError(
      'not_allowed',
      'Send a file name of 1 to 200 characters and 1 to 40 rows.',
      400,
    );
  const results: ImportResult[] = [];
  const valid: { index: number; email: string; hash: string }[] = [];
  const seen = new Map<string, number>();
  // A repeated address takes its first copy's outcome: skipped with the same reason, or active.
  const repeats: { index: number; first: number }[] = [];
  for (const row of rows) {
    const given =
      typeof row === 'object' && row !== null ? (row as { email?: unknown }).email : undefined;
    const raw = typeof given === 'string' ? given : '';
    const email = normaliseEmail(raw.replace(/^'/, ''));
    if (email === null) {
      results.push({ email: raw, result: 'invalid' });
      continue;
    }
    const first = seen.get(email);
    if (first !== undefined) {
      repeats.push({ index: results.length, first });
      results.push({ email, result: 'skipped', reason: 'active' });
      continue;
    }
    seen.set(email, results.length);
    valid.push({ index: results.length, email, hash: await sha256Hex(email) });
    results.push({ email, result: 'added' });
  }
  const db = ctx.env.DB;
  const now = ctx.now();
  const at = iso(now);
  const provider = ctx.provider?.id ?? newsletterSettings(ctx.bundle).provider;
  if (valid.length > 0) {
    const params = valid.flatMap((v) => [v.email, `erased:${v.hash}`]);
    const placeholders = params.map((_, i) => `?${String(i + 1)}`).join(', ');
    const lookup = db.prepare(`${SQL.importLookup} (${placeholders})`).bind(...params);
    const found = await lookup.all<ImportRow>();
    const byEmail = new Map(found.results.map((r) => [r.email, r]));
    const added: ((typeof valid)[number] & { id: string })[] = [];
    const activated: typeof added = [];
    for (const v of valid) {
      const row = byEmail.get(v.email);
      const skipped = skipImport(v.email, byEmail, v.hash);
      if (skipped !== null) results[v.index] = skipped;
      else if (row === undefined) added.push({ ...v, id: ulid(now.getTime()) });
      else {
        activated.push({ ...v, id: row.id });
        results[v.index] = { email: v.email, result: 'activated' };
      }
    }
    const candidates = [...added, ...activated];
    if (candidates.length > 0) {
      const statements = imported(db, {
        added: added.map(({ id, email }) => ({ id, email })),
        activated: activated.map((r) => r.id),
        file,
        provider,
        at,
      });
      const writes = await db.batch<ImportRow>([...statements, lookup]);
      // The first two statements return IDs actually inserted or activated. The last read sees
      // why the other candidates were skipped, in the same transaction as the writes.
      const changed = new Set(
        [...(writes[0]?.results ?? []), ...(writes[1]?.results ?? [])].map((row) => row.id),
      );
      const current = new Map(writes.at(-1)?.results.map((row) => [row.email, row]));
      let retry = false;
      for (const row of candidates) {
        if (changed.has(row.id)) continue;
        const skipped = skipImport(row.email, current, row.hash);
        // A racing sign-up can leave a row pending, which is still eligible on retry.
        // The editor can resume this page without adding the same subscriber twice (§12.6).
        if (skipped === null) retry = true;
        else results[row.index] = skipped;
      }
      // Sync each to the provider; a failure leaves the row for the dispatcher to sync later.
      const refs: D1PreparedStatement[] = [];
      for (const row of candidates) {
        if (!changed.has(row.id)) continue;
        if (ctx.provider === null || !upsertFits(ctx)) break;
        try {
          const answer = await ctx.provider.upsertContact({
            email: row.email,
            subscriberId: row.id,
          });
          refs.push(...upserted(db, { id: row.id, provider }, answer, at));
          // Already gone at the provider (CP-0013): the row ends, as for a row that left here.
          if (answer.ended !== undefined)
            results[row.index] = { email: row.email, result: 'skipped', reason: answer.ended };
        } catch {
          results[row.index] = { email: row.email, result: 'provider_error' };
        }
      }
      if (refs.length > 0) await db.batch(refs);
      if (retry)
        return jsonError(
          'unavailable',
          'Subscribers changed during the import. Resume to try this page again.',
          503,
        );
    }
  }
  for (const { index, first } of repeats) {
    const outcome = results[first];
    const email = results[index]?.email ?? '';
    results[index] =
      outcome?.result === 'skipped'
        ? { email, result: 'skipped', reason: outcome.reason }
        : { email, result: 'skipped', reason: 'active' };
  }
  return json({ results });
}

/** POST /api/admin/erase : { email } */
export async function erase(request: Request, ctx: Context): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const email = normaliseEmail(typeof body.email === 'string' ? body.email : '');
  if (email === null)
    return jsonError('invalid_email', "That doesn't look like an email address.", 400);
  const hash = await sha256Hex(email);
  const db = ctx.env.DB;
  const at = iso(ctx.now());
  type Found = { id: string; status: Status; provider: string | null; provider_ref: string | null };
  // A confirm or an unsubscribe can change the row between the read and the batch; then the batch
  // changes nothing, and the erase reads the row again.
  let row: Found | undefined;
  let kept: string | null;
  for (let attempt = 0; ; attempt++) {
    const { results: rows } = await db
      .prepare(SQL.eraseLookup)
      .bind(email, `erased:${hash}`)
      .all<Found>();
    row = rows[0];
    if (row === undefined) return json({ ok: true, id: null, provider: 'none' });
    if (row.status === 'erased') return json({ ok: true, id: row.id, provider: 'none' });
    // Someone erased before who subscribed again: the new row's consent records join the erased
    // row's, which keeps the one erased form the address can have.
    kept = rows[1]?.id ?? null;
    const erased = change(db, {
      id: row.id,
      from: row.status,
      to: kept === null ? 'erased' : null,
      write: [
        ...queueRemoval(db, { id: row.id, from: row.status }, 'erased', at),
        ...(kept === null
          ? [db.prepare(SQL.eraseRow).bind(row.id, hash, at, row.status)]
          : [
              db.prepare(SQL.eraseMerge).bind(row.id, kept, row.status),
              db.prepare(SQL.eraseDelete).bind(row.id, row.status),
            ]),
      ],
      consent: {
        type: 'erased',
        noticeVersion: null,
        evidence: JSON.stringify({ by: 'admin' }),
        at,
        ...(kept === null ? {} : { subscriberId: kept }),
      },
      provider: row.provider,
    });
    if (erased.won(await db.batch(erased.statements))) break;
    if (attempt === 2)
      return jsonError('unavailable', 'The service is unavailable. Try again later.', 503);
  }
  let removed: 'deleted' | 'unsubscribed' | 'none' = 'none';
  const adapter = ctx.adapterFor(row.provider);
  if (row.provider !== null && row.provider_ref !== null && adapter !== null) {
    try {
      await adapter.removeContact(row.provider_ref, 'erased');
      removed = adapter.id === 'kit' ? 'unsubscribed' : 'deleted';
      await db.batch(
        removalDone(db, {
          id: row.id,
          provider: row.provider,
          ref: row.provider_ref,
          reason: 'erased',
        }),
      );
    } catch (error) {
      // Still queued: the dispatcher tries again.
      console.error(
        JSON.stringify({
          route: '/api/admin/erase',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return json({ ok: true, id: kept ?? row.id, provider: removed });
}

/** Where a pull of the old provider's changes stands, carried in the cursor between requests. */
interface Pull {
  from: string;
  to: string;
  since: string;
  /** The old provider's own cursor for its next page. */
  next: string;
}

const PULL = 'pull.';

/** The saved pull, if the cursor holds one for this same switch. */
function readPull(cursor: string, from: string, to: string): Pull | null {
  try {
    const pull = JSON.parse(atob(cursor.slice(PULL.length))) as Partial<Pull> | null;
    return pull?.from === from &&
      pull.to === to &&
      typeof pull.since === 'string' &&
      typeof pull.next === 'string'
      ? (pull as Pull)
      : null;
  } catch {
    return null;
  }
}

/**
 * POST /api/admin/sync?cursor= : { from }. It first pulls the old provider's changes, over as many
 * calls as their pages need, so nobody who left there is carried over, then answers next "0"; each
 * later call pushes one page of 40 active subscribers to the provider now in newsletter.provider.
 */
export async function sync(request: Request, ctx: Context): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const from = body.from;
  const to = newsletterSettings(ctx.bundle).provider;
  if ((from !== 'resend' && from !== 'kit') || from === to)
    return jsonError(
      'not_allowed',
      `"from" must name the provider you're moving away from, not ${to}.`,
      400,
    );
  const old = ctx.adapterFor(from);
  const target = ctx.provider;
  if (old === null || target === null)
    return jsonError('not_allowed', 'Both providers’ API keys must be set to switch.', 400);
  const db = ctx.env.DB;
  const cursor = new URL(request.url).searchParams.get('cursor');
  if (cursor === null || cursor.startsWith(PULL)) {
    let pulled = 0;
    if (old.listChanges !== undefined) {
      const saved = cursor === null ? null : readPull(cursor, from, to);
      const since =
        saved?.since ??
        (await getState(db, `reconcile.${from}.since`)) ??
        newsletterSettings(ctx.bundle).startedAt ??
        '1970-01-01T00:00:00Z';
      let next = saved?.next;
      do {
        const page = await old.listChanges(since, next);
        pulled += await applyEvents(db, page.events, {
          provider: from,
          noticeVersion: ctx.bundle.settings.consentNoticeVersion,
          now: ctx.now(),
        });
        next = page.next;
        // A page costs its call and at most 3 to apply (100 events, at most two lookups and a batch).
      } while (next !== undefined && ctx.budget.allows(4));
      // Nobody is pushed until the last page is read.
      if (next !== undefined) {
        const rest: Pull = { from, to, since, next };
        return json({ pulled, pushed: 0, next: `${PULL}${btoa(JSON.stringify(rest))}` });
      }
    }
    return json({ pulled, pushed: 0, next: '0' });
  }
  const rows = await db
    .prepare(SQL.syncPage)
    .bind(cursor)
    .all<{ id: string; email: string; provider: string | null }>();
  const writes: D1PreparedStatement[] = [];
  const at = iso(ctx.now());
  for (const row of rows.results) {
    let ref: string | null = null;
    let left: UpsertResult['ended'];
    try {
      if (upsertFits(ctx))
        ({ ref, ended: left } = await target.upsertContact({
          email: row.email,
          subscriberId: row.id,
        }));
    } catch (error) {
      if (error instanceof ProviderError && (error.status === 401 || error.status === 403))
        return jsonError('provider_error', `${to} refused the API key.`, 502);
      // Moved with no ref, so the dispatcher's sync of unsynced subscribers adds it later.
    }
    writes.push(...moved(db, { id: row.id, from: row.provider, to, ref, at }));
    // The new provider already holds it as having left (CP-0013): after the move, it ends there.
    writes.push(...ended(db, { id: row.id, provider: to }, left, at));
  }
  if (writes.length > 0) await db.batch(writes);
  const last = rows.results[rows.results.length - 1];
  return json({
    pulled: 0,
    pushed: rows.results.length,
    next: rows.results.length === 40 && last !== undefined ? last.id : null,
  });
}
