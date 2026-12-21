// The subscriber ledger (§12.1, §12.2; Worker and newsletter tab, Database: Counters). Every change
// to a subscriber's status goes through here, with its consent event and the counters that must
// equal the rows: status:<status> and active_provider:<provider>. A request reads a row, then writes
// a batch; another request can change the row in between, as a double-clicked button or a webhook
// delivered twice does. So every statement here runs only while the row still is as it was read,
// and the batch that comes second changes nothing. That costs no extra D1 call.
import { SQL } from './db.js';
import { leaveBehind, synced } from './removals.js';

export type Status = 'pending' | 'active' | 'unsubscribed' | 'bounced' | 'complained' | 'erased';

export interface Consent {
  type: string;
  noticeVersion: string | null;
  evidence: string;
  at: string;
  /** The row the event belongs to, when not the one that changes: an erasure merged into its erased form. */
  subscriberId?: string;
}

export interface Change {
  /** The row that changes. */
  id: string;
  /** The status the row was read with, or null for a row this change creates. */
  from: Status | null;
  /** The status the row ends in, or null when the row goes, merged into its erased form. */
  to: Status | null;
  /**
   * The row's own statements. For a row that exists, each must itself apply only while the row has
   * status `from`, and they run last. For a new row, the insert, which runs first.
   */
  write: D1PreparedStatement[];
  consent: Consent;
  /** The row's provider: its active_provider counter falls when `from` is active, rises when `to` is. */
  provider: string | null;
}

export interface Planned {
  statements: D1PreparedStatement[];
  /** Whether this request's change took, from the batch's results. */
  won: (results: readonly D1Result[]) => boolean;
}

/** One subscriber's change of status, for a batch of its own or a larger one. */
export function change(db: D1Database, c: Change): Planned {
  const creating = c.from === null;
  // A new row is guarded on existing in its new status, after its insert; any other on still being
  // in the status it was read with, before its own write.
  const guard = creating ? c.to : c.from;
  if (guard === null) throw new Error('A change needs a status to guard on');
  const count = (name: string, n: number) => db.prepare(SQL.ledgerCount).bind(name, n, c.id, guard);
  const countProvider = (n: number) =>
    db.prepare(SQL.ledgerCountUpsert).bind(`active_provider:${c.provider ?? ''}`, n, c.id, guard);
  const { consent } = c;
  const bookkeeping = [
    db
      .prepare(SQL.ledgerConsent)
      .bind(
        consent.subscriberId ?? c.id,
        consent.type,
        consent.noticeVersion,
        consent.evidence,
        consent.at,
        c.id,
        guard,
      ),
    ...(c.from === null ? [] : [count(`status:${c.from}`, -1)]),
    ...(c.to === null ? [] : [count(`status:${c.to}`, 1)]),
    ...(c.provider !== null && c.from === 'active' ? [countProvider(-1)] : []),
    ...(c.provider !== null && c.to === 'active' ? [countProvider(1)] : []),
  ];
  const statements = creating ? [...c.write, ...bookkeeping] : [...bookkeeping, ...c.write];
  const writeAt = creating ? 0 : statements.length - 1;
  return {
    statements,
    won: (results) => (results[writeAt]?.meta.changes ?? 0) > 0,
  };
}

/**
 * An import page: new rows inserted and pending rows activated, then their 'imported' events and
 * counts, worked out from the rows the batch really changed. A row a racing confirm activated, a
 * racing sign-up added, or another copy of the page credited first isn't one of them, so it gets no
 * event and no count.
 */
export function imported(
  db: D1Database,
  rows: {
    added: { id: string; email: string }[];
    activated: string[];
    file: string;
    provider: string;
    at: string;
  },
): D1PreparedStatement[] {
  const { added, activated, file, provider, at } = rows;
  const ids = JSON.stringify([...added.map((r) => r.id), ...activated]);
  return [
    db.prepare(SQL.importInsert).bind(JSON.stringify(added), file, provider, at),
    db.prepare(SQL.importActivate).bind(JSON.stringify(activated), provider, at, file),
    // The counts first: the 'imported' events then mark these rows as credited (SQL.importConsent).
    db.prepare(SQL.importCountActive).bind(ids, file, at),
    db.prepare(SQL.importCountPending).bind(ids, file, at),
    db.prepare(SQL.importCountProvider).bind(ids, file, at, provider),
    db.prepare(SQL.importConsent).bind(ids, file, at),
  ];
}

/**
 * Whether a confirmation made at `at` (milliseconds) answers the row's current request, which began
 * at `askedAt`. A link or a provider event from before the reader last left doesn't (§12.2). Both
 * link expiries and Kit's event times are whole seconds.
 */
export function answers(askedAt: string | null, at: number): boolean {
  return askedAt === null || Math.floor(at / 1000) >= Math.floor(Date.parse(askedAt) / 1000);
}

/**
 * An active row moved to another provider, by the switch or the sync of unsynced rows: its counters
 * move with it, once, and the contact it held at the old provider is remembered (CP-0017).
 */
export function moved(
  db: D1Database,
  row: { id: string; from: string | null; to: string; ref: string | null; at: string },
): D1PreparedStatement[] {
  const { id, to, ref, at } = row;
  const write = [
    db.prepare(SQL.syncSet).bind(id, to, ref),
    ...(ref === null ? [] : synced(db, { id, provider: to, ref }, at)),
  ];
  if (row.from === row.to) return write;
  const move = (name: string, n: number) =>
    db.prepare(SQL.ledgerMoveCount).bind(name, n, row.id, row.from ?? '');
  return [
    ...(row.from === null
      ? []
      : [leaveBehind(db, { id, provider: row.from }, at), move(`active_provider:${row.from}`, -1)]),
    move(`active_provider:${row.to}`, 1),
    ...write,
  ];
}

/**
 * The daily prune of rows unconfirmed for 7 days, counted from their latest request (§12.2). A row
 * that left before, and came back without confirming, returns to the state its last withdrawal,
 * bounce or complaint names, keeping its history (CP-0012); any other is deleted with its events.
 * ?1 is the cutoff, ?2 now.
 */
export function prune(db: D1Database, cutoff: string, now: string): D1PreparedStatement[] {
  const back = (type: string, status: Status) =>
    db.prepare(SQL.pruneReturnCount).bind(cutoff, type, `status:${status}`);
  return [
    back('withdrawn', 'unsubscribed'),
    back('bounced', 'bounced'),
    back('complained', 'complained'),
    db.prepare(SQL.pruneReturnPending).bind(cutoff),
    db.prepare(SQL.pruneReturn).bind(cutoff, now),
    db.prepare(SQL.prunePendingCounter).bind(cutoff),
    db.prepare(SQL.prunePendingConsent).bind(cutoff),
    db.prepare(SQL.prunePending).bind(cutoff),
  ];
}
