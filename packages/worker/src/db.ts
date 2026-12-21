// Every SQL statement the Worker runs, by name, with bound parameters only (Worker and newsletter
// tab, Database: Statement rules). Later milestones add the subscriber and send statements.

/**
 * When the current request of a `subscribers` row began: its first 'requested' event since it last
 * left. A confirmation counts only if it is no older (§12.2).
 */
const ASKED_AT =
  "(SELECT MIN(r.at) FROM consent_events r WHERE r.subscriber_id = subscribers.id AND r.type = 'requested' AND r.id > COALESCE((SELECT MAX(d.id) FROM consent_events d WHERE d.subscriber_id = subscribers.id AND d.type IN ('withdrawn', 'bounced', 'complained')), 0))";

/**
 * Whether a contact waits to be removed from the provider whose `state` keys lie from parameter
 * `low` to `high` (removalRange), and the provider hasn't refused that contact for good (CP-0016).
 */
const removalWaits = (low: string, high: string) =>
  `EXISTS (SELECT 1 FROM state WHERE key >= ${low} AND key < ${high} AND value ->> 'refused' IS NULL)`;

/**
 * Whether active readers are still counted at a provider other than the one named by the counter
 * `name` parameter, the one that sends (CP-0017): a switch is unfinished.
 */
const readersToMove = (name: string) =>
  `EXISTS (SELECT 1 FROM counters WHERE name >= 'active_provider:' AND name < 'active_provider;' AND name <> ${name} AND value > 0)`;

/**
 * The rows an import batch changed (?1 its ids, ?2 the file, ?3 now): among its ids, those now
 * sourced from this file at this time and not yet credited for it. A row that a racing confirm
 * activated, or a racing sign-up added, isn't one. Nor is a row that another copy of the same page,
 * at the same millisecond, activated and credited first: that copy's 'imported' event marks it
 * (§12.6, §13.3). So each gets no 'imported' event and no count.
 */
const CREDITED =
  "id IN (SELECT value FROM json_each(?1)) AND source = 'import:' || ?2 AND updated_at = ?3 AND NOT EXISTS (SELECT 1 FROM consent_events e WHERE e.subscriber_id = subscribers.id AND e.type = 'imported' AND e.at = ?3 AND e.evidence ->> 'file' = ?2)";

export const SQL = {
  stateGet: 'SELECT value, updated_at FROM state WHERE key = ?1',
  stateInsertOnce:
    'INSERT INTO state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING',
  stateSet:
    'INSERT INTO state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  /** ?1 the lock's expiry, 60 seconds ahead; ?2 now. No row back: another run holds the lock. */
  lockTake:
    "INSERT INTO state (key, value, updated_at) VALUES ('dispatch.lock', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE state.value < ?2 RETURNING key",
  /** Releases the lock by setting its expiry to now (?1). */
  lockRelease: "UPDATE state SET value = ?1, updated_at = ?1 WHERE key = 'dispatch.lock'",
  /** ?1 now; ?2 a minute ago. A row back: this ping may start a run. */
  pingGate:
    "INSERT INTO state (key, value, updated_at) VALUES ('dispatch.ping', ?1, ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE state.value <= ?2 RETURNING key",
  // Subscribers (Worker and newsletter tab, Subscribe, confirm and unsubscribe).
  subscriberByEmail:
    'SELECT id, status, confirm_sent_at, provider, provider_ref FROM subscribers WHERE email = ?1',
  subscriberById:
    'SELECT id, email, status, provider, provider_ref, confirmed_at FROM subscribers WHERE id = ?1',
  subscriberForConfirm: `SELECT id, email, status, ${ASKED_AT} AS asked_at FROM subscribers WHERE id = ?1`,
  /** Nothing when a racing sign-up of the same address got there first. */
  subscriberInsert:
    "INSERT INTO subscribers (id, email, status, source, created_at, updated_at) VALUES (?1, ?2, 'pending', ?3, ?4, ?4) ON CONFLICT(email) DO NOTHING",
  /** ?4 the status the row was read with, so a raced change is not repeated. */
  subscriberRepend:
    "UPDATE subscribers SET status = 'pending', source = ?2, confirm_sent_at = NULL, updated_at = ?3 WHERE id = ?1 AND status = ?4",
  subscriberConfirmSent: 'UPDATE subscribers SET confirm_sent_at = ?2 WHERE id = ?1',
  /** A ref left from an earlier subscription goes, so the contact is synced anew. */
  subscriberConfirm:
    "UPDATE subscribers SET status = 'active', confirmed_at = ?2, ended_at = NULL, provider = ?3, provider_ref = NULL, updated_at = ?2 WHERE id = ?1 AND status = 'pending'",
  subscriberUnsubscribe:
    "UPDATE subscribers SET status = 'unsubscribed', ended_at = ?2, updated_at = ?2 WHERE id = ?1 AND status IN ('active', 'pending')",
  subscriberProviderRef: 'UPDATE subscribers SET provider_ref = ?2 WHERE id = ?1',
  // Provider events (The dispatcher: webhook and reconcile events).
  /**
   * Followed by `(?1, ?2, …)`, one placeholder per address, at most 100. `removing`: the row's
   * contact still waits to be removed from its provider.
   */
  subscribersByEmails: `SELECT id, email, status, provider, provider_ref, ${ASKED_AT} AS asked_at, EXISTS (SELECT 1 FROM state WHERE key = 'removal:' || subscribers.provider || ':' || subscribers.provider_ref) AS removing FROM subscribers WHERE email IN`,
  /** ?4 the provider's contact id, when the event carries one. */
  eventConfirm:
    "UPDATE subscribers SET status = 'active', confirmed_at = ?2, ended_at = NULL, provider = ?3, provider_ref = COALESCE(?4, provider_ref), updated_at = ?2 WHERE id = ?1 AND status = 'pending'",
  /** ?2 the new status; ?4 the status the row was read with, so a raced change is not repeated. */
  eventEnd:
    'UPDATE subscribers SET status = ?2, ended_at = ?3, updated_at = ?3 WHERE id = ?1 AND status = ?4',
  consentInsert:
    'INSERT INTO consent_events (subscriber_id, type, notice_version, evidence, at) VALUES (?1, ?2, ?3, ?4, ?5)',
  // The ledger (ledger.ts): each runs only while row ?6 / ?3 still has status ?7 / ?4.
  ledgerConsent:
    'INSERT INTO consent_events (subscriber_id, type, notice_version, evidence, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM subscribers WHERE id = ?6 AND status = ?7)',
  ledgerCount:
    'UPDATE counters SET value = value + ?2 WHERE name = ?1 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?3 AND status = ?4)',
  ledgerCountUpsert:
    'INSERT INTO counters (name, value) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM subscribers WHERE id = ?3 AND status = ?4) ON CONFLICT(name) DO UPDATE SET value = value + excluded.value',
  /** ?4 the provider the active row was read with, '' for none. */
  ledgerMoveCount:
    "INSERT INTO counters (name, value) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM subscribers WHERE id = ?3 AND status = 'active' AND IFNULL(provider, '') = ?4) ON CONFLICT(name) DO UPDATE SET value = value + excluded.value",
  /** Status counters, in the same batch as every status change. */
  counterAdd: 'UPDATE counters SET value = value + ?2 WHERE name = ?1',
  counterGet: 'SELECT value FROM counters WHERE name = ?1',
  /** ?1 `confirmations:<date>`; ?2 the day's cap. A row back: this send has a place under it. */
  confirmationTake:
    'INSERT INTO counters (name, value) VALUES (?1, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 WHERE value < ?2 RETURNING value',
  confirmationRelease: 'UPDATE counters SET value = value - 1 WHERE name = ?1 AND value > 0',
  // Contacts to remove from a provider (removals.ts): `state` keys `removal:<provider>:<ref>`.
  /**
   * For the batch that ends row ?1, read with status ?2: queues the removal of the contact it holds,
   * unless provider ?5 holds it and reported the leaving itself. ?3 the reason, ?4 now.
   */
  removalQueue:
    "INSERT INTO state (key, value, updated_at) SELECT 'removal:' || provider || ':' || provider_ref, json_object('id', id, 'provider', provider, 'ref', provider_ref, 'reason', ?3), ?4 FROM subscribers WHERE id = ?1 AND status = ?2 AND provider IS NOT NULL AND provider_ref IS NOT NULL AND provider <> ?5 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  /** ?1 the key; ?2 the row, ?3 the provider and ?4 the ref just synced; ?5 now. Only if it left. */
  removalQueueIfLeft:
    "INSERT INTO state (key, value, updated_at) SELECT ?1, json_object('id', ?2, 'provider', ?3, 'ref', ?4, 'reason', CASE WHEN EXISTS (SELECT 1 FROM subscribers WHERE id = ?2 AND status <> 'erased') THEN 'unsubscribed' ELSE 'erased' END), ?5 WHERE NOT EXISTS (SELECT 1 FROM subscribers WHERE id = ?2 AND status = 'active') ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  /** A contact synced for active row ?2 is wanted again. */
  removalCancel:
    "DELETE FROM state WHERE key = ?1 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?2 AND status = 'active')",
  /**
   * Ten waiting removals, each with its row's status and provider now. Those not refused come first,
   * since they hold issues; among each the sending provider's, whose range is ?1 to ?2, so a line of
   * old ones can't keep them from being tried; then the longest untried.
   */
  removalsDue:
    "SELECT state.key AS key, state.value AS value, subscribers.status AS status, subscribers.provider AS row_provider FROM state LEFT JOIN subscribers ON subscribers.id = state.value ->> 'id' WHERE state.key >= 'removal:' AND state.key < 'removal;' ORDER BY state.value ->> 'refused' IS NOT NULL, NOT (state.key >= ?1 AND state.key < ?2), state.updated_at LIMIT 10",
  // Contacts a switch left at the provider moved away from (removals.ts, CP-0017): `state` keys
  // `kept:<row>:<provider>` holding `{ provider, ref }`, no address.
  /** Row ?1 moves away from provider ?2: its contact there is remembered. ?3 now. */
  keptRemember:
    "INSERT INTO state (key, value, updated_at) SELECT 'kept:' || id || ':' || provider, json_object('provider', provider, 'ref', provider_ref), ?3 FROM subscribers WHERE id = ?1 AND status = 'active' AND provider = ?2 AND provider_ref IS NOT NULL ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  /** A contact synced for active row ?1 at provider ?2 is the row's own again. */
  keptForget:
    "DELETE FROM state WHERE key = 'kept:' || ?1 || ':' || ?2 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?1 AND status = 'active')",
  /**
   * For the batch that ends row ?1, read with status ?2: queues the removal of each contact it left
   * behind, except at provider ?5, which reported the leaving itself. ?3 the reason, ?4 now.
   */
  keptQueue:
    "INSERT INTO state (key, value, updated_at) SELECT 'removal:' || (k.value ->> 'provider') || ':' || (k.value ->> 'ref'), json_object('id', ?1, 'provider', k.value ->> 'provider', 'ref', k.value ->> 'ref', 'reason', ?3), ?4 FROM state k WHERE k.key >= 'kept:' || ?1 || ':' AND k.key < 'kept:' || ?1 || ';' AND (k.value ->> 'provider') <> ?5 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?1 AND status = ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  /** Whatever was queued is no longer remembered. ?2 the status the row was read with. */
  keptClear:
    "DELETE FROM state WHERE key >= 'kept:' || ?1 || ':' AND key < 'kept:' || ?1 || ';' AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?1 AND status = ?2)",
  /** A removal at another provider whose row is active again is remembered instead. ?5 now. */
  keptBack:
    "INSERT INTO state (key, value, updated_at) SELECT 'kept:' || ?2 || ':' || ?3, json_object('provider', ?3, 'ref', ?4), ?5 WHERE EXISTS (SELECT 1 FROM subscribers WHERE id = ?2 AND status = 'active') ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  /** The removal ?1 is dropped, unless row ?2 left again since it was read as active. */
  removalDropIfActive:
    "DELETE FROM state WHERE key = ?1 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?2 AND status = 'active')",
  /** A row confirmed again while its contact was being removed is synced anew. */
  removalResync:
    "UPDATE subscribers SET provider_ref = NULL WHERE id = ?1 AND status = 'active' AND provider = ?2 AND provider_ref = ?3",
  removalLater: 'UPDATE state SET updated_at = ?2 WHERE key = ?1',
  /** The provider refused this contact for good, so it stops holding issues. */
  removalRefused:
    "UPDATE state SET value = json_set(value, '$.refused', 1), updated_at = ?2 WHERE key = ?1",
  /** The same two holds for one provider: its removals, range ?1 to ?2, and readers to move from ?3. */
  issueHolds: `SELECT ${removalWaits('?1', '?2')} AS waiting, ${readersToMove('?3')} AS moving`,
  rateCount:
    'INSERT INTO rate_buckets (bucket, count, expires_at) VALUES (?1, 1, ?2) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count',
  stateDelete: 'DELETE FROM state WHERE key = ?1',
  /** ?4 the value the row was read with: no change back means another run wrote it first. */
  stateSwap: 'UPDATE state SET value = ?2, updated_at = ?3 WHERE key = ?1 AND value = ?4',
  /** Active Resend subscribers to copy into a newly connected account, by the sync (§12.6). */
  resyncResend:
    "UPDATE subscribers SET provider_ref = NULL WHERE status = 'active' AND provider = 'resend' AND provider_ref IS NOT NULL",
  /** Followed by `(?1, ?2, …)`. */
  stateMany: 'SELECT key, value FROM state WHERE key IN',
  // Sends (The dispatcher, steps 2 to 5).
  /** ?1 thirty minutes ago: claims left by a run that died mid-send. */
  sendsStale:
    "SELECT key, kind, post_id, provider, provider_ref FROM sends WHERE status = 'claimed' AND claimed_at < ?1",
  /** ?1 a JSON array of keys: a week's outbox can hold more than D1's 100 parameters. */
  sendsByKeys:
    'SELECT key, status, attempts, claimed_at FROM sends WHERE key IN (SELECT value FROM json_each(?1))',
  sendClaim:
    "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES (?1, ?2, ?3, 'claimed', 1, ?4, ?5) ON CONFLICT(key) DO NOTHING RETURNING key",
  /** A failed send is retried by claiming it again, 3 attempts in all. */
  sendReclaim:
    "UPDATE sends SET status = 'claimed', attempts = attempts + 1, claimed_at = ?2, provider = ?3 WHERE key = ?1 AND status = 'failed' AND attempts < 3 RETURNING key",
  /** ?3 the provider's recipient count, else the active_provider counter named by ?5. */
  sendSent:
    "UPDATE sends SET status = 'sent', provider_ref = COALESCE(?2, provider_ref), recipients = COALESCE(?3, (SELECT value FROM counters WHERE name = ?5)), sent_at = ?4, error = NULL WHERE key = ?1",
  sendFailed: "UPDATE sends SET status = 'failed', error = ?2 WHERE key = ?1 RETURNING attempts",
  sendNeedsAttention: "UPDATE sends SET status = 'needs_attention', error = ?2 WHERE key = ?1",
  /**
   * What holds the issues, in one read. `n`: those claimed since ?1, twenty-four hours ago, for the
   * limit of 2 a day. `waiting`: a removal from the sending provider, whose range is ?2 to ?3.
   * `moving`: readers still to move from another provider, the sending one's counter being ?4.
   */
  issuesGate: `SELECT (SELECT COUNT(*) FROM sends WHERE kind = 'issue' AND status != 'failed' AND claimed_at > ?1) AS n, ${removalWaits('?2', '?3')} AS waiting, ${readersToMove('?4')} AS moving`,
  // Queued confirmations and unsynced subscribers (steps 6 and 7).
  /** ?2 ten minutes ago, so a sign-up whose own request is still sending is left to it. */
  confirmQueue:
    "SELECT id, email FROM subscribers WHERE status = 'pending' AND confirm_sent_at IS NULL AND updated_at < ?2 ORDER BY created_at LIMIT ?1",
  /**
   * Ten active rows without a provider ref after the `sync.after` cursor, in id order, so rows the
   * provider refuses are passed over rather than tried first each run. Each row carries the cursor,
   * and an empty result one row of nulls, so the step knows it without a second read.
   */
  unsynced:
    "WITH c AS (SELECT COALESCE((SELECT value FROM state WHERE key = 'sync.after'), '') AS after) SELECT s.id, s.email, s.provider, c.after FROM c LEFT JOIN subscribers s ON s.status = 'active' AND s.provider_ref IS NULL AND s.id > c.after ORDER BY s.id LIMIT 10",
  // Daily work (step 8): ?1 seven days ago; the counter is lowered before the rows go. A pending
  // row's updated_at is when it last asked to subscribe, so 7 days unconfirmed counts from then.
  // CP-0012: a row unconfirmed for 7 days that left before goes back to the state its last ending
  // event names. ?1 the cutoff; pruneReturnCount ?2 the event type, ?3 the counter.
  pruneReturnCount:
    "UPDATE counters SET value = value + (SELECT COUNT(*) FROM subscribers s WHERE s.status = 'pending' AND s.updated_at < ?1 AND (SELECT type FROM consent_events e WHERE e.subscriber_id = s.id AND e.type IN ('withdrawn', 'bounced', 'complained') ORDER BY e.id DESC LIMIT 1) = ?2) WHERE name = ?3",
  pruneReturnPending:
    "UPDATE counters SET value = value - (SELECT COUNT(*) FROM subscribers s WHERE s.status = 'pending' AND s.updated_at < ?1 AND EXISTS (SELECT 1 FROM consent_events e WHERE e.subscriber_id = s.id AND e.type IN ('withdrawn', 'bounced', 'complained'))) WHERE name = 'status:pending'",
  /** ?2 now. */
  pruneReturn:
    "UPDATE subscribers AS s SET status = CASE (SELECT type FROM consent_events e WHERE e.subscriber_id = s.id AND e.type IN ('withdrawn', 'bounced', 'complained') ORDER BY e.id DESC LIMIT 1) WHEN 'withdrawn' THEN 'unsubscribed' WHEN 'bounced' THEN 'bounced' ELSE 'complained' END, updated_at = ?2 WHERE s.status = 'pending' AND s.updated_at < ?1 AND EXISTS (SELECT 1 FROM consent_events e WHERE e.subscriber_id = s.id AND e.type IN ('withdrawn', 'bounced', 'complained'))",
  prunePendingCounter:
    "UPDATE counters SET value = value - (SELECT COUNT(*) FROM subscribers WHERE status = 'pending' AND updated_at < ?1) WHERE name = 'status:pending'",
  prunePendingConsent:
    "DELETE FROM consent_events WHERE subscriber_id IN (SELECT id FROM subscribers WHERE status = 'pending' AND updated_at < ?1)",
  prunePending: "DELETE FROM subscribers WHERE status = 'pending' AND updated_at < ?1",
  pruneBuckets: 'DELETE FROM rate_buckets WHERE expires_at < ?1',
  /** ?1 `confirmations:<the day before yesterday>`: keeps two days. */
  pruneConfirmations: "DELETE FROM counters WHERE name LIKE 'confirmations:%' AND name < ?1",
  // Admin endpoints (Worker and newsletter tab, Admin endpoints).
  /** Active rows the provider doesn't hold yet, counted through subscribers_unsynced, at most 1,000. */
  waitingCount:
    "SELECT COUNT(*) AS n FROM (SELECT 1 FROM subscribers WHERE status = 'active' AND provider_ref IS NULL LIMIT 1000)",
  adminCounters:
    "SELECT name, value FROM counters WHERE name LIKE 'status:%' OR name LIKE 'active_provider:%'",
  exportPage:
    'SELECT id, email, status, source, created_at, confirmed_at, ended_at FROM subscribers WHERE id > ?1 ORDER BY id LIMIT 1000',
  exportConsent:
    'SELECT subscriber_id, type, at, notice_version FROM consent_events WHERE subscriber_id IN (SELECT id FROM subscribers WHERE id > ?1 ORDER BY id LIMIT 1000) ORDER BY subscriber_id, id',
  /**
   * Followed by `(?1, ?2, …)`: each address and its `erased:<sha256>` form. `left_as`: the last
   * event by which the row left, if it ever did.
   */
  importLookup:
    "SELECT id, email, status, (SELECT e.type FROM consent_events e WHERE e.subscriber_id = subscribers.id AND e.type IN ('withdrawn', 'bounced', 'complained') ORDER BY e.id DESC LIMIT 1) AS left_as FROM subscribers WHERE email IN",
  /** ?1 a JSON array of { id, email }; ?2 the file; ?3 the provider; ?4 now. */
  /** An address a racing sign-up added since the lookup is left alone. */
  importInsert:
    "INSERT INTO subscribers (id, email, status, source, provider, created_at, confirmed_at, updated_at) SELECT value ->> 'id', value ->> 'email', 'active', 'import:' || ?2, ?3, ?4, ?4, ?4 FROM json_each(?1) WHERE true ON CONFLICT(email) DO NOTHING RETURNING id",
  /** ?1 a JSON array of ids; ?2 the provider; ?3 now; ?4 the file. */
  importActivate:
    "UPDATE subscribers SET status = 'active', confirmed_at = ?3, provider = ?2, provider_ref = NULL, source = 'import:' || ?4, updated_at = ?3 WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'pending' RETURNING id",
  /** ?1 ids, ?2 the file, ?3 now. Runs before importConsent, which marks the rows it credits. */
  importCountActive: `UPDATE counters SET value = value + (SELECT COUNT(*) FROM subscribers WHERE ${CREDITED}) WHERE name = 'status:active'`,
  importCountPending: `UPDATE counters SET value = value - (SELECT COUNT(*) FROM subscribers WHERE ${CREDITED} AND created_at <> ?3) WHERE name = 'status:pending'`,
  /** ?4 the provider. */
  importCountProvider: `INSERT INTO counters (name, value) SELECT 'active_provider:' || ?4, (SELECT COUNT(*) FROM subscribers WHERE ${CREDITED}) WHERE true ON CONFLICT(name) DO UPDATE SET value = value + excluded.value`,
  /** ?1 a JSON array of ids; ?2 the file; ?3 now. */
  importConsent: `INSERT INTO consent_events (subscriber_id, type, notice_version, evidence, at) SELECT id, 'imported', NULL, json_object('file', ?2), ?3 FROM subscribers WHERE ${CREDITED}`,
  /** Both rows when someone erased before has subscribed again: the address's, then its erased form. */
  eraseLookup:
    "SELECT id, email, status, provider, provider_ref FROM subscribers WHERE email = ?1 OR email = ?2 ORDER BY status = 'erased'",
  /** ?1 the row that goes, ?2 the erased row that keeps its consent records. */
  /** ?3 the status the live row was read with. */
  eraseMerge:
    'UPDATE consent_events SET subscriber_id = ?2 WHERE subscriber_id = ?1 AND EXISTS (SELECT 1 FROM subscribers WHERE id = ?1 AND status = ?3)',
  eraseDelete: 'DELETE FROM subscribers WHERE id = ?1 AND status = ?2',
  /** ?2 the address's SHA-256; ?4 the status the row was read with. */
  eraseRow:
    "UPDATE subscribers SET email = 'erased:' || ?2, status = 'erased', ended_at = ?3, updated_at = ?3 WHERE id = ?1 AND status = ?4",
  eraseConsent:
    "INSERT INTO consent_events (subscriber_id, type, notice_version, evidence, at) VALUES (?1, 'erased', NULL, json_object('by', 'admin'), ?2)",
  syncPage:
    "SELECT id, email, provider FROM subscribers WHERE status = 'active' AND id > ?1 ORDER BY id LIMIT 40",
  syncSet:
    "UPDATE subscribers SET provider = ?2, provider_ref = ?3 WHERE id = ?1 AND status = 'active'",
  /** ?1 seven days ago (Alerts: needsAttention in /api/health). */
  needsAttentionCount:
    "SELECT COUNT(*) AS n FROM sends WHERE status = 'needs_attention' AND claimed_at > ?1",
} as const;

export async function getState(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare(SQL.stateGet).bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setState(db: D1Database, key: string, value: string, now: string) {
  await db.prepare(SQL.stateSet).bind(key, value, now).run();
}
