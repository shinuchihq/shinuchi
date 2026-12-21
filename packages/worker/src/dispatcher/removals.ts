// The dispatcher's step 1a (Worker and newsletter tab, The dispatcher): waiting removals, before
// anything is sent, so a contact that failed to go earlier is tried again first. While one still
// waits, the provider's issues are held (§12.5, CP-0016).
import { ProviderError } from '@shinuchi/providers';
import { MESSAGES, notify, PROVIDER_NAMES, SECRET_NAMES } from '../alerts.js';
import { COST } from '../budget.js';
import type { Context } from '../context.js';
import { SQL } from '../db.js';
import { iso } from '../newsletter.js';
import { keepAgain, removed, type Removal } from '../removals.js';
import { notifyContext } from './sends.js';

/** A waiting removal as `removalsDue` reads it, with its row's status now. */
export interface WaitingRemoval {
  key: string;
  value: string;
  /** The row's status now, or null when it is gone. */
  status: string | null;
  /** The row's provider now. */
  row_provider?: string | null;
}

/**
 * Tries the waiting removals the run read, at most 10; returns how many the providers took. The step
 * must leave the run room to send: a provider that fails for a reason a second contact would share
 * (a timeout, a rate limit, a refused key) is left for the next run, and one notice goes a run.
 */
export async function pendingRemovals(ctx: Context, waiting: WaitingRemoval[]): Promise<number> {
  if (!ctx.budget.allows(COST.removal)) return 0;
  const db = ctx.env.DB;
  const at = iso(ctx.now());
  const writes: D1PreparedStatement[] = [];
  let notice: { kind: string; key: string; message: string } | undefined;
  const stopped = new Set<string>();
  let done = 0;
  for (const row of waiting) {
    const removal = JSON.parse(row.value) as Removal;
    // Subscribed again since, so nothing is removed: at the same provider the contact is wanted,
    // and removing one left at another would send a webhook that ends the new consent. That one is
    // remembered again, for when the reader leaves (CP-0017). Both only while the row stays active.
    if (row.status === 'active') {
      writes.push(
        ...(row.row_provider === removal.provider
          ? [db.prepare(SQL.removalDropIfActive).bind(row.key, removal.id)]
          : keepAgain(db, removal, at)),
      );
      continue;
    }
    // Left for the next run, keeping its place, so it is tried before the one that failed.
    if (stopped.has(removal.provider)) continue;
    const later = db.prepare(SQL.removalLater).bind(row.key, at);
    const adapter = ctx.adapterFor(removal.provider);
    // Without the provider's key it can't be tried: it goes to the back of the line.
    if (adapter === null) {
      writes.push(later);
      continue;
    }
    if (!ctx.budget.allows(COST.removal)) break;
    try {
      await adapter.removeContact(removal.ref, removal.reason);
      writes.push(...removed(db, removal));
      done += 1;
    } catch (error) {
      let outcome = later;
      console.error(
        JSON.stringify({
          route: 'dispatcher',
          step: 'removeContact',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      const name = PROVIDER_NAMES[removal.provider] ?? removal.provider;
      const status = error instanceof ProviderError ? error.status : undefined;
      if (!(error instanceof ProviderError && error.definite) || status === 429) {
        // A timeout or a rate limit heals by itself.
        stopped.add(removal.provider);
      } else if (status === 401 || status === 403) {
        stopped.add(removal.provider);
        // Only a 401 means a bad key; a 403 says why in the provider's own words (CP-0018 A10).
        notice ??=
          status === 401
            ? {
                kind: 'provider_auth',
                key: removal.provider,
                message: MESSAGES.provider_auth(name, SECRET_NAMES[removal.provider] ?? ''),
              }
            : {
                kind: 'provider_refused',
                key: removal.provider,
                message: MESSAGES.provider_refused(
                  name,
                  error instanceof Error ? error.message : String(error),
                ),
              };
      } else {
        // This contact only: it no longer holds issues, or one broken contact would stop them for
        // ever. The writer is asked to delete it, after which the removal succeeds.
        outcome = db.prepare(SQL.removalRefused).bind(row.key, at);
        notice ??= {
          kind: 'removal_refused',
          key: row.key,
          message: MESSAGES.removal_refused(name, removal.ref),
        };
      }
      writes.push(outcome);
    }
  }
  if (writes.length > 0) await db.batch(writes);
  if (notice !== undefined && ctx.budget.allows(COST.notice))
    await notify(notifyContext(ctx), { ...notice, at });
  return done;
}
