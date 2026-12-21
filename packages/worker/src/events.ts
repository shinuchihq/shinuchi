// Provider events, from webhooks and the daily reconcile, applied to subscribers (Worker and
// newsletter tab, The dispatcher: Webhook events and reconcile events apply the same state changes).
// An event for a row in any other state, or for an unknown address, changes nothing, so a repeated
// event is harmless. Kit's 100-event deliveries cost two lookups of 50 addresses and one batch,
// inside a request handler's budget of 10 calls (§13.3).
import type { ProviderEvent, ProviderEventType, UpsertResult } from '@shinuchi/providers';
import { SQL } from './db.js';
import { answers, change, type Planned, type Status } from './ledger.js';
import { queueKept, queueRemoval, synced } from './removals.js';

const RULES: Record<ProviderEventType, { from: readonly Status[]; to: Status; consent: string }> = {
  confirmed: { from: ['pending'], to: 'active', consent: 'confirmed' },
  // Not a pending row: the removal of an earlier contact sends the same event, and must not end a
  // sign-up made since (CP-0017). A pending row has no mail to stop, and a bounce still ends it.
  unsubscribed: { from: ['active'], to: 'unsubscribed', consent: 'withdrawn' },
  bounced: { from: ['active', 'pending', 'unsubscribed'], to: 'bounced', consent: 'bounced' },
  complained: {
    from: ['pending', 'active', 'unsubscribed', 'bounced'],
    to: 'complained',
    consent: 'complained',
  },
};

/** Addresses per lookup (Database: Statement rules); D1 binds at most 100 parameters a statement. */
const LOOKUP = 50;

type Row = {
  id: string;
  email: string;
  status: Status;
  provider: string | null;
  provider_ref: string | null;
  asked_at: string | null;
  removing: number;
};

/**
 * Providers that keep a contact who unsubscribed through them, counted toward the plan's limit:
 * Resend says "unsubscribed Contacts will not be removed from your account"
 * (resend.com/docs/dashboard/contacts/managing-unsubscribe-list), and its Usage page counts them.
 */
const KEEPS_LEFT_CONTACTS = new Set(['resend']);

export interface ApplyOptions {
  /** 'resend' or 'kit': the provider a confirmed row now belongs to. */
  provider: string;
  /** The consent notice version recorded with a confirmation. */
  noticeVersion: string | null;
  now: Date;
}

/** Applies the events in order; returns how many changed a row. */
export async function applyEvents(
  db: D1Database,
  events: readonly ProviderEvent[],
  options: ApplyOptions,
): Promise<number> {
  const emails = [...new Set(events.map((e) => e.email))];
  if (emails.length === 0) return 0;
  const rows = new Map<string, Row>();
  for (let i = 0; i < emails.length; i += LOOKUP) {
    const chunk = emails.slice(i, i + LOOKUP);
    const placeholders = chunk.map((_, n) => `?${String(n + 1)}`).join(', ');
    const found = await db
      .prepare(`${SQL.subscribersByEmails} (${placeholders})`)
      .bind(...chunk)
      .all<Row>();
    for (const row of found.results) rows.set(row.email, { ...row });
  }
  const at = options.now.toISOString();
  const planned: Planned[] = [];
  for (const event of events) {
    const row = rows.get(event.email);
    const rule = RULES[event.type];
    if (row === undefined || !rule.from.includes(row.status)) continue;
    // A notice about a contact the row no longer holds at this provider is about an earlier
    // subscription: Resend's contact.deleted for a contact removed after the reader left can arrive,
    // or be retried, after they subscribed again and got a new contact (§12.2, §12.6).
    if (
      event.type === 'unsubscribed' &&
      event.ref !== undefined &&
      row.provider === options.provider &&
      row.provider_ref !== null &&
      row.provider_ref !== event.ref
    )
      continue;
    const from = row.status;
    const confirmed = event.type === 'confirmed';
    // A confirmation counts only for the current request: not a late retry of an earlier one, nor a
    // provider that still shows the contact active because its removal hasn't gone through.
    if (
      confirmed &&
      (!answers(row.asked_at, Date.parse(event.at)) ||
        (row.removing === 1 && row.provider === options.provider))
    )
      continue;
    planned.push(
      change(db, {
        id: row.id,
        from,
        to: rule.to,
        write: confirmed
          ? [db.prepare(SQL.eventConfirm).bind(row.id, at, options.provider, event.ref ?? null)]
          : [
              // A row that left at one provider may hold its contact at another, after a switch.
              // Resend keeps an unsubscribed contact, and it counts toward the plan's contact
              // limit, so the one that reported it is deleted there too (CP-0018 A7).
              ...queueRemoval(
                db,
                { id: row.id, from },
                'unsubscribed',
                at,
                KEEPS_LEFT_CONTACTS.has(options.provider) ? '' : options.provider,
              ),
              db.prepare(SQL.eventEnd).bind(row.id, rule.to, at, from),
            ],
        consent: {
          type: rule.consent,
          noticeVersion: confirmed ? options.noticeVersion : null,
          evidence: JSON.stringify({ provider_event: event.id }),
          at,
        },
        provider: confirmed ? options.provider : row.provider,
      }),
    );
    if (confirmed) row.provider = options.provider;
    row.status = rule.to;
  }
  if (planned.length === 0) return 0;
  // Each change's statements in turn, so each reads its own results.
  const results = await db.batch(planned.flatMap((p) => p.statements));
  let offset = 0;
  let changed = 0;
  for (const p of planned) {
    if (p.won(results.slice(offset))) changed += 1;
    offset += p.statements.length;
  }
  return changed;
}

/**
 * The statements that store an upsert's ref for a row at the provider that answered. A row that left
 * during the call has the contact queued for removal (removals.ts). When the provider answered that
 * it already holds the contact as having left (CP-0013), the row ends too, as that provider event
 * would end it, with the answer as evidence. Every statement joins the caller's batch, so this costs
 * no extra D1 call.
 */
export function upserted(
  db: D1Database,
  row: { id: string; provider: string },
  answer: UpsertResult,
  at: string,
): D1PreparedStatement[] {
  return [
    db.prepare(SQL.subscriberProviderRef).bind(row.id, answer.ref),
    ...synced(db, { ...row, ref: answer.ref }, at),
    ...ended(db, row, answer.ended, at),
  ];
}

/** The ending alone, for a caller that stores the ref itself (the provider switch). */
export function ended(
  db: D1Database,
  row: { id: string; provider: string | null },
  state: UpsertResult['ended'],
  at: string,
): D1PreparedStatement[] {
  if (state === undefined) return [];
  const rule = RULES[state];
  return change(db, {
    id: row.id,
    from: 'active',
    to: rule.to,
    write: [
      // The provider that holds the contact says it left; the ones a switch left behind aren't told.
      ...queueKept(db, { id: row.id, from: 'active' }, 'unsubscribed', at, row.provider ?? ''),
      db.prepare(SQL.eventEnd).bind(row.id, rule.to, at, 'active'),
    ],
    consent: {
      type: rule.consent,
      noticeVersion: null,
      evidence: JSON.stringify({ provider_state: state }),
      at,
    },
    provider: row.provider,
  }).statements;
}
