// Contacts to remove from a provider (§12.6, §12.7; Worker and newsletter tab, Removing contacts).
// Whoever leaves must stop being deliverable, even when the provider is down at that moment, so the
// removal is queued in `state` by the same batch that ends the row, and stays until the provider
// takes it. It names the provider and its contact id, never an address. A switch of provider leaves
// each moved reader's old contact in place, so the site remembers it (`kept`) until the reader leaves,
// when it is queued for removal like the current one (CP-0017).
import { SQL } from './db.js';
import type { Status } from './ledger.js';

export interface Removal {
  /** The subscriber row the contact belonged to. */
  id: string;
  provider: string;
  /** The provider's contact id. */
  ref: string;
  reason: 'unsubscribed' | 'erased';
}

const removalKey = (provider: string, ref: string) => `removal:${provider}:${ref}`;

/** The first key of a provider's removals, and the first key past them (`;` follows `:`). */
export const removalRange = (provider: string) =>
  [`removal:${provider}:`, `removal:${provider};`] as const;

/**
 * For the batch that ends a row, before the row's own write: queues the removal of whatever contact
 * the row holds then, and of each one a switch left behind. `reportedBy` is a provider that said the
 * reader left, which needs no telling.
 */
export function queueRemoval(
  db: D1Database,
  row: { id: string; from: Status },
  reason: Removal['reason'],
  at: string,
  reportedBy = '',
): D1PreparedStatement[] {
  return [
    db.prepare(SQL.removalQueue).bind(row.id, row.from, reason, at, reportedBy),
    ...queueKept(db, row, reason, at, reportedBy),
  ];
}

/** The contacts a switch left behind, queued for removal and forgotten, as `queueRemoval` does. */
export function queueKept(
  db: D1Database,
  row: { id: string; from: Status },
  reason: Removal['reason'],
  at: string,
  reportedBy = '',
): D1PreparedStatement[] {
  return [
    db.prepare(SQL.keptQueue).bind(row.id, row.from, reason, at, reportedBy),
    db.prepare(SQL.keptClear).bind(row.id, row.from),
  ];
}

/**
 * For the batch that moves an active row away from `provider`, before its own write: the contact it
 * holds there stays, so it is remembered until the reader leaves or is moved back.
 */
export function leaveBehind(
  db: D1Database,
  row: { id: string; provider: string },
  at: string,
): D1PreparedStatement {
  return db.prepare(SQL.keptRemember).bind(row.id, row.provider, at);
}

/** A removal at another provider whose row is active again: remembered rather than carried out. */
export function keepAgain(db: D1Database, r: Removal, at: string): D1PreparedStatement[] {
  return [
    db.prepare(SQL.keptBack).bind(removalKey(r.provider, r.ref), r.id, r.provider, r.ref, at),
    db.prepare(SQL.removalDropIfActive).bind(removalKey(r.provider, r.ref), r.id),
  ];
}

/**
 * For the batch that stores a contact just synced: if the row left while the provider was being
 * called, the contact is queued for removal; if it is active, an older removal of it is dropped, and
 * the contact is the row's own, not one a switch left behind.
 */
export function synced(
  db: D1Database,
  contact: { id: string; provider: string; ref: string },
  at: string,
): D1PreparedStatement[] {
  const { id, provider, ref } = contact;
  const key = removalKey(provider, ref);
  return [
    db.prepare(SQL.removalQueueIfLeft).bind(key, id, provider, ref, at),
    db.prepare(SQL.removalCancel).bind(key, id),
    db.prepare(SQL.keptForget).bind(id, provider),
  ];
}

/** The statements once the provider has taken a removal. */
export function removed(db: D1Database, r: Removal): D1PreparedStatement[] {
  return [
    db.prepare(SQL.stateDelete).bind(removalKey(r.provider, r.ref)),
    db.prepare(SQL.removalResync).bind(r.id, r.provider, r.ref),
  ];
}
