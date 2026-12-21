// Dispatcher steps 2 to 7 (§12.5; Worker and newsletter tab, The dispatcher): stale claims, issues,
// tests, queued confirmations and unsynced subscribers. Each step checks the budget before every
// unit of work and leaves the rest for the next run. A send is claimed first, so only one run ever
// sends it; an unknown outcome is asked about, never blindly retried, because a retry could send an
// issue twice.
import { ProviderError, type EmailProvider, type Issue } from '@shinuchi/providers';
import { clearAlerts, MESSAGES, notify, PROVIDER_NAMES, SECRET_NAMES } from '../alerts.js';
import { COST } from '../budget.js';
import type { Context } from '../context.js';
import type { PrivateItem } from '../bundle.js';
import { SQL } from '../db.js';
import { ended, upserted } from '../events.js';
import { moved } from '../ledger.js';
import { iso, newsletterSettings, siteInfo, testsReady } from '../newsletter.js';
import { removalRange } from '../removals.js';
import { sendConfirmation } from '../routes/subscribe.js';
import { hmacKey } from '../tokens.js';

const STALE_MS = 30 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const ISSUES_PER_DAY = 2;

/** An outbox item: public ones name their files, private ones carry the text. */
interface OutboxItem {
  key: string;
  kind: 'issue' | 'test';
  postId: string;
  url: string;
  publishedAt?: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
  contentHash: string;
  /** Whether html and text are paths in the static assets. */
  public: boolean;
}

type SendRow = { key: string; status: string; attempts: number; claimed_at: string };

/** What a notice needs to be recorded and emailed to the writer. */
export const notifyContext = (ctx: Context) => {
  const { site } = ctx.bundle.settings;
  return {
    db: ctx.env.DB,
    provider: ctx.provider,
    site: { title: site.title, url: site.url, contactEmail: site.contactEmail },
    testTo: newsletterSettings(ctx.bundle).testTo,
  };
};

async function raise(ctx: Context, kind: string, key: string, message: string): Promise<void> {
  await notify(notifyContext(ctx), { kind, key, at: iso(ctx.now()), message });
}

/**
 * Removes the notices whose cause has gone (CP-0018 A9): the holds, once issues get past them, and
 * the provider's refusals, once something it was asked to send went out. Two calls at most.
 */
async function clearGone(ctx: Context, provider: string, sent: boolean, holds: boolean) {
  const gone = [
    ...(holds
      ? [
          { kind: 'held_no_address', key: 'site' },
          { kind: 'held_no_key', key: provider },
          { kind: 'held_removals', key: provider },
          { kind: 'held_switch', key: provider },
        ]
      : []),
    ...(sent
      ? [
          { kind: 'provider_auth', key: provider },
          { kind: 'provider_refused', key: provider },
        ]
      : []),
  ];
  if (gone.length > 0 && ctx.budget.allows(2)) await clearAlerts(ctx.env.DB, gone, iso(ctx.now()));
}

/** CP-0016: someone who left could still get an issue, so none goes, and the writer is told. */
const holdForRemovals = (ctx: Context, provider: string) =>
  raise(
    ctx,
    'held_removals',
    provider,
    MESSAGES.held_removals(PROVIDER_NAMES[provider] ?? provider),
  );

/** CP-0017: readers still at the old provider would miss it, so none goes, and the writer is told. */
const holdForSwitch = (ctx: Context, provider: string) =>
  raise(ctx, 'held_switch', provider, MESSAGES.held_switch(PROVIDER_NAMES[provider] ?? provider));

/**
 * Holds the issues of `provider`, with a notice, while someone who left is still to be removed from
 * it or readers are still to move to it; returns whether it did, from what one read found.
 */
async function holdsIssues(
  ctx: Context,
  provider: string,
  gate: { waiting: number; moving: number } | null,
): Promise<boolean> {
  if (gate?.waiting === 1) await holdForRemovals(ctx, provider);
  else if (gate?.moving === 1) await holdForSwitch(ctx, provider);
  else return false;
  return true;
}

async function sendRows(ctx: Context, keys: string[]): Promise<Map<string, SendRow>> {
  if (keys.length === 0) return new Map();
  const found = await ctx.env.DB.prepare(SQL.sendsByKeys).bind(JSON.stringify(keys)).all<SendRow>();
  return new Map(found.results.map((row) => [row.key, row]));
}

/** Claims a send for this run: a new row, or a failed one with attempts left. */
async function claim(ctx: Context, item: OutboxItem, row: SendRow | undefined): Promise<boolean> {
  const provider = ctx.provider?.id ?? newsletterSettings(ctx.bundle).provider;
  const at = iso(ctx.now());
  const claimed =
    row === undefined
      ? await ctx.env.DB.prepare(SQL.sendClaim)
          .bind(item.key, item.kind, item.postId, provider, at)
          .first()
      : await ctx.env.DB.prepare(SQL.sendReclaim).bind(item.key, at, provider).first();
  return claimed !== null;
}

async function markSent(ctx: Context, key: string, ref: string | null, recipients: number | null) {
  const provider = ctx.provider?.id ?? '';
  await ctx.env.DB.prepare(SQL.sendSent)
    .bind(key, ref, recipients, iso(ctx.now()), `active_provider:${provider}`)
    .run();
}

/** A definite failure: retried on later runs, 3 attempts in all, then a notice. */
async function markFailed(ctx: Context, key: string, subject: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const row = await ctx.env.DB.prepare(SQL.sendFailed)
    .bind(key, message.slice(0, 500))
    .first<{ attempts: number }>();
  const provider = ctx.provider?.id ?? '';
  const name = PROVIDER_NAMES[provider] ?? provider;
  if ((row?.attempts ?? 0) >= 3)
    await raise(ctx, 'send_failed', key, MESSAGES.send_failed(subject, message, name));
  // Only a 401 means a bad key. A 403 is any other refusal, such as Resend's list over its plan's
  // limit, and its own words reach the writer in send_failed (CP-0018 A10).
  if (error instanceof ProviderError && error.status === 401)
    await raise(
      ctx,
      'provider_auth',
      provider,
      MESSAGES.provider_auth(name, SECRET_NAMES[provider] ?? ''),
    );
}

/**
 * An unknown outcome: ask the provider by ref, or by key when the create call never answered. Sent,
 * sending or queued mean it went out; failed or no such broadcast mean nothing did, so it is retried;
 * anything else needs the writer's attention and is never retried.
 */
async function resolveUnknown(
  ctx: Context,
  send: { key: string; kind: string; ref: string | null; subject: string },
  error: unknown,
): Promise<string> {
  const provider = ctx.provider;
  // Resend drops a repeated idempotency key for 24 hours, so a transactional test is just retried.
  if (send.kind === 'test' && provider?.capabilities.transactional === true) {
    await markFailed(ctx, send.key, send.subject, error);
    return 'retry';
  }
  const lookup = send.ref === null ? COST.lookupByKey : COST.lookupByRef;
  if (provider?.getBroadcast !== undefined && ctx.budget.allows(lookup + 1)) {
    try {
      const { state } = await provider.getBroadcast(send.ref ?? send.key);
      if (state === 'failed') {
        await markFailed(ctx, send.key, send.subject, error);
        return 'retry';
      }
      await markSent(ctx, send.key, send.ref, null);
      return 'sent';
    } catch {
      // Still unknown.
    }
  }
  return needsAttention(ctx, send, provider?.id ?? '', error);
}

/** Never retried: the writer is asked to look at the provider that may have sent it. */
async function needsAttention(
  ctx: Context,
  send: { key: string; subject: string },
  provider: string,
  error: unknown,
): Promise<string> {
  const name = PROVIDER_NAMES[provider] ?? 'the provider';
  await ctx.env.DB.prepare(SQL.sendNeedsAttention)
    .bind(send.key, (error instanceof Error ? error.message : String(error)).slice(0, 500))
    .run();
  await raise(ctx, 'needs_attention', send.key, MESSAGES.needs_attention(send.subject, name));
  return 'needs_attention';
}

/** A claim as step 2 reads it. */
export interface StaleClaim {
  key: string;
  kind: string;
  post_id: string;
  provider: string;
  provider_ref: string | null;
}

/** Step 2: claims older than 30 minutes, left by a run that died mid-send. */
export async function staleClaims(ctx: Context, stale: StaleClaim[]): Promise<number> {
  const subjects = new Map((ctx.bundle.items ?? []).map((item) => [item.key, item.subject]));
  let resolved = 0;
  /** Whether the provider's removals hold its issues; read once, when the first issue asks. */
  let held: boolean | undefined;
  for (const send of stale) {
    if (!ctx.budget.allows(COST.send)) break;
    const claim = {
      key: send.key,
      kind: send.kind,
      ref: send.provider_ref,
      subject: subjects.get(send.key) ?? `the post ${send.post_id}`,
    };
    const error = new Error('the run sending it stopped before it finished');
    // After a switch, the provider configured now knows nothing of an issue claimed for the old one,
    // so its "no such broadcast" would send the issue again. Nor is the old one asked: looking up a
    // Resend draft sends it, to a list that no longer hears who left.
    if (send.kind === 'issue' && send.provider !== ctx.provider?.id) {
      await needsAttention(ctx, claim, send.provider, error);
    } else {
      // For the same reason an issue's claim waits while a removal does: a draft would go out to
      // someone who left (CP-0016), or while readers are still to move: it would miss them
      // (CP-0017). It stays claimed for a later run.
      if (send.kind === 'issue') {
        if (held === undefined) {
          const found = await ctx.env.DB.prepare(SQL.issueHolds)
            .bind(...removalRange(send.provider), `active_provider:${send.provider}`)
            .first<{ waiting: number; moving: number }>();
          held = await holdsIssues(ctx, send.provider, found);
        }
        if (held) continue;
      }
      await resolveUnknown(ctx, claim, error);
    }
    resolved += 1;
  }
  return resolved;
}

async function readPublicOutbox(ctx: Context): Promise<OutboxItem[]> {
  try {
    const response = await ctx.env.ASSETS.fetch(
      new Request('https://assets.invalid/_shell/outbox.json'),
    );
    if (!response.ok) return [];
    const outbox = await response.json<{ items?: Omit<OutboxItem, 'public'>[] }>();
    return (outbox.items ?? []).map((item) => ({ ...item, public: true }));
  } catch {
    return [];
  }
}

async function contentOf(ctx: Context, item: OutboxItem): Promise<{ html: string; text: string }> {
  if (!item.public) return { html: item.html, text: item.text };
  const read = async (path: string) => {
    const response = await ctx.env.ASSETS.fetch(new Request(`https://assets.invalid${path}`));
    if (!response.ok) throw new Error(`${path} is missing from the build`);
    return response.text();
  };
  const [html, text] = await Promise.all([read(item.html), read(item.text)]);
  return { html, text };
}

const issueOf = (
  ctx: Context,
  item: OutboxItem,
  content: { html: string; text: string },
): Issue => ({
  key: item.key,
  kind: item.kind,
  postId: item.postId,
  url: item.url,
  subject: item.subject,
  preheader: item.preheader,
  html: content.html,
  text: content.text,
  contentHash: item.contentHash,
  site: siteInfo(ctx.bundle),
});

/** Sends one claimed broadcast and records what happened. */
async function broadcast(ctx: Context, item: OutboxItem, provider: EmailProvider): Promise<string> {
  let content: { html: string; text: string };
  try {
    content = await contentOf(ctx, item);
  } catch (error) {
    await markFailed(ctx, item.key, item.subject, error);
    return 'failed';
  }
  if (provider.sendBroadcast === undefined) return 'unsupported';
  try {
    const result = await provider.sendBroadcast(issueOf(ctx, item, content));
    await markSent(ctx, item.key, result.ref, result.recipients ?? null);
    return 'sent';
  } catch (error) {
    if (error instanceof ProviderError && error.definite) {
      await markFailed(ctx, item.key, item.subject, error);
      return 'failed';
    }
    return resolveUnknown(
      ctx,
      { key: item.key, kind: item.kind, ref: null, subject: item.subject },
      error,
    );
  }
}

/** Steps 3 and 4: the issues, oldest first, at most 2 a day. */
export async function issues(ctx: Context): Promise<string> {
  const settings = newsletterSettings(ctx.bundle);
  if (!settings.enabled || !ctx.budget.allows(2)) return 'none';
  const privateIssues: OutboxItem[] = (ctx.bundle.items ?? [])
    .filter((item: PrivateItem) => item.kind === 'issue')
    .map((item) => ({ ...item, public: false }));
  const items = [...(await readPublicOutbox(ctx)), ...privateIssues].sort((a, b) =>
    (a.publishedAt ?? '').localeCompare(b.publishedAt ?? ''),
  );
  if (items.length === 0) return 'none';
  const rows = await sendRows(
    ctx,
    items.map((i) => i.key),
  );
  const due = items.filter((item) => {
    const row = rows.get(item.key);
    return row === undefined || (row.status === 'failed' && row.attempts < 3);
  });
  if (due.length === 0) return 'done';
  // The read of what else holds them, and a notice.
  if (!ctx.budget.allows(1 + COST.notice)) return 'waiting';
  // Hold every issue, with a notice, while the postal address or the provider key is missing.
  if (ctx.bundle.settings.site.postalAddress.trim() === '') {
    await raise(ctx, 'held_no_address', 'site', MESSAGES.held_no_address);
    return 'held';
  }
  const provider = ctx.provider;
  if (provider === null) {
    await raise(
      ctx,
      'held_no_key',
      settings.provider,
      MESSAGES.held_no_key(SECRET_NAMES[settings.provider] ?? ''),
    );
    return 'held';
  }
  const gate = await ctx.env.DB.prepare(SQL.issuesGate)
    .bind(
      iso(new Date(ctx.now().getTime() - DAY_MS)),
      ...removalRange(provider.id),
      `active_provider:${provider.id}`,
    )
    .first<{ n: number; waiting: number; moving: number }>();
  // And while someone who left is still to be removed from the provider (CP-0016), or readers are
  // still to move to it (CP-0017).
  if (await holdsIssues(ctx, provider.id, gate)) return 'held';
  let sentToday = gate?.n ?? 0;
  const outcomes: string[] = [];
  for (const item of due) {
    if (sentToday >= ISSUES_PER_DAY) {
      outcomes.push('capped');
      break;
    }
    if (!ctx.budget.allows(COST.send)) break;
    if (!(await claim(ctx, item, rows.get(item.key)))) continue;
    outcomes.push(await broadcast(ctx, item, provider));
    sentToday += 1;
  }
  await clearGone(ctx, provider.id, outcomes.includes('sent'), true);
  return outcomes.join(',') || 'done';
}

/** Step 5: tests from the bundle, through Resend's email API or Kit's test tag. */
export async function tests(ctx: Context): Promise<string> {
  const settings = newsletterSettings(ctx.bundle);
  const items: OutboxItem[] = (ctx.bundle.items ?? [])
    .filter((item) => item.kind === 'test')
    .map((item) => ({ ...item, public: false }));
  const provider = ctx.provider;
  if (items.length === 0 || provider === null || !testsReady(settings)) return 'none';
  if (!ctx.budget.allows(2)) return 'waiting';
  const rows = await sendRows(
    ctx,
    items.map((i) => i.key),
  );
  const outcomes: string[] = [];
  for (const item of items) {
    const row = rows.get(item.key);
    if (row !== undefined && !(row.status === 'failed' && row.attempts < 3)) continue;
    if (!ctx.budget.allows(COST.send)) break;
    if (!(await claim(ctx, item, row))) continue;
    if (provider.sendTransactional !== undefined && provider.capabilities.transactional) {
      // Clicking Unsubscribe in a test changes nothing.
      const swap = (value: string) =>
        value.split('%%UNSUBSCRIBE_URL%%').join(`${ctx.bundle.settings.site.url}/subscribe/`);
      try {
        await provider.sendTransactional({
          to: settings.testTo,
          subject: item.subject,
          html: swap(item.html),
          text: swap(item.text),
          idempotencyKey: item.key,
        });
        await markSent(ctx, item.key, null, 1);
        outcomes.push('sent');
      } catch (error) {
        if (error instanceof ProviderError && !error.definite) {
          outcomes.push(
            await resolveUnknown(
              ctx,
              { key: item.key, kind: 'test', ref: null, subject: item.subject },
              error,
            ),
          );
        } else {
          await markFailed(ctx, item.key, item.subject, error);
          outcomes.push('failed');
        }
      }
    } else {
      outcomes.push(await broadcast(ctx, item, provider));
    }
  }
  if (outcomes.includes('sent')) await clearGone(ctx, provider.id, true, false);
  return outcomes.join(',') || 'done';
}

/** Step 6: confirmations that waited for a later day's cap (Resend) or whose request failed. */
export async function queuedConfirmations(ctx: Context): Promise<number> {
  const provider = ctx.provider;
  if (provider?.sendConfirmation === undefined || !ctx.budget.allows(5)) return 0;
  const shell = provider.capabilities.confirmations === 'shell';
  const settings = newsletterSettings(ctx.bundle);
  const now = ctx.now();
  // Resend's sends count toward the day's cap. Kit sends its own email at once, so a Kit row waits
  // here only when that request failed.
  let room = 20;
  if (shell) {
    const today = await ctx.env.DB.prepare(SQL.counterGet)
      .bind(`confirmations:${iso(now).slice(0, 10)}`)
      .first<{ value: number }>();
    room = settings.maxConfirmationsPerDay - (today?.value ?? 0);
  }
  const limit = Math.min(20, room, Math.floor((ctx.budget.remaining - 4) / COST.confirmation));
  if (limit <= 0) return 0;
  const queue = await ctx.env.DB.prepare(SQL.confirmQueue)
    .bind(limit, iso(new Date(now.getTime() - 10 * 60_000)))
    .all<{ id: string; email: string }>();
  if (queue.results.length === 0) return 0;
  const key = await hmacKey(ctx.env);

  let sent = 0;
  for (const row of queue.results) {
    if (!ctx.budget.allows(COST.confirmation)) break;
    if (await sendConfirmation(ctx, row.id, row.email, key, ctx.now())) sent += 1;
  }
  return sent;
}

/** Step 7: active subscribers the provider doesn't know yet, 10 a run, taking turns. */
export async function unsyncedSubscribers(ctx: Context): Promise<number> {
  const provider = ctx.provider;
  if (provider === null || !ctx.budget.allows(3)) return 0;
  const found = await ctx.env.DB.prepare(SQL.unsynced).all<{
    id: string | null;
    email: string | null;
    provider: string | null;
    after: string;
  }>();
  const after = found.results[0]?.after ?? '';
  const rows = found.results.filter(
    (row): row is { id: string; email: string; provider: string | null; after: string } =>
      row.id !== null && row.email !== null,
  );
  const writes: D1PreparedStatement[] = [];
  const at = iso(ctx.now());
  let synced = 0;
  let last: string | null = null;
  for (const row of rows) {
    if (!ctx.budget.allows(COST.upsert + 1)) break;
    last = row.id;
    const elsewhere = row.provider !== provider.id;
    // A row still at the old provider is the switch's to move, once it has read who left there.
    if (elsewhere && ctx.adapterFor(row.provider) !== null) continue;
    try {
      const answer = await provider.upsertContact({ email: row.email, subscriberId: row.id });
      const here = { id: row.id, provider: provider.id };
      writes.push(
        ...(elsewhere
          ? [
              ...moved(ctx.env.DB, {
                id: row.id,
                from: row.provider,
                to: provider.id,
                ref: answer.ref,
                at,
              }),
              ...ended(ctx.env.DB, here, answer.ended, at),
            ]
          : upserted(ctx.env.DB, here, answer, at)),
      );
      synced += 1;
    } catch (error) {
      if (error instanceof ProviderError && (error.status === 401 || error.status === 403)) break;
    }
  }
  // The next run starts after the last row tried, or from the top once a short page shows the end.
  const next = rows.length === 10 && last !== null ? last : '';
  if (next !== after) writes.push(ctx.env.DB.prepare(SQL.stateSet).bind('sync.after', next, at));
  if (writes.length > 0) await ctx.env.DB.batch(writes);
  return synced;
}

export const STALE_AFTER_MS = STALE_MS;
