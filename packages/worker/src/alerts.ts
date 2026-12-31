// Notices for the writer (Worker and newsletter tab, Alerts and monthly reminders): a JSON list in
// state key `alerts`, newest first, at most 20, each dropped after 30 days. A notice of the same kind
// and key replaces the older one. With Resend, each new notice is also emailed to site.contactEmail,
// or newsletter.testTo, at most once a day (idempotency key alert:<kind>:<key>:<UTC date>); with Kit,
// which can't send one-off email, notices appear only in /admin (§16.5). The writer can dismiss a
// notice, which keeps it in the list, hidden, so the same cause raises it again only the next day; a
// notice whose cause has gone, such as a hold that ended, is removed (CP-0018 A9).
import type { EmailProvider } from '@shinuchi/providers';
import { getState, setState } from './db.js';

export interface Alert {
  kind: string;
  key: string;
  at: string;
  message: string;
  /** Dismissed in Subscribers: hidden, and kept so the same notice isn't raised again that day. */
  dismissed?: boolean;
}

const MAX = 20;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function mergeAlerts(list: Alert[], alert: Alert, now: number): Alert[] {
  const kept = list.filter(
    (a) => !(a.kind === alert.kind && a.key === alert.key) && now - Date.parse(a.at) < MAX_AGE_MS,
  );
  return [alert, ...kept].slice(0, MAX);
}

export async function readAlerts(db: D1Database): Promise<Alert[]> {
  const raw = await getState(db, 'alerts');
  try {
    const list = raw === null ? [] : (JSON.parse(raw) as unknown);
    return Array.isArray(list) ? (list as Alert[]) : [];
  } catch {
    return [];
  }
}

/** The notices the writer still sees. */
export const visibleAlerts = (list: Alert[]): Alert[] => list.filter((a) => a.dismissed !== true);

/**
 * Marks notices dismissed, every one or those of the given kind and key; two D1 calls. Returns the
 * notices still shown.
 */
export async function dismissAlerts(
  db: D1Database,
  which: 'all' | { kind: string; key: string },
  at: string,
): Promise<Alert[]> {
  const list = await readAlerts(db);
  const next = list.map((a) =>
    which === 'all' || (a.kind === which.kind && a.key === which.key)
      ? { ...a, dismissed: true }
      : a,
  );
  if (next.some((a, i) => a.dismissed !== list[i]?.dismissed))
    await setState(db, 'alerts', JSON.stringify(next), at);
  return visibleAlerts(next);
}

/**
 * Removes the notices whose cause has gone; one D1 read, and a write only when one was there.
 * Returns whether it removed any.
 */
export async function clearAlerts(
  db: D1Database,
  gone: { kind: string; key: string }[],
  at: string,
): Promise<boolean> {
  const list = await readAlerts(db);
  const next = list.filter((a) => !gone.some((g) => g.kind === a.kind && g.key === a.key));
  if (next.length === list.length) return false;
  await setState(db, 'alerts', JSON.stringify(next), at);
  return true;
}

/**
 * Stores the notice; two D1 calls. Returns false, having written nothing, when the same notice was
 * already raised today, so a condition that holds on every 15-minute run writes once a day.
 */
export async function raiseAlert(db: D1Database, alert: Alert): Promise<boolean> {
  const list = await readAlerts(db);
  const today = alert.at.slice(0, 10);
  if (list.some((a) => a.kind === alert.kind && a.key === alert.key && a.at.slice(0, 10) === today))
    return false;
  await setState(
    db,
    'alerts',
    JSON.stringify(mergeAlerts(list, alert, Date.parse(alert.at))),
    alert.at,
  );
  return true;
}

export interface NotifyContext {
  db: D1Database;
  provider: EmailProvider | null;
  site: { title: string; url: string; contactEmail: string };
  testTo: string;
}

/** Raises a notice and, when it is new today and Resend can send it, emails it. */
export async function notify(ctx: NotifyContext, alert: Alert): Promise<void> {
  if (!(await raiseAlert(ctx.db, alert))) return;
  const to = ctx.site.contactEmail || ctx.testTo;
  if (to === '' || ctx.provider?.sendTransactional === undefined) return;
  const first = /^.*?[.!?](?=\s|$)/.exec(alert.message)?.[0] ?? alert.message;
  const text = `${alert.message}\n\nSee every notice under Subscribers in ${ctx.site.url}/admin/.\n`;
  try {
    await ctx.provider.sendTransactional({
      to,
      subject: `[${ctx.site.title}] ${first}`,
      text,
      html: `<p>${escape(alert.message)}</p>\n<p>See every notice under Subscribers in <a href="${escape(`${ctx.site.url}/admin/`)}">${escape(`${ctx.site.url}/admin/`)}</a>.</p>\n`,
      idempotencyKey: `alert:${alert.kind}:${alert.key}:${alert.at.slice(0, 10)}`,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        route: 'dispatcher',
        step: 'alert-email',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const PROVIDER_NAMES: Record<string, string> = { resend: 'Resend', kit: 'Kit' };
export const SECRET_NAMES: Record<string, string> = {
  resend: 'RESEND_API_KEY',
  kit: 'KIT_API_KEY',
};

export const MESSAGES = {
  schedule_hook_missing:
    "A scheduled update is due, such as a post going live or an event ending, but the site can't rebuild by itself: it has no GitHub App of its own and no DEPLOY_HOOK_URL. Press Connect GitHub (Get started in the editor), or rebuild the site by hand.",
  schedule_app_failed:
    "A scheduled update is due, such as a post going live or an event ending, but GitHub refused the site's rebuild. Check that the site's GitHub App is still installed on its repository (GitHub → Settings → Applications), or rebuild the site by hand.",
  needs_attention: (title: string, provider: string) =>
    `The newsletter for "${title}" may or may not have gone out, because ${provider} didn't answer. It won't be retried, so nobody gets it twice. Check ${provider}'s dashboard, and if it wasn't sent, send it from there.`,
  send_failed: (title: string, error: string, provider: string) =>
    `The newsletter for "${title}" failed 3 times, so the site won't try again. ${provider} said: ${error}. Once that's fixed, send it from ${provider}'s dashboard. Saving the post again, or changing its time, won't send it.`,
  provider_auth: (provider: string, secret: string) =>
    `${provider} refused the API key. Check the ${secret} secret in Cloudflare, or connect again in Get started.`,
  provider_refused: (provider: string, error: string) =>
    `${provider} refused a request: ${error}. The site tries again on its next run.`,
  held_no_address:
    'Newsletters are on hold because the postal address is empty. Add it under Site settings → Site.',
  held_no_key: (secret: string) =>
    `Newsletters are on hold because the ${secret} secret is missing.`,
  held_removals: (provider: string) =>
    `Newsletters are on hold until ${provider} removes everyone who left your list. The site tries again every 15 minutes.`,
  held_switch: (provider: string) =>
    `Newsletters are on hold until your subscribers have moved to ${provider}. Open Subscribers and press Move subscribers.`,
  contact_limit: (n: number, provider: string, limit: number) =>
    `Your list has ${n.toLocaleString('en')} contacts, 90% of ${provider}'s free limit of ${limit.toLocaleString('en')}. Plan the next step: ${provider === 'Kit' ? '' : "Kit's free plan, or "}a paid plan at ${provider}.`,
  kit_webhooks_unavailable:
    "Kit's plan doesn't include webhooks, so changes made at Kit reach the site once a day.",
  removal_refused: (provider: string, ref: string) =>
    `${provider} refused to remove someone who left your list. Delete contact ${ref} in ${provider}'s dashboard.`,
} as const;
