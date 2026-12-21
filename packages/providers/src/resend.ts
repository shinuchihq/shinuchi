// The Resend adapter (§12.3; Worker and newsletter tab, Resend adapter). Broadcasts to one segment;
// Shinuchi sends the confirmation email itself through Resend's email API. Every call goes to
// https://api.resend.com one at a time, under Resend's 10 requests a second
// (https://resend.com/docs/api-reference/rate-limit, read 13 Nov 2026).
import {
  createClient,
  equalBytes,
  escapeHtml,
  fromBase64,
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
  type ProviderEnv,
  type ProviderEvent,
  type SiteInfo,
  type TransactionalMessage,
} from './types.js';

export interface ResendOptions {
  apiKey: string;
  segmentId: string;
  site: SiteInfo;
  /** The Worker's version, for the User-Agent. */
  version: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  now?: () => Date;
}

const RESEND_UNSUBSCRIBE = '{{{RESEND_UNSUBSCRIBE_URL}}}';

/** The five events the site's Resend webhook takes (Worker and newsletter tab, Resend adapter). */
export const RESEND_WEBHOOK_EVENTS = [
  'contact.updated',
  'contact.deleted',
  'email.bounced',
  'email.suppressed',
  'email.complained',
] as const;

/** A sending domain at Resend, with the DNS records it needs (GET /domains/{id}). */
export interface ResendDomain {
  id: string;
  name: string;
  /** Resend's own word, such as not_started or verified. */
  status: string;
  records: {
    record: string;
    type: string;
    name: string;
    value: string;
    status: string;
    priority?: number;
  }[];
}

/**
 * Resend's set-up calls, which the Get started page uses (CP-0004): a segment, the webhook and its
 * signing secret, and the sending domain (https://resend.com/docs/api-reference, read 20 Nov 2026).
 * They sit beside EmailProvider, as Kit's webhook calls do.
 */
export interface ResendProvider extends EmailProvider {
  createSegment(name: string): Promise<{ id: string }>;
  /** Whether this account holds the segment: false on a 404 (GET /segments/{id}, read 21 Dec 2026). */
  hasSegment(id: string): Promise<boolean>;
  createWebhook(url: string): Promise<{ id: string; url: string; secret: string }>;
  deleteWebhook(id: string): Promise<void>;
  domains(): Promise<{ id: string; name: string; status: string }[]>;
  domain(id: string): Promise<ResendDomain>;
  createDomain(name: string): Promise<ResendDomain>;
  /**
   * The Domain Connect link that adds the domain's records at its DNS provider, or null when the
   * provider doesn't support it (GET /domains/{id}/connect-link, read 16 Dec 2026; CP-0018 A3).
   */
  connectLink(id: string): Promise<{ url: string; dnsProvider: string } | null>;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function toDomain(body: unknown): ResendDomain {
  const records = pick(body, 'records');
  return {
    id: str(pick(body, 'id')),
    name: str(pick(body, 'name')),
    status: str(pick(body, 'status')),
    records: (Array.isArray(records) ? (records as unknown[]) : []).map((r) => {
      const priority = pick(r, 'priority');
      return {
        record: str(pick(r, 'record')),
        type: str(pick(r, 'type')),
        name: str(pick(r, 'name')),
        value: str(pick(r, 'value')),
        status: str(pick(r, 'status')),
        ...(typeof priority === 'number' ? { priority } : {}),
      };
    }),
  };
}
const WEBHOOK_TOLERANCE_S = 300;

/** Between a broadcast's subject and its key in the name Resend shows (CP-0018 A8). */
const NAME_JOIN = ' · ';

/** `"<fromName>" <fromEmail>`, with `"` and `\` escaped in the name. */
export function fromHeader(site: SiteInfo): string {
  return `"${site.fromName.replace(/["\\]/g, (c) => `\\${c}`)}" <${site.fromEmail}>`;
}

/** The confirmation email (Worker and newsletter tab, Subscribe: Confirmation email). */
export function confirmationEmail(
  confirmUrl: string,
  site: SiteInfo,
): { subject: string; text: string; html: string } {
  const subject = `Confirm your subscription to ${site.title}`;
  const footer = [
    `${site.title} · ${site.url}`,
    ...(site.postalAddress ? [site.postalAddress] : []),
  ];
  const text = [
    `Please confirm that you want new posts from ${site.title} by email.`,
    '',
    `Confirm: ${confirmUrl}`,
    '',
    "The link works for 7 days. If you didn't ask for this, ignore this email and nothing will happen.",
    '',
    ...footer,
    '',
  ].join('\n');
  const e = escapeHtml;
  const sans =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const html = `<!doctype html>
<html lang="${e(site.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:480px;font-family:${sans};font-size:16px;line-height:1.5;color:#1c1b19;">
<tr><td style="padding-bottom:24px;">Please confirm that you want new posts from ${e(site.title)} by email.</td></tr>
<tr><td style="padding-bottom:24px;"><a href="${e(confirmUrl)}" style="display:inline-block;padding:12px 20px;background-color:#1c1b19;color:#ffffff;text-decoration:none;font-weight:600;border-radius:6px;">Confirm my subscription</a></td></tr>
<tr><td style="padding-bottom:24px;color:#5c5852;font-size:14px;">The link works for 7 days. If you didn't ask for this, ignore this email and nothing will happen.</td></tr>
<tr><td style="border-top:1px solid #d6d3cc;padding-top:16px;color:#5c5852;font-size:13px;">${footer.map((line) => e(line).replace(/\r?\n/g, '<br>')).join('<br>')}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
  return { subject, text, html };
}

/** The subscriber id inside a confirm link's token `<id>.<expiry>.<mac>`. */
/**
 * The confirmation's idempotency key: its token's subscriber and expiry. A retry of the same link
 * reuses it, so Resend sends it once; a new link has a new expiry, so a new key. Resend refuses a key
 * reused with a different body for 24 hours (resend.com/docs/dashboard/emails/idempotency-keys).
 */
function confirmKey(confirmUrl: string): string {
  let token = '';
  try {
    token = new URL(confirmUrl).searchParams.get('t') ?? '';
  } catch {
    // Not a URL: the key below still names a confirmation.
  }
  const [id = '', expiry = ''] = token.split('.');
  return `confirm:${id}:${expiry}`;
}

const BROADCAST_STATES: Record<string, 'queued' | 'sending' | 'sent' | 'failed'> = {
  scheduled: 'queued',
  queued: 'sending',
  sent: 'sent',
  canceled: 'failed',
};

/** Whether a Resend refusal says the contact is already there. Recorded by F-RESEND. */
/** A refusal because the contact, or its place in the segment, is there already. */
function alreadyThere(error: unknown): boolean {
  return (
    error instanceof ProviderError &&
    error.definite &&
    (error.status === 409 || /already (exists|in)/i.test(error.message))
  );
}

export function resendProvider(options: ResendOptions): ResendProvider {
  const now = options.now ?? (() => new Date());
  const call: Client = createClient({
    base: 'https://api.resend.com',
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      'User-Agent': `shinuchi/${options.version}`,
    },
    gapMs: 100,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  const replyTo = (site: SiteInfo) => (site.replyTo ? { reply_to: site.replyTo } : {});
  const id = (body: unknown, what: string): string => {
    const value = pick(body, 'id');
    if (typeof value !== 'string' || value === '')
      throw new ProviderError(`Resend's answer to ${what} had no id`, false);
    return value;
  };

  // A broadcast is named by its subject, for the writer reading Resend's dashboard, and ends with
  // its key, for the lookup below (CP-0018 A8). Broadcasts named before that are the key alone.
  const broadcastName = (issue: Issue) => `${issue.subject.slice(0, 120)}${NAME_JOIN}${issue.key}`;
  const namesKey = (name: unknown, key: string) =>
    typeof name === 'string' && (name === key || name.endsWith(`${NAME_JOIN}${key}`));

  // Every page, since Resend doesn't document the list's order. A search that can't finish is an
  // unknown outcome, never "no such broadcast", which would send the issue again.
  const findBroadcast = async (key: string): Promise<{ id: string; status: string } | null> => {
    let after: string | undefined;
    for (let page = 0; page < LOOKUP_PAGES; page++) {
      const query = after === undefined ? '' : `&after=${encodeURIComponent(after)}`;
      const reply = await call({ method: 'GET', path: `/broadcasts?limit=100${query}` });
      const data = pick(reply.body, 'data');
      if (!Array.isArray(data))
        throw new ProviderError("Resend's broadcast list had no data", false);
      for (const item of data as unknown[]) {
        if (namesKey(pick(item, 'name'), key)) {
          const found = pick(item, 'id');
          if (typeof found !== 'string' || found === '')
            throw new ProviderError(
              "Resend's broadcast list named the broadcast without its id",
              false,
            );
          return { id: found, status: String(pick(item, 'status')) };
        }
      }
      const last: unknown = data.at(-1);
      if (pick(reply.body, 'has_more') !== true || last === undefined) return null;
      after = String(pick(last, 'id'));
    }
    throw new ProviderError(
      `Resend's broadcast list ran past ${String(LOOKUP_PAGES)} pages`,
      false,
    );
  };

  const stateOf = async (
    ref: string,
    status: string,
  ): Promise<{ state: 'queued' | 'sending' | 'sent' | 'failed' }> => {
    // A draft was created but never sent, so send it now.
    if (status === 'draft') {
      await call({ method: 'POST', path: `/broadcasts/${encodeURIComponent(ref)}/send` });
      return { state: 'queued' };
    }
    const state = BROADCAST_STATES[status];
    if (state === undefined)
      throw new ProviderError(`Resend reported the broadcast as "${status}"`, false);
    return { state };
  };

  return {
    id: 'resend',
    capabilities: {
      mode: 'broadcast',
      confirmations: 'shell',
      transactional: true,
      contactLimit: 1000,
    },

    async upsertContact({ email }) {
      try {
        const reply = await call({
          method: 'POST',
          path: '/contacts',
          body: { email, unsubscribed: false, segments: [{ id: options.segmentId }] },
        });
        return { ref: id(reply.body, 'creating a contact') };
      } catch (error) {
        if (!alreadyThere(error)) throw error;
        const path = `/contacts/${encodeURIComponent(email)}`;
        const updated = await call({ method: 'PATCH', path, body: { unsubscribed: false } });
        // Usually a retry after a create whose answer was lost, so the contact may be in the segment
        // already; Resend doesn't document that answer, so a conflict counts as done.
        await call({
          method: 'POST',
          path: `${path}/segments/${encodeURIComponent(options.segmentId)}`,
        }).catch((added: unknown) => {
          if (!alreadyThere(added)) throw added;
        });
        return { ref: id(updated.body, 'updating a contact') };
      }
    },

    // Deleted rather than flagged for both reasons, because every contact counts toward Resend's
    // limit; D1 keeps the record that stops the address being added again.
    async removeContact(ref) {
      try {
        await call({ method: 'DELETE', path: `/contacts/${encodeURIComponent(ref)}` });
      } catch (error) {
        if (!(error instanceof ProviderError && error.status === 404)) throw error;
      }
    },

    async sendConfirmation(to, confirmUrl, site) {
      const email = confirmationEmail(confirmUrl, site);
      await call({
        method: 'POST',
        path: '/emails',
        headers: {
          'Idempotency-Key': confirmKey(confirmUrl),
        },
        body: { from: fromHeader(site), to: [to], ...replyTo(site), ...email },
      });
    },

    async sendTransactional(message: TransactionalMessage) {
      await call({
        method: 'POST',
        path: '/emails',
        ...(message.idempotencyKey === undefined
          ? {}
          : { headers: { 'Idempotency-Key': message.idempotencyKey } }),
        body: {
          from: fromHeader(options.site),
          to: [message.to],
          ...replyTo(options.site),
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(message.headers === undefined ? {} : { headers: message.headers }),
        },
      });
    },

    async sendBroadcast(issue: Issue) {
      const swap = (value: string) => value.split('%%UNSUBSCRIBE_URL%%').join(RESEND_UNSUBSCRIBE);
      const reply = await call({
        method: 'POST',
        path: '/broadcasts',
        body: {
          segment_id: options.segmentId,
          from: fromHeader(issue.site),
          ...replyTo(issue.site),
          subject: issue.subject,
          html: swap(issue.html),
          text: swap(issue.text),
          name: broadcastName(issue),
          send: true,
        },
      });
      // Resend gives no recipient count.
      return { ref: id(reply.body, 'creating a broadcast') };
    },

    // By ref, or, when the create call never answered, by the issue key in place of the ref: the
    // broadcast whose name is that key. No such broadcast means nothing went out: failed.
    async getBroadcast(ref) {
      if (ref.startsWith('issue:') || ref.startsWith('test:')) {
        const found = await findBroadcast(ref);
        return found === null ? { state: 'failed' } : stateOf(found.id, found.status);
      }
      const reply = await call({ method: 'GET', path: `/broadcasts/${encodeURIComponent(ref)}` });
      return stateOf(ref, String(pick(reply.body, 'status')));
    },

    async parseWebhook(request: Request, env: ProviderEnv) {
      const raw = await request.text();
      const svixId = request.headers.get('svix-id');
      const timestamp = request.headers.get('svix-timestamp');
      const signatures = request.headers.get('svix-signature');
      if (!svixId || !timestamp || !signatures) throw webhookRefusal('missing Svix headers', 401);
      if (
        !/^\d+$/.test(timestamp) ||
        Math.abs(now().getTime() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_S
      )
        throw webhookRefusal('stale Svix timestamp', 400);
      const secret = env.PROVIDER_WEBHOOK_SECRET ?? '';
      if (!secret.startsWith('whsec_')) throw webhookRefusal('no webhook secret', 401);
      let key: Uint8Array;
      try {
        key = fromBase64(secret.slice('whsec_'.length));
      } catch {
        throw webhookRefusal('the webhook secret is not base64', 401);
      }
      const expected = new Uint8Array(await hmacSha256(key, `${svixId}.${timestamp}.${raw}`));
      const valid = signatures.split(' ').some((entry) => {
        const [version, value] = entry.split(',');
        if (version !== 'v1' || value === undefined) return false;
        try {
          return equalBytes(fromBase64(value), expected);
        } catch {
          return false;
        }
      });
      if (!valid) throw webhookRefusal('bad Svix signature', 401);
      let body: unknown;
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        throw webhookRefusal('the body is not JSON', 400);
      }
      return resendEvents(body, svixId);
    },

    // Every contact in the site's segment flagged unsubscribed; Resend has no changed-since filter, so
    // `since` is unused. Only the segment, since the account may hold the writer's other lists, and
    // the dispatcher deletes each contact this reports (resend.com/docs/api-reference/contacts/list-contacts).
    async listChanges(_since, cursor) {
      const segment = `&segment_id=${encodeURIComponent(options.segmentId)}`;
      const after = cursor === undefined ? '' : `&after=${encodeURIComponent(cursor)}`;
      const reply = await call({ method: 'GET', path: `/contacts?limit=100${segment}${after}` });
      const data = pick(reply.body, 'data');
      const contacts = Array.isArray(data) ? (data as unknown[]) : [];
      const at = now().toISOString();
      const events: ProviderEvent[] = contacts
        .filter((c) => pick(c, 'unsubscribed') === true && typeof pick(c, 'email') === 'string')
        .map((c) => ({
          id: `reconcile:${String(pick(c, 'id'))}`,
          type: 'unsubscribed' as const,
          email: String(pick(c, 'email')).trim().toLowerCase(),
          ref: String(pick(c, 'id')),
          at,
        }));
      const last = contacts[contacts.length - 1];
      return pick(reply.body, 'has_more') === true && last !== undefined
        ? { events, next: String(pick(last, 'id')) }
        : { events };
    },

    async createSegment(name) {
      const reply = await call({ method: 'POST', path: '/segments', body: { name } });
      return { id: id(reply.body, 'creating a segment') };
    },

    async hasSegment(segmentId) {
      try {
        await call({ method: 'GET', path: `/segments/${encodeURIComponent(segmentId)}` });
        return true;
      } catch (error) {
        if (error instanceof ProviderError && error.status === 404) return false;
        throw error;
      }
    },

    async createWebhook(url) {
      const reply = await call({
        method: 'POST',
        path: '/webhooks',
        body: { endpoint: url, events: [...RESEND_WEBHOOK_EVENTS] },
      });
      const secret = pick(reply.body, 'signing_secret');
      if (typeof secret !== 'string' || !secret.startsWith('whsec_'))
        throw new ProviderError(
          "Resend's answer to creating a webhook had no signing secret",
          false,
        );
      return { id: id(reply.body, 'creating a webhook'), url, secret };
    },

    async deleteWebhook(webhookId) {
      try {
        await call({ method: 'DELETE', path: `/webhooks/${encodeURIComponent(webhookId)}` });
      } catch (error) {
        if (!(error instanceof ProviderError && error.status === 404)) throw error;
      }
    },

    async domains() {
      const reply = await call({ method: 'GET', path: '/domains' });
      const data = pick(reply.body, 'data');
      return (Array.isArray(data) ? (data as unknown[]) : []).flatMap((d) => {
        const domainId = pick(d, 'id');
        const name = pick(d, 'name');
        return typeof domainId === 'string' && typeof name === 'string'
          ? [{ id: domainId, name, status: str(pick(d, 'status')) }]
          : [];
      });
    },

    async domain(domainId) {
      const reply = await call({ method: 'GET', path: `/domains/${encodeURIComponent(domainId)}` });
      return toDomain(reply.body);
    },

    async createDomain(name) {
      const reply = await call({ method: 'POST', path: '/domains', body: { name } });
      return toDomain(reply.body);
    },

    async connectLink(domainId) {
      const reply = await call({
        method: 'GET',
        path: `/domains/${encodeURIComponent(domainId)}/connect-link`,
      });
      if (pick(reply.body, 'supported') !== true) return null;
      const links = pick(reply.body, 'links');
      const mail = (Array.isArray(links) ? (links as unknown[]) : []).find(
        (l) => pick(l, 'purpose') === 'mail',
      );
      const url = pick(mail, 'url');
      return typeof url === 'string' && url.startsWith('https://')
        ? { url, dnsProvider: str(pick(reply.body, 'dns_provider')) }
        : null;
    },
  };
}

/** Resend's webhook events as provider events; anything else is ignored. */
export function resendEvents(body: unknown, svixId: string): ProviderEvent[] {
  const type = pick(body, 'type');
  const createdAt = pick(body, 'created_at');
  const at = new Date(
    typeof createdAt === 'string' && !Number.isNaN(Date.parse(createdAt)) ? createdAt : 0,
  ).toISOString();
  const data = pick(body, 'data');
  const recipients = (): string[] => {
    const to = pick(data, 'to');
    const list = Array.isArray(to) ? to : typeof to === 'string' ? [to] : [];
    return list.filter((v): v is string => typeof v === 'string');
  };
  let found: { type: ProviderEvent['type']; email: string; ref?: string }[] = [];
  const contactEmail = pick(data, 'email');
  const contactId = pick(data, 'id');
  const contact = (t: ProviderEvent['type']) =>
    typeof contactEmail === 'string'
      ? [
          {
            type: t,
            email: contactEmail,
            ...(typeof contactId === 'string' ? { ref: contactId } : {}),
          },
        ]
      : [];
  switch (type) {
    case 'contact.updated':
      if (pick(data, 'unsubscribed') === true) found = contact('unsubscribed');
      break;
    case 'contact.deleted':
      found = contact('unsubscribed');
      break;
    case 'email.bounced':
    case 'email.suppressed':
      found = recipients().map((email) => ({ type: 'bounced' as const, email }));
      break;
    case 'email.complained':
      found = recipients().map((email) => ({ type: 'complained' as const, email }));
      break;
    default:
      break;
  }
  return found.map((event, index) => ({
    id: `${svixId}:${String(index)}`,
    type: event.type,
    email: event.email.trim().toLowerCase(),
    ...(event.ref === undefined ? {} : { ref: event.ref }),
    at,
  }));
}
