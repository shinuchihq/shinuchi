// Webhook upkeep (Worker and newsletter tab, Resend adapter and Kit adapter: Webhooks). The Worker
// keeps each provider's webhook pointing at the site. Get started makes it (CP-0004), and the daily
// work re-makes it when the site's address changes, removing the older one. Both go through here,
// so the address rule, the stored shape and the steps are the same.
import { setState } from './db.js';
import type { Bundle } from './newsletter.js';

/** A webhook the Worker made at the provider, as stored in `state`. */
export interface StoredWebhook {
  id?: string;
  url?: string;
  /** The signing secret, which Kit shows only when the endpoint is made. */
  secret?: string;
  /** Kit: the plan has no webhooks; asked again after a month. */
  unavailable?: boolean;
  at?: string;
}

/** The stored webhook, or an empty one when nothing is stored or it isn't JSON. */
export function readWebhook(raw: string | null | undefined): StoredWebhook {
  if (raw === null || raw === undefined) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/**
 * Where the provider's webhook points: the site's address. Until the site has one, which the
 * template's example.com means, it is the request's origin when there is a request, else nowhere.
 */
export function webhookUrl(
  bundle: Bundle,
  provider: 'resend' | 'kit',
  origin?: string,
): string | null {
  const site = bundle.settings.site.url;
  const base = new URL(site).hostname === 'example.com' ? (origin ?? null) : site;
  return base === null ? null : `${base}/api/hooks/${provider}`;
}

/**
 * Points the provider's webhook at `url`: nothing when the stored one already does; otherwise makes
 * a new one, removes the older one and stores the new. Returns whether it made one. Errors from
 * making it are the caller's to report; a failed removal is left, since the old one is harmless.
 */
export async function pointWebhook(options: {
  db: D1Database;
  key: string;
  stored: StoredWebhook;
  url: string;
  at: string;
  make: (url: string) => Promise<{ id: string; url: string; secret: string }>;
  remove: (id: string) => Promise<void>;
}): Promise<boolean> {
  const { stored } = options;
  if (stored.url === options.url && stored.unavailable !== true) return false;
  const made = await options.make(options.url);
  if (stored.id !== undefined && stored.id !== '' && stored.id !== made.id)
    await options.remove(stored.id).catch(() => undefined);
  await setState(options.db, options.key, JSON.stringify(made), options.at);
  return true;
}
