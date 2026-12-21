// Dispatcher step 8, the daily work (§12.5; Worker and newsletter tab, The dispatcher; Alerts and
// monthly reminders), on the first run at or after 03:00 UTC. Each part records its own
// `daily.<part>.last`, so a run that runs out of budget resumes where it stopped; `daily.last` is set
// once every part is done.
import { ProviderError, type KitProvider, type ResendProvider } from '@shinuchi/providers';
import { clearAlerts, MESSAGES, notify, PROVIDER_NAMES } from '../alerts.js';
import { SQL } from '../db.js';
import { prune as pruneUnconfirmed } from '../ledger.js';
import { applyEvents } from '../events.js';
import { iso, newsletterSettings } from '../newsletter.js';
import { pointWebhook, readWebhook, webhookUrl } from '../webhooks.js';
import type { Context } from '../context.js';
import { notifyContext } from './sends.js';

const PARTS = ['reconcile', 'prune', 'limit', 'reminder', 'kit', 'resend'] as const;
type Part = (typeof PARTS)[number];
const DAY_MS = 24 * 60 * 60_000;
const MONTH_MS = 30 * DAY_MS;

async function readState(ctx: Context, keys: string[]): Promise<Map<string, string>> {
  const placeholders = keys.map((_, i) => `?${String(i + 1)}`).join(', ');
  const rows = await ctx.env.DB.prepare(`${SQL.stateMany} (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  return new Map(rows.results.map((r) => [r.key, r.value]));
}

const setState = (ctx: Context, key: string, value: string) =>
  ctx.env.DB.prepare(SQL.stateSet).bind(key, value, iso(ctx.now()));

function dailyDue(now: Date, last: string | null): boolean {
  return now.getUTCHours() >= 3 && last !== iso(now).slice(0, 10);
}

/** Runs the parts not yet done today; returns the ones it finished. */
export async function dailyWork(ctx: Context, last: string | null): Promise<string> {
  const now = ctx.now();
  if (!dailyDue(now, last) || !ctx.budget.allows(3)) return 'none';
  const today = iso(now).slice(0, 10);
  const providerId = ctx.provider?.id ?? newsletterSettings(ctx.bundle).provider;
  const state = await readState(ctx, [
    ...PARTS.map((p) => `daily.${p}.last`),
    `reconcile.${providerId}.since`,
    `reconcile.${providerId}.cursor`,
    `limit.${providerId}`,
    'backup.last',
    'kit.webhook',
    'resend.webhook',
  ]);
  const done: Part[] = [];
  for (const part of PARTS) {
    if (state.get(`daily.${part}.last`) === today) {
      done.push(part);
      continue;
    }
    // A part costs at most 5 calls, plus 1 to record it (with daily.last after the last part).
    if (!ctx.budget.allows(6)) break;
    const finished = await PART_RUNNERS[part](ctx, state);
    if (!finished) break;
    done.push(part);
    const marks = [setState(ctx, `daily.${part}.last`, today)];
    if (done.length === PARTS.length) marks.push(setState(ctx, 'daily.last', today));
    await ctx.env.DB.batch(marks);
  }
  if (done.length === PARTS.length) return 'done';
  return done.join(',') || 'waiting';
}

const PART_RUNNERS: Record<Part, (ctx: Context, state: Map<string, string>) => Promise<boolean>> = {
  reconcile,
  prune,
  limit,
  reminder,
  kit: kitWebhook,
  resend: resendWebhook,
};

/** Where a reconcile that ran out of budget goes on: the next page, and when its reading began. */
function readResume(value: string | undefined): { cursor: string; started: string } | null {
  if (value === undefined) return null;
  try {
    return JSON.parse(value) as { cursor: string; started: string };
  } catch {
    return null;
  }
}

/**
 * listChanges from the stored `since`, page by page, applying each event as a webhook would; then the
 * time the first page was read becomes the new `since`, even when later runs read the rest, so no
 * change made in between is skipped. With Resend, each unsubscribed contact found is deleted, which
 * frees its place under the contact limit.
 */
async function reconcile(ctx: Context, state: Map<string, string>): Promise<boolean> {
  const provider = ctx.provider;
  if (provider?.listChanges === undefined) return true;
  const resume = readResume(state.get(`reconcile.${provider.id}.cursor`));
  const started = resume?.started ?? iso(ctx.now());
  const since =
    state.get(`reconcile.${provider.id}.since`) ??
    newsletterSettings(ctx.bundle).startedAt ??
    iso(new Date(ctx.now().getTime() - DAY_MS));
  let cursor = resume?.cursor;
  for (;;) {
    if (!ctx.budget.allows(7)) {
      if (cursor !== undefined) {
        const saved = JSON.stringify({ cursor, started });
        await setState(ctx, `reconcile.${provider.id}.cursor`, saved).run();
      }
      return false;
    }
    const page = await provider.listChanges(since, cursor);
    await applyEvents(ctx.env.DB, page.events, {
      provider: provider.id,
      noticeVersion: ctx.bundle.settings.consentNoticeVersion,
      now: ctx.now(),
    });
    if (provider.id === 'resend') {
      for (const event of page.events) {
        if (event.type !== 'unsubscribed' || event.ref === undefined || !ctx.budget.allows(3))
          continue;
        await provider.removeContact(event.ref, 'unsubscribed').catch(() => undefined);
      }
    }
    if (page.next === undefined) break;
    cursor = page.next;
  }
  await ctx.env.DB.batch([
    setState(ctx, `reconcile.${provider.id}.since`, started),
    ctx.env.DB.prepare(SQL.stateDelete).bind(`reconcile.${provider.id}.cursor`),
  ]);
  return true;
}

/**
 * Rows unconfirmed for 7 days (the ledger's prune, CP-0012), expired rate buckets and confirmation
 * counters older than 2 days.
 */
async function prune(ctx: Context): Promise<boolean> {
  const now = ctx.now();
  const weekAgo = iso(new Date(now.getTime() - 7 * DAY_MS));
  const yesterday = iso(new Date(now.getTime() - DAY_MS)).slice(0, 10);
  const db = ctx.env.DB;
  await db.batch([
    ...pruneUnconfirmed(db, weekAgo, iso(now)),
    db.prepare(SQL.pruneBuckets).bind(iso(now)),
    db.prepare(SQL.pruneConfirmations).bind(`confirmations:${yesterday}`),
  ]);
  return true;
}

/** The 90% notice, raised again only after the list falls below 80%. */
async function limit(ctx: Context, state: Map<string, string>): Promise<boolean> {
  const provider = ctx.provider;
  const cap = provider?.capabilities.contactLimit;
  if (provider === null || cap === undefined) return true;
  const row = await ctx.env.DB.prepare(SQL.counterGet)
    .bind(`active_provider:${provider.id}`)
    .first<{ value: number }>();
  const n = row?.value ?? 0;
  const notified = state.get(`limit.${provider.id}`) === 'notified';
  if (n >= cap * 0.9 && !notified) {
    await notify(notifyContext(ctx), {
      kind: 'contact_limit',
      key: provider.id,
      at: iso(ctx.now()),
      message: MESSAGES.contact_limit(n, PROVIDER_NAMES[provider.id] ?? provider.id, cap),
    });
    await setState(ctx, `limit.${provider.id}`, 'notified').run();
  } else if (n < cap * 0.9 && notified) {
    // Back under: the notice goes (CP-0018 A9), and it is raised again after the list falls below 80%.
    await clearAlerts(ctx.env.DB, [{ kind: 'contact_limit', key: provider.id }], iso(ctx.now()));
    if (n < cap * 0.8) await ctx.env.DB.prepare(SQL.stateDelete).bind(`limit.${provider.id}`).run();
  }
  return true;
}

/** The backup reminder, on the first daily run in a new month. */
export function reminderText(
  site: { title: string; url: string },
  repo: string | null,
  active: number,
): string {
  const content =
    repo === null
      ? "2. Content: on your site's GitHub repository page, choose Code → Download ZIP, and keep it with the CSV."
      : `2. Content: download https://github.com/${repo}/archive/HEAD.zip and keep it with the CSV.`;
  return [
    'Two steps keep a copy of your site and your list somewhere other than GitHub and Cloudflare:',
    '',
    `1. Subscribers: open ${site.url}/admin/#/pages/subscribers, choose Export, and keep the CSV file somewhere private.`,
    content,
    '',
    `You have ${active.toLocaleString('en')} active subscribers.`,
    '',
  ].join('\n');
}

async function reminder(ctx: Context, state: Map<string, string>): Promise<boolean> {
  const month = iso(ctx.now()).slice(0, 7);
  if (state.get('backup.last') === month) return true;
  const { site } = ctx.bundle.settings;
  // A new site waits until it has its address and a subscriber, so the reminder names the real admin
  // and has something to back up (CP-0018 A9). The month isn't marked, so it goes once both hold.
  if (new URL(site.url).hostname === 'example.com') return true;
  const active = await ctx.env.DB.prepare(SQL.counterGet)
    .bind('status:active')
    .first<{ value: number }>();
  if ((active?.value ?? 0) === 0) return true;
  const text = reminderText(site, ctx.bundle.repo, active?.value ?? 0);
  const to = site.contactEmail || newsletterSettings(ctx.bundle).testTo;
  const provider = ctx.provider;
  if (provider?.sendTransactional !== undefined && to !== '') {
    try {
      await provider.sendTransactional({
        to,
        subject: `[${site.title}] Monthly backup reminder`,
        text,
        html: text
          .trim()
          .split('\n\n')
          .map(
            (p) =>
              `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`,
          )
          .join('\n'),
        idempotencyKey: `backup:${month}`,
      });
    } catch {
      return false;
    }
  } else {
    // With Kit, or without an address, the reminder shows in /admin.
    await notify(
      { ...notifyContext(ctx), provider: null },
      {
        kind: 'backup_reminder',
        key: month,
        at: iso(ctx.now()),
        message: text.trim().replace(/\n+/g, ' '),
      },
    );
  }
  await setState(ctx, 'backup.last', month).run();
  return true;
}

/**
 * With Resend, the webhook Get started made (CP-0004), re-made when the site's address changes, such
 * as when the domain is added, the older one removed. A webhook the writer made by hand, with
 * PROVIDER_WEBHOOK_SECRET, has no `resend.webhook` and is left alone.
 */
async function resendWebhook(ctx: Context, state: Map<string, string>): Promise<boolean> {
  const provider = ctx.provider as ResendProvider | null;
  const raw = state.get('resend.webhook');
  if (
    provider?.id !== 'resend' ||
    raw === undefined ||
    typeof provider.createWebhook !== 'function'
  )
    return true;
  const url = webhookUrl(ctx.bundle, 'resend');
  if (url === null) return true;
  try {
    await pointWebhook({
      db: ctx.env.DB,
      key: 'resend.webhook',
      stored: readWebhook(raw),
      url,
      at: iso(ctx.now()),
      make: (to) => provider.createWebhook(to),
      remove: (id) => provider.deleteWebhook(id),
    });
  } catch {
    return false; // left for the next run
  }
  return true;
}

/**
 * With Kit, the webhook endpoint the Worker manages: created when missing or pointing elsewhere, the
 * older one removed. A plan without webhooks stores `unavailable` and is asked again monthly.
 */
async function kitWebhook(ctx: Context, state: Map<string, string>): Promise<boolean> {
  const provider = ctx.provider as KitProvider | null;
  if (provider?.id !== 'kit' || typeof provider.createWebhookEndpoint !== 'function') return true;
  const url = webhookUrl(ctx.bundle, 'kit');
  if (url === null) return true;
  const stored = readWebhook(state.get('kit.webhook'));
  if (stored.unavailable === true && ctx.now().getTime() - Date.parse(stored.at ?? '') < MONTH_MS)
    return true;
  try {
    await pointWebhook({
      db: ctx.env.DB,
      key: 'kit.webhook',
      stored,
      url,
      at: iso(ctx.now()),
      make: (to) => provider.createWebhookEndpoint(to),
      remove: (id) => provider.deleteWebhookEndpoint(id),
    });
  } catch (error) {
    if (!(error instanceof ProviderError && (error.status === 401 || error.status === 403)))
      return false;
    await setState(
      ctx,
      'kit.webhook',
      JSON.stringify({ unavailable: true, at: iso(ctx.now()) }),
    ).run();
    await notify(notifyContext(ctx), {
      kind: 'kit_webhooks_unavailable',
      key: 'kit',
      at: iso(ctx.now()),
      message: MESSAGES.kit_webhooks_unavailable,
    });
  }
  return true;
}
