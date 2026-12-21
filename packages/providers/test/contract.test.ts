// The provider contract (§12.3): every adapter passes the same suite against a recorded mock of its
// API, then its own tests (Worker and newsletter tab, Resend adapter and Kit adapter).
import { describe, expect, it } from 'vitest';
import { kitEvents, kitProvider, withoutFooter } from '../src/kit.js';
import { confirmationEmail, fromHeader, resendEvents, resendProvider } from '../src/resend.js';
import { ProviderError, type EmailProvider, type Issue, type SiteInfo } from '../src/types.js';
import { kitSignature, recordedMock, svixSignature, type Exchange } from './mock.js';

const SITE: SiteInfo = {
  title: 'My site',
  url: 'https://writer.example.com',
  language: 'en',
  fromName: 'Ana "the writer" Example',
  fromEmail: 'news@writer.example.com',
  replyTo: 'ana@writer.example.com',
  postalAddress: '1 Example Street\nExample City',
  contactEmail: 'ana@writer.example.com',
};
const NOW = new Date('2026-11-13T10:00:00Z');
const HTML =
  '<p>Hi</p>\n<!--shell:footer-->\n<tr><td><a href="%%UNSUBSCRIBE_URL%%">Unsubscribe</a></td></tr>\n<!--/shell:footer-->\n</table>';
const issue = (over: Partial<Issue> = {}): Issue => ({
  key: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2',
  kind: 'issue',
  postId: 'pm3fqk7c2xw5ze4tb6nd3ryla2',
  url: 'https://writer.example.com/why-i-left/',
  subject: 'Why I left',
  preheader: 'And what I built instead',
  html: HTML,
  text: 'Hi\n\nUnsubscribe: %%UNSUBSCRIBE_URL%%\n',
  contentHash: '9f2c1a7e',
  site: SITE,
  ...over,
});
const RESEND_SECRET = `whsec_${btoa('a-32-byte-secret-for-svix-tests')}`;
const KIT_SECRET = 'whsec_kit-endpoint-secret';

interface Harness {
  name: string;
  base: string;
  make: (fetcher: typeof globalThis.fetch) => EmailProvider;
  upsert: { exchanges: Exchange[]; ref: string };
  remove: Exchange[];
  broadcast: { exchanges: Exchange[]; ref: string };
  byRef: { ref: string; exchanges: Exchange[]; state: string }[];
  byKey: {
    found: Exchange[];
    missing: Exchange[];
    /** Found on the second page of the list. */
    later: Exchange[];
    /** Five full pages without it, and more to come: the search cannot finish. */
    endless: Exchange[];
  };
  changes: { first: Exchange[]; next: string; events: number };
  /** A signed webhook request for an unsubscribe of ana@example.com. */
  webhook: (at: number, tamper?: boolean) => Promise<Request>;
  webhookEnv: Record<string, string>;
}

const resend: Harness = {
  name: 'Resend',
  base: 'https://api.resend.com',
  make: (f) =>
    resendProvider({
      apiKey: 're_test',
      segmentId: 'seg_1',
      site: SITE,
      version: '1.0.0',
      fetch: f,
      sleep: () => Promise.resolve(),
      now: () => NOW,
    }),
  upsert: {
    exchanges: [
      {
        method: 'POST',
        path: '/contacts',
        body: { email: 'ana@example.com', unsubscribed: false, segments: [{ id: 'seg_1' }] },
        headers: { Authorization: 'Bearer re_test', 'User-Agent': 'shinuchi/1.0.0' },
        status: 201,
        response: { object: 'contact', id: '479e3145-dd38-476b-932c-529ceb705947' },
      },
    ],
    ref: '479e3145-dd38-476b-932c-529ceb705947',
  },
  remove: [
    {
      method: 'DELETE',
      path: '/contacts/c_1',
      status: 200,
      response: { object: 'contact', id: 'c_1', deleted: true },
    },
  ],
  broadcast: {
    exchanges: [
      {
        method: 'POST',
        path: '/broadcasts',
        body: {
          segment_id: 'seg_1',
          from: '"Ana \\"the writer\\" Example" <news@writer.example.com>',
          reply_to: 'ana@writer.example.com',
          subject: 'Why I left',
          html: HTML.replace('%%UNSUBSCRIBE_URL%%', '{{{RESEND_UNSUBSCRIBE_URL}}}'),
          text: 'Hi\n\nUnsubscribe: {{{RESEND_UNSUBSCRIBE_URL}}}\n',
          name: 'Why I left · issue:pm3fqk7c2xw5ze4tb6nd3ryla2',
          send: true,
        },
        status: 200,
        response: { object: 'broadcast', id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' },
      },
    ],
    ref: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
  },
  byRef: [
    {
      ref: 'b_1',
      state: 'sent',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/b_1',
          status: 200,
          response: { object: 'broadcast', id: 'b_1', status: 'sent' },
        },
      ],
    },
    {
      ref: 'b_2',
      state: 'queued',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/b_2',
          status: 200,
          response: { id: 'b_2', status: 'scheduled' },
        },
      ],
    },
    {
      ref: 'b_3',
      state: 'sending',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/b_3',
          status: 200,
          response: { id: 'b_3', status: 'queued' },
        },
      ],
    },
    {
      ref: 'b_4',
      state: 'failed',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/b_4',
          status: 200,
          response: { id: 'b_4', status: 'canceled' },
        },
      ],
    },
    {
      ref: 'b_5',
      state: 'queued',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/b_5',
          status: 200,
          response: { id: 'b_5', status: 'draft' },
        },
        { method: 'POST', path: '/broadcasts/b_5/send', status: 200, response: { id: 'b_5' } },
      ],
    },
  ],
  byKey: {
    found: [
      {
        method: 'GET',
        path: '/broadcasts?limit=100',
        status: 200,
        response: {
          object: 'list',
          has_more: false,
          data: [
            { id: 'b_0', name: 'issue:other', status: 'sent' },
            { id: 'b_9', name: 'Why I left · issue:pm3fqk7c2xw5ze4tb6nd3ryla2', status: 'sent' },
          ],
        },
      },
    ],
    missing: [
      {
        method: 'GET',
        path: '/broadcasts?limit=100',
        status: 200,
        response: { object: 'list', has_more: false, data: [] },
      },
    ],
    later: [
      {
        method: 'GET',
        path: '/broadcasts?limit=100',
        status: 200,
        response: { object: 'list', has_more: true, data: [{ id: 'b_1', name: 'issue:a' }] },
      },
      {
        method: 'GET',
        path: '/broadcasts?limit=100&after=b_1',
        status: 200,
        response: {
          object: 'list',
          has_more: false,
          data: [{ id: 'b_9', name: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2', status: 'sent' }],
        },
      },
    ],
    endless: [1, 2, 3, 4, 5].map((n) => ({
      method: 'GET',
      path: n === 1 ? '/broadcasts?limit=100' : `/broadcasts?limit=100&after=b_${String(n - 1)}`,
      status: 200,
      response: {
        object: 'list',
        has_more: true,
        data: [{ id: `b_${String(n)}`, name: 'issue:a' }],
      },
    })),
  },
  changes: {
    first: [
      {
        method: 'GET',
        // Only the site's segment: the account may hold the writer's other lists.
        path: '/contacts?limit=100&segment_id=seg_1',
        status: 200,
        response: {
          object: 'list',
          has_more: true,
          data: [
            { id: 'c_1', email: 'Ana@Example.com', unsubscribed: true },
            { id: 'c_2', email: 'bo@example.com', unsubscribed: false },
          ],
        },
      },
    ],
    next: 'c_2',
    events: 1,
  },
  webhook: async (at, tamper = false) => {
    const body = JSON.stringify({
      type: 'contact.updated',
      created_at: '2026-11-13T09:59:00.000Z',
      data: { id: 'c_1', email: 'ana@example.com', unsubscribed: true, segment_ids: ['seg_1'] },
    });
    const timestamp = String(Math.floor(at / 1000));
    const signature = await svixSignature(RESEND_SECRET, 'msg_1', timestamp, body);
    return new Request('https://writer.example.com/api/hooks/resend', {
      method: 'POST',
      headers: {
        'svix-id': 'msg_1',
        'svix-timestamp': timestamp,
        'svix-signature': `v1,bm90IGl0 ${signature}`,
      },
      body: tamper ? body.replace('true', 'false') : body,
    });
  },
  webhookEnv: { PROVIDER_WEBHOOK_SECRET: RESEND_SECRET },
};

const kit: Harness = {
  name: 'Kit',
  base: 'https://api.kit.com/v4',
  make: (f) =>
    kitProvider({
      apiKey: 'kit_test',
      formId: '123',
      testTagId: '456',
      webhookSecret: () => Promise.resolve(KIT_SECRET),
      fetch: f,
      sleep: () => Promise.resolve(),
      now: () => NOW,
    }),
  upsert: {
    exchanges: [
      {
        method: 'POST',
        path: '/subscribers',
        body: { email_address: 'ana@example.com', state: 'active' },
        headers: { 'X-Kit-Api-Key': 'kit_test' },
        status: 201,
        response: { subscriber: { id: 987654, email_address: 'ana@example.com', state: 'active' } },
      },
    ],
    ref: '987654',
  },
  remove: [{ method: 'POST', path: '/subscribers/c_1/unsubscribe', status: 204 }],
  broadcast: {
    exchanges: [
      {
        method: 'GET',
        path: '/account',
        status: 200,
        response: {
          user: { email: 'owner@example.com' },
          account: {
            sending_addresses: [
              { email_address: 'news@writer.example.com', status: 'confirmed', is_verified: true },
            ],
          },
        },
      },
      {
        method: 'POST',
        path: '/broadcasts',
        body: {
          email_address: 'news@writer.example.com',
          subject: 'Why I left',
          preview_text: 'And what I built instead',
          content: '<p>Hi</p>\n</table>',
          description: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2',
          public: false,
          send_at: '2026-11-13T10:00:00Z',
        },
        status: 201,
        response: { broadcast: { id: 77, status: 'scheduled' } },
      },
    ],
    ref: '77',
  },
  byRef: [
    {
      ref: '1',
      state: 'sent',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/1/stats',
          status: 200,
          response: { broadcast: { id: 1, stats: { status: 'completed', recipients: 10 } } },
        },
      ],
    },
    {
      ref: '2',
      state: 'sending',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/2/stats',
          status: 200,
          response: { broadcast: { id: 2, stats: { status: 'sending' } } },
        },
      ],
    },
    {
      ref: '3',
      state: 'queued',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/3/stats',
          status: 200,
          response: { broadcast: { id: 3, stats: { status: 'scheduled' } } },
        },
      ],
    },
    {
      ref: '4',
      state: 'failed',
      exchanges: [
        {
          method: 'GET',
          path: '/broadcasts/4/stats',
          status: 200,
          response: { broadcast: { id: 4, stats: { status: 'cancelled' } } },
        },
      ],
    },
  ],
  byKey: {
    found: [
      {
        method: 'GET',
        path: '/broadcasts?per_page=1000',
        status: 200,
        response: {
          broadcasts: [{ id: 9, description: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2' }],
          pagination: { has_next_page: false },
        },
      },
      {
        method: 'GET',
        path: '/broadcasts/9/stats',
        status: 200,
        response: { broadcast: { id: 9, stats: { status: 'completed' } } },
      },
    ],
    missing: [
      {
        method: 'GET',
        path: '/broadcasts?per_page=1000',
        status: 200,
        response: { broadcasts: [], pagination: { has_next_page: false } },
      },
    ],
    later: [
      {
        method: 'GET',
        path: '/broadcasts?per_page=1000',
        status: 200,
        response: {
          broadcasts: [{ id: 1, description: 'issue:a' }],
          pagination: { has_next_page: true, end_cursor: 'c1' },
        },
      },
      {
        method: 'GET',
        path: '/broadcasts?per_page=1000&after=c1',
        status: 200,
        response: {
          broadcasts: [{ id: 9, description: 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2' }],
          pagination: { has_next_page: false },
        },
      },
      {
        method: 'GET',
        path: '/broadcasts/9/stats',
        status: 200,
        response: { broadcast: { id: 9, stats: { status: 'completed' } } },
      },
    ],
    endless: [1, 2, 3, 4, 5].map((n) => ({
      method: 'GET',
      path:
        n === 1 ? '/broadcasts?per_page=1000' : `/broadcasts?per_page=1000&after=c${String(n - 1)}`,
      status: 200,
      response: {
        broadcasts: [{ id: n, description: 'issue:a' }],
        pagination: { has_next_page: true, end_cursor: `c${String(n)}` },
      },
    })),
  },
  changes: {
    first: [
      {
        method: 'GET',
        path: '/subscribers?status=all&updated_after=2026-11-12T03%3A00%3A00Z&per_page=100',
        status: 200,
        response: {
          subscribers: [
            { id: 1, email_address: 'Ana@Example.com', state: 'cancelled' },
            { id: 2, email_address: 'bo@example.com', state: 'inactive' },
          ],
          pagination: { has_next_page: true, end_cursor: 'WzJd' },
        },
      },
    ],
    next: 'WzJd',
    events: 1,
  },
  webhook: async (at, tamper = false) => {
    const body = JSON.stringify({
      delivery_id: 123456,
      events: [
        {
          id: '9c2e1f3a-6b7d-4e8f-a1b2-c3d4e5f60718',
          type: 'subscriber.unsubscribed',
          created: '2026-11-13T09:59:00Z',
          data: {
            subscriber: { id: 987654, email_address: 'ana@example.com', state: 'cancelled' },
          },
        },
      ],
    });
    const t = String(Math.floor(at / 1000));
    const signature = await kitSignature(KIT_SECRET, t, body);
    return new Request('https://writer.example.com/api/hooks/kit', {
      method: 'POST',
      headers: { 'X-Kit-Signature': `t=${t},v1=${'0'.repeat(64)},v1=${signature}` },
      body: tamper ? body.replace('cancelled', 'active') : body,
    });
  },
  webhookEnv: {},
};

describe.each([resend, kit])('$name adapter contract', (h) => {
  const run = async <T>(
    exchanges: Exchange[],
    act: (p: EmailProvider) => Promise<T>,
  ): Promise<T> => {
    const mock = recordedMock(h.base, exchanges);
    const result = await act(h.make(mock.fetch));
    mock.done();
    return result;
  };

  it('adds a contact and returns its ref', async () => {
    expect(
      await run(h.upsert.exchanges, (p) =>
        p.upsertContact({ email: 'ana@example.com', subscriberId: 'S1' }),
      ),
    ).toEqual({ ref: h.upsert.ref });
  });

  it('removes a contact', async () => {
    await run(h.remove, (p) => p.removeContact('c_1', 'unsubscribed'));
  });

  it('creates a broadcast with the unsubscribe placeholder handled, and returns its ref', async () => {
    const result = await run(
      h.broadcast.exchanges,
      (p) => p.sendBroadcast?.(issue()) ?? Promise.reject(new Error('no sendBroadcast')),
    );
    expect(result.ref).toBe(h.broadcast.ref);
  });

  it('maps broadcast states by ref', async () => {
    for (const { ref, exchanges, state } of h.byRef) {
      expect(
        await run(exchanges, (p) => p.getBroadcast?.(ref) ?? Promise.reject(new Error())),
      ).toEqual({ state });
    }
  });

  it('finds a broadcast by its issue key, and reports a missing one as failed', async () => {
    const key = 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2';
    expect(
      await run(h.byKey.found, (p) => p.getBroadcast?.(key) ?? Promise.reject(new Error())),
    ).toEqual({ state: 'sent' });
    expect(
      await run(h.byKey.missing, (p) => p.getBroadcast?.(key) ?? Promise.reject(new Error())),
    ).toEqual({ state: 'failed' });
  });

  it('looks for a broadcast past the first page of the list', async () => {
    const key = 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2';
    expect(
      await run(h.byKey.later, (p) => p.getBroadcast?.(key) ?? Promise.reject(new Error())),
    ).toEqual({ state: 'sent' });
  });

  it('reports an unfinished search as an unknown outcome, never as failed', async () => {
    const key = 'issue:pm3fqk7c2xw5ze4tb6nd3ryla2';
    const error = await run(h.byKey.endless, (p) =>
      (p.getBroadcast?.(key) ?? Promise.reject(new Error())).catch((e: unknown) => e),
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).definite).toBe(false);
  });

  it('reads changes page by page', async () => {
    const page = await run(
      h.changes.first,
      (p) => p.listChanges?.('2026-11-12T03:00:00Z') ?? Promise.reject(new Error()),
    );
    expect(page.events).toHaveLength(h.changes.events);
    expect(page.events[0]).toMatchObject({ type: 'unsubscribed', email: 'ana@example.com' });
    expect(page.next).toBe(h.changes.next);
  });

  it('treats a refusal as definite and a timeout, 408, 5xx or network failure as unknown', async () => {
    const path = h.upsert.exchanges[0]?.path ?? '';
    const cases: [Partial<Exchange>, boolean][] = [
      [{ status: 422, response: { message: 'Invalid' } }, true],
      [{ status: 429, response: { message: 'Too many' } }, true],
      [{ status: 401, response: { message: 'Bad key' } }, true],
      [{ status: 408 }, false],
      [{ status: 500 }, false],
      [{ status: 503 }, false],
      [{ status: 0, networkError: true }, false],
    ];
    for (const [answer, definite] of cases) {
      const mock = recordedMock(h.base, [{ method: 'POST', path, status: 200, ...answer }]);
      const error = await h
        .make(mock.fetch)
        .upsertContact({ email: 'ana@example.com', subscriberId: 'S1' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).definite).toBe(definite);
    }
  });

  it('verifies webhooks: good events pass, a bad signature is 401, a stale one 400', async () => {
    const p = h.make(recordedMock(h.base, []).fetch);
    const events = await p.parseWebhook?.(await h.webhook(NOW.getTime()), h.webhookEnv);
    expect(events).toEqual([
      expect.objectContaining({ type: 'unsubscribed', email: 'ana@example.com' }),
    ]);
    const tampered = await p
      .parseWebhook?.(await h.webhook(NOW.getTime(), true), h.webhookEnv)
      .catch((e: unknown) => e);
    expect((tampered as ProviderError).status).toBe(401);
    const stale = await p
      .parseWebhook?.(await h.webhook(NOW.getTime() - 301_000), h.webhookEnv)
      .catch((e: unknown) => e);
    expect((stale as ProviderError).status).toBe(400);
    const bare = await p
      .parseWebhook?.(
        new Request('https://writer.example.com/api/hooks/x', { method: 'POST', body: '{}' }),
        h.webhookEnv,
      )
      .catch((e: unknown) => e);
    expect((bare as ProviderError).status).toBe(401);
  });
});

describe('Resend', () => {
  const make = (exchanges: Exchange[]) => {
    const mock = recordedMock('https://api.resend.com', exchanges);
    return { mock, p: resend.make(mock.fetch) };
  };

  it('updates a contact Resend already has and puts it back in the segment: three calls', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/contacts',
        status: 409,
        response: { name: 'validation_error', message: 'Contact already exists' },
      },
      {
        method: 'PATCH',
        path: '/contacts/ana%40example.com',
        body: { unsubscribed: false },
        status: 200,
        response: { object: 'contact', id: 'c_9' },
      },
      { method: 'POST', path: '/contacts/ana%40example.com/segments/seg_1', status: 200 },
    ]);
    expect(await p.upsertContact({ email: 'ana@example.com', subscriberId: 'S1' })).toEqual({
      ref: 'c_9',
    });
    mock.done();
  });

  it('takes a contact already in the segment as synced, so a retried upsert succeeds', async () => {
    // Resend doesn't document this answer (add-contact-to-segment); a conflict is taken as "already".
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/contacts',
        status: 409,
        response: { message: 'Contact already exists' },
      },
      {
        method: 'PATCH',
        path: '/contacts/ana%40example.com',
        status: 200,
        response: { id: 'c_9' },
      },
      {
        method: 'POST',
        path: '/contacts/ana%40example.com/segments/seg_1',
        status: 409,
        response: { message: 'Contact is already in this segment' },
      },
    ]);
    expect(await p.upsertContact({ email: 'ana@example.com', subscriberId: 'S1' })).toEqual({
      ref: 'c_9',
    });
    mock.done();
  });

  it('calls a broadcast found by name but with no id an unknown outcome', async () => {
    const { mock, p } = make([
      {
        method: 'GET',
        path: '/broadcasts?limit=100',
        status: 200,
        response: { has_more: false, data: [{ name: 'issue:x', status: 'draft' }] },
      },
    ]);
    const error = await p.getBroadcast?.('issue:x').catch((e: unknown) => e);
    expect(error).toMatchObject({ definite: false });
    // Nothing is sent to /broadcasts/undefined.
    expect(mock.seen.map((c) => c.path)).toEqual(['/broadcasts?limit=100']);
  });

  it('reports a refused key on a broadcast as definite, so nothing is thought sent', async () => {
    const { p } = make([
      {
        method: 'POST',
        path: '/broadcasts',
        status: 401,
        response: { message: 'Invalid API key' },
      },
    ]);
    const error = await p.sendBroadcast?.(issue()).catch((e: unknown) => e);
    expect(error).toMatchObject({ definite: true, status: 401 });
  });

  it('takes a signed webhook whose body is JSON but not an event as no events', async () => {
    const { p } = make([]);
    const at = String(Math.floor(NOW.getTime() / 1000));
    for (const body of ['null', '[]', '{"type":"email.bounced","data":{"to":[1]}}']) {
      const request = new Request('https://writer.example.com/api/hooks/resend', {
        method: 'POST',
        headers: {
          'svix-id': 'msg_1',
          'svix-timestamp': at,
          'svix-signature': await svixSignature(RESEND_SECRET, 'msg_1', at, body),
        },
        body,
      });
      expect(await p.parseWebhook?.(request, { PROVIDER_WEBHOOK_SECRET: RESEND_SECRET })).toEqual(
        [],
      );
    }
  });

  it('escapes the From name and builds the confirmation email', () => {
    expect(fromHeader({ ...SITE, fromName: 'A \\ B' })).toBe(
      '"A \\\\ B" <news@writer.example.com>',
    );
    const email = confirmationEmail('https://writer.example.com/api/confirm?t=01JBX.1.mac', SITE);
    expect(email.subject).toBe('Confirm your subscription to My site');
    expect(email.text).toBe(
      "Please confirm that you want new posts from My site by email.\n\nConfirm: https://writer.example.com/api/confirm?t=01JBX.1.mac\n\nThe link works for 7 days. If you didn't ask for this, ignore this email and nothing will happen.\n\nMy site · https://writer.example.com\n1 Example Street\nExample City\n",
    );
    expect(email.html).toContain('>Confirm my subscription</a>');
    expect(email.html).not.toContain('UNSUBSCRIBE');
  });

  it('keys each confirmation by its link, so a retry is sent once and a new link goes out', async () => {
    // Resend refuses a key reused with a different body for 24 hours (409 invalid_idempotent_request,
    // resend.com/docs/dashboard/emails/idempotency-keys), and each new link is a different body.
    const link = (expiry: number) =>
      `https://writer.example.com/api/confirm?t=01JBX8Q4M2C7RV5T9K3N6W0YZA.${String(expiry)}.mac`;
    const exchange = (expiry: number) => ({
      method: 'POST',
      path: '/emails',
      headers: { 'Idempotency-Key': `confirm:01JBX8Q4M2C7RV5T9K3N6W0YZA:${String(expiry)}` },
      status: 200,
      response: { id: 'e_1' },
    });
    const { mock, p } = make([exchange(1762999200), exchange(1762999200), exchange(1763006400)]);
    await p.sendConfirmation?.('ana@example.com', link(1762999200), SITE);
    await p.sendConfirmation?.('ana@example.com', link(1762999200), SITE);
    await p.sendConfirmation?.('ana@example.com', link(1763006400), SITE);
    mock.done();
    expect(mock.seen[0]?.body).toMatchObject({
      to: ['ana@example.com'],
      reply_to: 'ana@writer.example.com',
      subject: 'Confirm your subscription to My site',
    });
  });

  it('sends transactional email with its headers and idempotency key', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/emails',
        headers: { 'Idempotency-Key': 'test:p:abc' },
        status: 200,
        response: { id: 'e_2' },
      },
    ]);
    await p.sendTransactional?.({
      to: 'me@example.com',
      subject: 'S',
      html: '<p>H</p>',
      text: 'T',
      headers: { 'List-Unsubscribe': '<https://x.example.com/u>' },
      idempotencyKey: 'test:p:abc',
    });
    mock.done();
    expect(mock.seen[0]?.body).toEqual({
      from: '"Ana \\"the writer\\" Example" <news@writer.example.com>',
      to: ['me@example.com'],
      reply_to: 'ana@writer.example.com',
      subject: 'S',
      html: '<p>H</p>',
      text: 'T',
      headers: { 'List-Unsubscribe': '<https://x.example.com/u>' },
    });
  });

  it('re-subscribes a contact that already exists and adds it to the segment', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/contacts',
        status: 409,
        response: { name: 'validation_error', message: 'Contact already exists' },
      },
      {
        method: 'PATCH',
        path: '/contacts/ana%40example.com',
        body: { unsubscribed: false },
        status: 200,
        response: { object: 'contact', id: 'c_7' },
      },
      {
        method: 'POST',
        path: '/contacts/ana%40example.com/segments/seg_1',
        status: 200,
        response: { id: 'seg_1' },
      },
    ]);
    expect(await p.upsertContact({ email: 'ana@example.com', subscriberId: 'S' })).toEqual({
      ref: 'c_7',
    });
    mock.done();
  });

  it('treats an already-deleted contact as removed', async () => {
    const { mock, p } = make([
      {
        method: 'DELETE',
        path: '/contacts/c_1',
        status: 404,
        response: { name: 'not_found', message: 'Contact not found' },
      },
    ]);
    await p.removeContact('c_1', 'erased');
    mock.done();
  });

  it('calls an unknown broadcast state an unknown outcome', async () => {
    const { p } = make([
      {
        method: 'GET',
        path: '/broadcasts/b',
        status: 200,
        response: { id: 'b', status: 'mystery' },
      },
    ]);
    const error = await p.getBroadcast?.('b').catch((e: unknown) => e);
    expect((error as ProviderError).definite).toBe(false);
  });

  it('maps bounces, suppressions, complaints and deletions, ignoring other events', () => {
    const ev = (type: string, data: unknown) =>
      resendEvents({ type, created_at: '2026-11-13T09:00:00Z', data }, 'msg');
    expect(
      ev('email.bounced', { to: ['A@example.com', 'b@example.com'] }).map((e) => [
        e.id,
        e.type,
        e.email,
      ]),
    ).toEqual([
      ['msg:0', 'bounced', 'a@example.com'],
      ['msg:1', 'bounced', 'b@example.com'],
    ]);
    expect(ev('email.suppressed', { to: ['c@example.com'] })[0]?.type).toBe('bounced');
    expect(ev('email.complained', { to: ['d@example.com'] })[0]?.type).toBe('complained');
    expect(ev('contact.deleted', { id: 'c_1', email: 'e@example.com' })[0]).toMatchObject({
      type: 'unsubscribed',
      ref: 'c_1',
    });
    expect(ev('contact.updated', { email: 'f@example.com', unsubscribed: false })).toEqual([]);
    expect(ev('email.delivered', { to: ['g@example.com'] })).toEqual([]);
  });

  it('keeps calls at least 100 ms apart', async () => {
    let clock = 0;
    const waits: number[] = [];
    const mock = recordedMock('https://api.resend.com', [
      { method: 'DELETE', path: '/contacts/a', status: 200 },
      { method: 'DELETE', path: '/contacts/b', status: 200 },
    ]);
    const p = resendProvider({
      apiKey: 'k',
      segmentId: 's',
      site: SITE,
      version: '1',
      fetch: mock.fetch,
      clock: () => clock,
      sleep: (ms) => {
        waits.push(ms);
        clock += ms;
        return Promise.resolve();
      },
    });
    await Promise.all([p.removeContact('a', 'erased'), p.removeContact('b', 'erased')]);
    expect(waits).toEqual([100]);
  });
});

describe('Kit', () => {
  const make = (exchanges: Exchange[]) => {
    const mock = recordedMock('https://api.kit.com/v4', exchanges);
    return {
      mock,
      p: kitProvider({
        apiKey: 'kit_test',
        formId: '123',
        testTagId: '456',
        webhookSecret: () => Promise.resolve(KIT_SECRET),
        fetch: mock.fetch,
        sleep: () => Promise.resolve(),
        now: () => NOW,
      }),
    };
  };

  it('leaves an aborted or draft broadcast an unknown outcome, never a retry', async () => {
    // Kit stops an aborted send part way, so some readers may have it; a retry would send it twice.
    for (const status of ['aborted', 'draft']) {
      const { p } = make([
        {
          method: 'GET',
          path: '/broadcasts/5/stats',
          status: 200,
          response: { broadcast: { id: 5, stats: { status } } },
        },
      ]);
      const error = await p.getBroadcast?.('5').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).definite).toBe(false);
    }
  });

  it('takes a subscriber Kit no longer has as already removed', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/subscribers/42/unsubscribe',
        status: 404,
        response: { errors: ['Not Found'] },
      },
    ]);
    await p.removeContact('42', 'erased');
    mock.done();
  });

  it('calls a broadcast found by description but with no id an unknown outcome', async () => {
    const { mock, p } = make([
      {
        method: 'GET',
        path: '/broadcasts?per_page=1000',
        status: 200,
        response: {
          broadcasts: [{ description: 'issue:x' }],
          pagination: { has_next_page: false },
        },
      },
    ]);
    const error = await p.getBroadcast?.('issue:x').catch((e: unknown) => e);
    expect(error).toMatchObject({ definite: false });
    expect(mock.seen.map((c) => c.path)).toEqual(['/broadcasts?per_page=1000']);
  });

  it('refuses a test send without a test tag, before calling Kit', async () => {
    // Without the tag's filter, a test broadcast would go to every subscriber.
    for (const testTagId of ['', 'abc', '0']) {
      const mock = recordedMock('https://api.kit.com/v4', []);
      const p = kitProvider({
        apiKey: 'kit_test',
        formId: '123',
        testTagId,
        webhookSecret: () => Promise.resolve(KIT_SECRET),
        fetch: mock.fetch,
        sleep: () => Promise.resolve(),
        now: () => NOW,
      });
      const error = await p.sendBroadcast?.(issue({ kind: 'test' })).catch((e: unknown) => e);
      expect(error).toMatchObject({ definite: true });
      expect(mock.seen).toEqual([]);
    }
  });

  it('reports a rate limit on adding a subscriber as definite: Kit did nothing', async () => {
    const { p } = make([
      { method: 'POST', path: '/subscribers', status: 429, response: { errors: ['Slow down'] } },
    ]);
    const error = await p
      .upsertContact({ email: 'ana@example.com', subscriberId: 'S1' })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ definite: true, status: 429 });
  });

  it('says when Kit already holds the subscriber as having left (CP-0013)', async () => {
    // developers.kit.com/api-reference/subscribers/create-a-subscriber: an upsert that can't change
    // an existing subscriber's state; the answer carries `state`.
    for (const [state, ended] of [
      ['active', undefined],
      ['inactive', undefined],
      ['cancelled', 'unsubscribed'],
      ['bounced', 'bounced'],
      ['complained', 'complained'],
    ] as const) {
      const { mock, p } = make([
        {
          method: 'POST',
          path: '/subscribers',
          body: { email_address: 'ana@example.com', state: 'active' },
          status: 200,
          response: { subscriber: { id: 42, email_address: 'ana@example.com', state } },
        },
      ]);
      expect(await p.upsertContact({ email: 'ana@example.com', subscriberId: 'S1' })).toEqual(
        ended === undefined ? { ref: '42' } : { ref: '42', ended },
      );
      mock.done();
    }
  });

  it("maps Kit's documented delivery, with a numeric subscriber id, and skips what it can't read", () => {
    // developers.kit.com/webhooks/delivery-format: events carry a UUID id, `created` and
    // data.subscriber; the subscriber's id is a number in the examples.
    expect(
      kitEvents({
        delivery_id: 123456,
        events: [
          {
            id: '9c2e1f3a-6b7d-4e8f-a1b2-c3d4e5f60718',
            type: 'subscriber.unsubscribed',
            created: '2026-11-13T09:00:00Z',
            data: { subscriber: { id: 987654, email_address: ' Ana@Example.com ' } },
          },
          {
            id: 'x',
            type: 'subscriber.created',
            data: { subscriber: { id: 1, email_address: 'b@example.com' } },
          },
          { type: 'subscriber.bounced', data: { subscriber: { email_address: 'c@example.com' } } },
        ],
      }),
    ).toEqual([
      {
        id: '9c2e1f3a-6b7d-4e8f-a1b2-c3d4e5f60718',
        type: 'unsubscribed',
        email: 'ana@example.com',
        ref: '987654',
        at: '2026-11-13T09:00:00.000Z',
      },
    ]);
    expect([kitEvents(null), kitEvents({ events: 'no' })]).toEqual([[], []]);
  });

  it('asks Kit to send its own confirmation through the double opt-in form', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/subscribers',
        body: { email_address: 'ana@example.com', state: 'inactive' },
        status: 201,
        response: { subscriber: { id: 1 } },
      },
      {
        method: 'POST',
        path: '/forms/123/subscribers',
        body: {
          email_address: 'ana@example.com',
          referrer: 'https://writer.example.com/subscribe/',
        },
        status: 201,
        response: { subscriber: { id: 1 } },
      },
    ]);
    await p.sendConfirmation?.(
      'ana@example.com',
      'https://writer.example.com/api/confirm?t=unused',
      SITE,
    );
    mock.done();
  });

  it('sends tests to the test tag, and drops the shell footer', async () => {
    const { mock, p } = make([
      { method: 'GET', path: '/account', status: 200, response: { account: {} } },
      { method: 'POST', path: '/broadcasts', status: 201, response: { broadcast: { id: 5 } } },
    ]);
    await p.sendBroadcast?.(issue({ kind: 'test', key: 'test:p:abc' }));
    expect(mock.seen[1]?.body).toMatchObject({
      description: 'test:p:abc',
      subscriber_filter: [{ all: [{ type: 'tag', ids: [456] }] }],
      content: '<p>Hi</p>\n</table>',
    });
    expect(withoutFooter(HTML)).not.toContain('UNSUBSCRIBE');
  });

  it("sends from the site's address only when Kit lists it as a verified sender", async () => {
    // CP-0018 B1: an unverified, unknown or unreadable sender leaves Kit's default in place, so
    // the sender can never stop an issue.
    const cases: { account: Exchange; sender: string | undefined }[] = [
      {
        account: {
          method: 'GET',
          path: '/account',
          status: 200,
          response: {
            account: {
              sending_addresses: [{ email_address: 'NEWS@writer.example.com', is_verified: true }],
            },
          },
        },
        sender: 'news@writer.example.com',
      },
      {
        account: {
          method: 'GET',
          path: '/account',
          status: 200,
          response: {
            account: {
              sending_addresses: [
                { email_address: 'news@writer.example.com', status: 'pending', is_verified: false },
                { email_address: 'other@example.com', is_verified: true },
              ],
            },
          },
        },
        sender: undefined,
      },
      {
        account: { method: 'GET', path: '/account', status: 500, response: { error: 'down' } },
        sender: undefined,
      },
    ];
    for (const { account, sender } of cases) {
      const { mock, p } = make([
        account,
        { method: 'POST', path: '/broadcasts', status: 201, response: { broadcast: { id: 5 } } },
      ]);
      expect(await p.sendBroadcast?.(issue())).toEqual({ ref: '5' });
      const body = mock.seen.at(-1)?.body as Record<string, unknown>;
      expect(body.email_address).toBe(sender);
      mock.done();
    }
  });

  it('creates and deletes the webhook endpoint, keeping the secret Kit shows once', async () => {
    const { mock, p } = make([
      {
        method: 'POST',
        path: '/webhook_endpoints',
        body: {
          url: 'https://writer.example.com/api/hooks/kit',
          events: [
            'subscriber.activated',
            'subscriber.unsubscribed',
            'subscriber.bounced',
            'subscriber.complained',
          ],
        },
        status: 201,
        response: {
          webhook_endpoint: {
            id: 31,
            url: 'https://writer.example.com/api/hooks/kit',
            secret: 'whsec_abc',
          },
        },
      },
      { method: 'DELETE', path: '/webhook_endpoints/30', status: 204 },
    ]);
    expect(await p.createWebhookEndpoint('https://writer.example.com/api/hooks/kit')).toEqual({
      id: '31',
      url: 'https://writer.example.com/api/hooks/kit',
      secret: 'whsec_abc',
    });
    await p.deleteWebhookEndpoint('30');
    mock.done();
  });

  it('maps the four subscriber events and ignores the rest', () => {
    const events = kitEvents({
      delivery_id: 1,
      events: [
        {
          id: 'e1',
          type: 'subscriber.activated',
          created: '2026-11-13T09:00:00Z',
          data: { subscriber: { id: 5, email_address: 'A@example.com' } },
        },
        {
          id: 'e2',
          type: 'subscriber.bounced',
          created: '2026-11-13T09:00:00Z',
          data: { subscriber: { id: 6, email_address: 'b@example.com' } },
        },
        {
          id: 'e3',
          type: 'subscriber.complained',
          created: 'bad date',
          data: { subscriber: { id: 7, email_address: 'c@example.com' } },
        },
        {
          id: 'e4',
          type: 'subscriber.tag_added',
          data: { subscriber: { id: 8, email_address: 'd@example.com' } },
        },
      ],
    });
    expect(events.map((e) => [e.id, e.type, e.email, e.ref])).toEqual([
      ['e1', 'confirmed', 'a@example.com', '5'],
      ['e2', 'bounced', 'b@example.com', '6'],
      ['e3', 'complained', 'c@example.com', '7'],
    ]);
  });

  it('refuses webhooks while the Worker holds no secret', async () => {
    const mock = recordedMock('https://api.kit.com/v4', []);
    const p = kitProvider({
      apiKey: 'k',
      formId: '1',
      testTagId: '2',
      webhookSecret: () => Promise.resolve(null),
      fetch: mock.fetch,
      now: () => NOW,
    });
    const error = await p
      .parseWebhook?.(await kit.webhook(NOW.getTime()), {})
      .catch((e: unknown) => e);
    expect((error as ProviderError).status).toBe(401);
  });

  it('keeps calls at least 500 ms apart', async () => {
    let clock = 0;
    const waits: number[] = [];
    const mock = recordedMock('https://api.kit.com/v4', [
      { method: 'POST', path: '/subscribers/a/unsubscribe', status: 204 },
      { method: 'POST', path: '/subscribers/b/unsubscribe', status: 204 },
    ]);
    const p = kitProvider({
      apiKey: 'k',
      formId: '1',
      testTagId: '2',
      webhookSecret: () => Promise.resolve(null),
      fetch: mock.fetch,
      clock: () => clock,
      sleep: (ms) => {
        waits.push(ms);
        clock += ms;
        return Promise.resolve();
      },
    });
    await Promise.all([p.removeContact('a', 'erased'), p.removeContact('b', 'erased')]);
    expect(waits).toEqual([500]);
  });
});
