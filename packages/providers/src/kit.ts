// The Kit adapter (§12.3; Worker and newsletter tab, Kit adapter). Broadcasts to every subscriber, or
// to the test tag for tests; Kit sends its own double opt-in email through a form. Every call goes to
// https://api.kit.com/v4 with X-Kit-Api-Key, at least 500 ms apart, under Kit's 120 requests in 60
// seconds for each API key (https://developers.kit.com/api-reference/rate-limits). Lists take
// per_page up to 1000, paged with `after=<end_cursor>` while `has_next_page`
// (https://developers.kit.com/api-reference/pagination; both read 26 Nov 2026). The webhook endpoint and its secret are managed by the Worker, since Kit returns the secret
// only once (https://developers.kit.com/api-reference/webhooks/create-a-webhook-endpoint, read
// 13 Nov 2026), so parseWebhook reads the secret through `webhookSecret`.
import {
  createClient,
  equalBytes,
  hex,
  hmacSha256,
  LOOKUP_PAGES,
  pick,
  webhookRefusal,
  type Client,
} from './http.js';
import {
  ProviderError,
  type EmailProvider,
  type Issue,
  type ProviderEvent,
  type ProviderEventType,
  type UpsertResult,
} from './types.js';

export interface KitOptions {
  apiKey: string;
  formId: string;
  testTagId: string;
  /** The endpoint secret the Worker stored in `state` (key kit.webhook), or null. */
  webhookSecret: () => Promise<string | null>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  now?: () => Date;
}

export const KIT_WEBHOOK_EVENTS = [
  'subscriber.activated',
  'subscriber.unsubscribed',
  'subscriber.bounced',
  'subscriber.complained',
] as const;

const WEBHOOK_TOLERANCE_S = 300;

const STATS_STATES: Record<string, 'queued' | 'sending' | 'sent' | 'failed'> = {
  completed: 'sent',
  sending: 'sending',
  scheduled: 'queued',
  failed: 'failed',
  cancelled: 'failed',
};

const WEBHOOK_TYPES: Record<string, ProviderEventType> = {
  'subscriber.activated': 'confirmed',
  'subscriber.unsubscribed': 'unsubscribed',
  'subscriber.bounced': 'bounced',
  'subscriber.complained': 'complained',
};

const STATE_TYPES: Record<string, ProviderEventType> = {
  active: 'confirmed',
  cancelled: 'unsubscribed',
  bounced: 'bounced',
  complained: 'complained',
};

/** A subscriber's state that means it left, from an upsert's answer (CP-0013). */
const ENDED: Record<string, NonNullable<UpsertResult['ended']>> = {
  cancelled: 'unsubscribed',
  bounced: 'bounced',
  complained: 'complained',
};

/** Kit adds its own footer, with its unsubscribe link and postal address, so the shell's goes. */
export function withoutFooter(html: string): string {
  return html.replace(/<!--shell:footer-->[\s\S]*?<!--\/shell:footer-->\n?/g, '');
}

export interface KitProvider extends EmailProvider {
  /** Creates the webhook endpoint for the four subscriber events; Kit shows its secret only now. */
  createWebhookEndpoint(url: string): Promise<{ id: string; url: string; secret: string }>;
  deleteWebhookEndpoint(id: string): Promise<void>;
}

export function kitProvider(options: KitOptions): KitProvider {
  const now = options.now ?? (() => new Date());
  const call: Client = createClient({
    base: 'https://api.kit.com/v4',
    headers: { 'X-Kit-Api-Key': options.apiKey, Accept: 'application/json' },
    gapMs: 500,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  const subscriberId = (body: unknown, what: string): string => {
    const value = pick(body, 'subscriber', 'id');
    if (typeof value !== 'number' && typeof value !== 'string')
      throw new ProviderError(`Kit's answer to ${what} had no subscriber id`, false);
    return String(value);
  };

  const stats = async (
    id: string,
  ): Promise<{ state: 'queued' | 'sending' | 'sent' | 'failed' }> => {
    const reply = await call({
      method: 'GET',
      path: `/broadcasts/${encodeURIComponent(id)}/stats`,
    });
    const status = String(pick(reply.body, 'broadcast', 'stats', 'status'));
    const state = STATS_STATES[status];
    // Any other value is an unknown outcome. That includes aborted, a send Kit stopped part way,
    // which may have reached some readers, so it is never retried. F-KIT records the real values.
    if (state === undefined)
      throw new ProviderError(`Kit reported the broadcast as "${status}"`, false);
    return { state };
  };

  // The site's From address, when Kit lists it as a verified sender of the account; else undefined,
  // and Kit uses the account's default sender. Kit's broadcast takes `email_address`, "the sending
  // email address to use" (developers.kit.com/api-reference/broadcasts/create-a-broadcast), and
  // GET /account lists "the account's sending addresses with their verification and DMARC status"
  // (developers.kit.com/api-reference/accounts/get-current-account; both read 16 Dec 2026). Kit
  // documents no error for an unverified sender, so one is never sent, and a failed read only
  // falls back to the default: the sender never stops an issue (CP-0018 B1).
  const verifiedSender = async (email: string): Promise<string | undefined> => {
    try {
      const reply = await call({ method: 'GET', path: '/account' });
      const list = pick(reply.body, 'account', 'sending_addresses');
      if (!Array.isArray(list)) return undefined;
      const wanted = email.trim().toLowerCase();
      const found = list.some(
        (a: unknown) =>
          pick(a, 'is_verified') === true &&
          String(pick(a, 'email_address')).trim().toLowerCase() === wanted,
      );
      return found ? email.trim() : undefined;
    } catch {
      return undefined;
    }
  };

  // Every page, since Kit doesn't document the list's order. A search that can't finish is an
  // unknown outcome, never "no such broadcast", which would send the issue again.
  const findBroadcast = async (key: string): Promise<string | null> => {
    let after: string | undefined;
    for (let page = 0; page < LOOKUP_PAGES; page++) {
      const query = after === undefined ? '' : `&after=${encodeURIComponent(after)}`;
      const reply = await call({ method: 'GET', path: `/broadcasts?per_page=1000${query}` });
      const list = pick(reply.body, 'broadcasts');
      if (!Array.isArray(list))
        throw new ProviderError("Kit's broadcast list had no broadcasts", false);
      const found: unknown = (list as unknown[]).find((b) => pick(b, 'description') === key);
      if (found !== undefined) {
        const id = pick(found, 'id');
        if (typeof id !== 'number' && typeof id !== 'string')
          throw new ProviderError("Kit's broadcast list named the broadcast without its id", false);
        return String(id);
      }
      const next = pick(reply.body, 'pagination', 'end_cursor');
      if (pick(reply.body, 'pagination', 'has_next_page') !== true || typeof next !== 'string')
        return null;
      after = next;
    }
    throw new ProviderError(`Kit's broadcast list ran past ${String(LOOKUP_PAGES)} pages`, false);
  };

  return {
    id: 'kit',
    capabilities: {
      mode: 'broadcast',
      confirmations: 'provider',
      transactional: false,
      contactLimit: 10000,
    },

    // Kit's upsert never changes an existing subscriber's state, so someone who left at Kit stays out,
    // and the answer's state says so (CP-0013; create-a-subscriber).
    async upsertContact({ email }) {
      const reply = await call({
        method: 'POST',
        path: '/subscribers',
        body: { email_address: email, state: 'active' },
      });
      const ref = subscriberId(reply.body, 'adding a subscriber');
      const state = pick(reply.body, 'subscriber', 'state');
      const ended = typeof state === 'string' ? ENDED[state] : undefined;
      return ended === undefined ? { ref } : { ref, ended };
    },

    // For both reasons, because Kit's API can't delete.
    async removeContact(ref) {
      try {
        await call({ method: 'POST', path: `/subscribers/${encodeURIComponent(ref)}/unsubscribe` });
      } catch (error) {
        // Already gone at Kit, such as deleted in its dashboard: nothing left to remove.
        if (!(error instanceof ProviderError && error.status === 404)) throw error;
      }
    },

    // The form has double opt-in on, so Kit sends its own confirmation; the shell's link is unused.
    async sendConfirmation(to, _confirmUrl, site) {
      await call({
        method: 'POST',
        path: '/subscribers',
        body: { email_address: to, state: 'inactive' },
      });
      await call({
        method: 'POST',
        path: `/forms/${encodeURIComponent(options.formId)}/subscribers`,
        body: { email_address: to, referrer: `${site.url}/subscribe/` },
      });
    },

    async sendBroadcast(issue: Issue) {
      // A test goes only to the test tag. Without a valid tag id its filter means nothing, and the
      // test could go to every subscriber, so it isn't sent.
      if (issue.kind === 'test' && !/^[1-9]\d*$/.test(options.testTagId))
        throw new ProviderError('Kit needs the test tag ID in Site settings to send a test', true);
      const sender = await verifiedSender(issue.site.fromEmail);
      const reply = await call({
        method: 'POST',
        path: '/broadcasts',
        body: {
          ...(sender === undefined ? {} : { email_address: sender }),
          subject: issue.subject,
          preview_text: issue.preheader,
          content: withoutFooter(issue.html),
          description: issue.key,
          public: false,
          send_at: now()
            .toISOString()
            .replace(/\.\d{3}Z$/, 'Z'),
          ...(issue.kind === 'test'
            ? {
                subscriber_filter: [{ all: [{ type: 'tag', ids: [Number(options.testTagId)] }] }],
              }
            : {}),
        },
      });
      const id = pick(reply.body, 'broadcast', 'id');
      if (typeof id !== 'number' && typeof id !== 'string')
        throw new ProviderError("Kit's answer to creating a broadcast had no id", false);
      return { ref: String(id) };
    },

    // By ref, or by the issue key in place of the ref: the broadcast whose description is that key.
    async getBroadcast(ref) {
      if (ref.startsWith('issue:') || ref.startsWith('test:')) {
        const found = await findBroadcast(ref);
        return found === null ? { state: 'failed' } : stats(found);
      }
      return stats(ref);
    },

    async parseWebhook(request: Request) {
      const raw = await request.text();
      const header = request.headers.get('X-Kit-Signature');
      if (!header) throw webhookRefusal('missing X-Kit-Signature', 401);
      const parts = header.split(',').map((p) => p.trim());
      const t = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
      const signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
      if (!/^\d+$/.test(t) || signatures.length === 0)
        throw webhookRefusal('malformed X-Kit-Signature', 401);
      if (Math.abs(now().getTime() / 1000 - Number(t)) > WEBHOOK_TOLERANCE_S)
        throw webhookRefusal('stale Kit signature', 400);
      const secret = await options.webhookSecret();
      if (secret === null || secret === '') throw webhookRefusal('no Kit webhook secret', 401);
      const expected = new TextEncoder().encode(
        hex(await hmacSha256(new TextEncoder().encode(secret), `${t}.${raw}`)),
      );
      const valid = signatures.some((s) =>
        equalBytes(new TextEncoder().encode(s.toLowerCase()), expected),
      );
      if (!valid) throw webhookRefusal('bad Kit signature', 401);
      let body: unknown;
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        throw webhookRefusal('the body is not JSON', 400);
      }
      return kitEvents(body);
    },

    async listChanges(since, cursor) {
      // 100 a page, so applying one costs the Worker at most two lookups and a batch (§13.3).
      const query = new URLSearchParams({ status: 'all', updated_after: since, per_page: '100' });
      if (cursor !== undefined) query.set('after', cursor);
      const reply = await call({ method: 'GET', path: `/subscribers?${query.toString()}` });
      const list = pick(reply.body, 'subscribers');
      const at = now().toISOString();
      const events: ProviderEvent[] = [];
      for (const subscriber of Array.isArray(list) ? (list as unknown[]) : []) {
        const type = STATE_TYPES[String(pick(subscriber, 'state'))];
        const email = pick(subscriber, 'email_address');
        const id = pick(subscriber, 'id');
        if (type === undefined || typeof email !== 'string') continue;
        events.push({
          id: `reconcile:${String(id)}:${type}`,
          type,
          email: email.trim().toLowerCase(),
          ref: String(id),
          at,
        });
      }
      const next = pick(reply.body, 'pagination', 'end_cursor');
      return pick(reply.body, 'pagination', 'has_next_page') === true && typeof next === 'string'
        ? { events, next }
        : { events };
    },

    async createWebhookEndpoint(url) {
      const reply = await call({
        method: 'POST',
        path: '/webhook_endpoints',
        body: { url, events: [...KIT_WEBHOOK_EVENTS] },
      });
      const endpoint = pick(reply.body, 'webhook_endpoint');
      const id = pick(endpoint, 'id');
      const secret = pick(endpoint, 'secret');
      if ((typeof id !== 'number' && typeof id !== 'string') || typeof secret !== 'string')
        throw new ProviderError("Kit's answer to creating a webhook endpoint had no secret", false);
      return { id: String(id), url, secret };
    },

    async deleteWebhookEndpoint(id) {
      try {
        await call({ method: 'DELETE', path: `/webhook_endpoints/${encodeURIComponent(id)}` });
      } catch (error) {
        if (!(error instanceof ProviderError && error.status === 404)) throw error;
      }
    },
  };
}

/** Kit's webhook delivery, `{ delivery_id, events: [...] }`, as provider events. */
export function kitEvents(body: unknown): ProviderEvent[] {
  const list = pick(body, 'events');
  const events: ProviderEvent[] = [];
  for (const event of Array.isArray(list) ? (list as unknown[]).slice(0, 100) : []) {
    const type = WEBHOOK_TYPES[String(pick(event, 'type'))];
    const email = pick(event, 'data', 'subscriber', 'email_address');
    const ref = pick(event, 'data', 'subscriber', 'id');
    const id = pick(event, 'id');
    const created = pick(event, 'created');
    if (type === undefined || typeof email !== 'string' || typeof id !== 'string') continue;
    const at =
      typeof created === 'string' && !Number.isNaN(Date.parse(created))
        ? new Date(created)
        : new Date(0);
    events.push({
      id,
      type,
      email: email.trim().toLowerCase(),
      ...(typeof ref === 'number' || typeof ref === 'string' ? { ref: String(ref) } : {}),
      at: at.toISOString(),
    });
  }
  return events;
}
