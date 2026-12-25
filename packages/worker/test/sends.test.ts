// Dispatcher steps 2 to 8 (§12.5; Worker and newsletter tab, The dispatcher; Alerts and monthly
// reminders): claims, issues, tests, queued confirmations, unsynced subscribers and the daily work.
import {
  ProviderError,
  resendProvider,
  type EmailProvider,
  type Issue,
  type KitProvider,
  type ProviderEvent,
  type TransactionalMessage,
} from '@shinuchi/providers';
import { describe, expect, it } from 'vitest';
import { raiseAlert, readAlerts } from '../src/alerts.js';
import type { PrivateItem } from '../src/bundle.js';
import { reminderText } from '../src/dispatcher/daily.js';
import { Budget } from '../src/budget.js';
import { context } from '../src/context.js';
import { runDispatcher } from '../src/dispatcher/run.js';
import { issues } from '../src/dispatcher/sends.js';
import type { Env } from '../src/index.js';
import { sqliteD1, type TestD1 } from './sqlite-d1.js';

const SITE = {
  title: 'My site',
  url: 'https://writer.example.com',
  language: 'en',
  postalAddress: '1 Road, Town',
  contactEmail: 'me@writer.example.com',
};
const NEWSLETTER = {
  enabled: true,
  provider: 'resend',
  fromName: '',
  fromEmail: 'news@writer.example.com',
  replyTo: '',
  defaultSend: true,
  testTo: 'test@writer.example.com',
  consentNotice: 'Notice',
  welcome: { enabled: false, subject: 'Welcome', body: '' },
  startedAt: '2026-11-01T00:00:00Z',
  maxConfirmationsPerDay: 3,
  providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '1', testTagId: '2' } },
};

const publicItem = (n: number) => ({
  key: `issue:post${String(n)}`,
  kind: 'issue',
  postId: `post${String(n)}`,
  url: `https://writer.example.com/p${String(n)}/`,
  publishedAt: `2026-11-1${String(n)}T03:30:00Z`,
  subject: `Post ${String(n)}`,
  preheader: 'P',
  html: `/_shell/email/post${String(n)}.html`,
  text: `/_shell/email/post${String(n)}.txt`,
  contentHash: 'aaaaaaaa',
});

const testItem = (n: number): PrivateItem => ({
  key: `test:draft${String(n)}:bbbbbbbb`,
  kind: 'test',
  postId: `draft${String(n)}`,
  url: `https://writer.example.com/d${String(n)}/`,
  publishedAt: '2026-11-12T03:30:00Z',
  subject: `[Test] Draft ${String(n)}`,
  preheader: 'P',
  html: '<a href="%%UNSUBSCRIBE_URL%%">Unsubscribe</a>',
  text: 'Unsubscribe: %%UNSUBSCRIBE_URL%%',
  contentHash: 'bbbbbbbb',
});

type Behaviour = 'ok' | 'definite' | 'auth' | 'forbidden' | 'unknown';

function fakeProvider(id: 'resend' | 'kit' = 'resend') {
  const log: { method: string; args: unknown[] }[] = [];
  const control = {
    broadcast: 'ok' as Behaviour,
    getBroadcast: 'sent' as 'sent' | 'failed' | 'throw',
    changes: [] as ProviderEvent[],
    webhook: 'ok' as 'ok' | 'unavailable',
    /** Addresses starting with this are refused for good (422). */
    refuse: '',
    /** Addresses starting with this already left at the provider (CP-0013). */
    left: '',
  };
  const refused = (email: string) =>
    control.refuse !== '' && email.startsWith(control.refuse)
      ? new ProviderError('Invalid address', true, 422)
      : null;
  const fail = (b: Behaviour) => {
    if (b === 'definite') throw new ProviderError('Invalid from address', true, 422);
    if (b === 'auth') throw new ProviderError('Bad key', true, 401);
    if (b === 'forbidden')
      throw new ProviderError(
        "POST /broadcasts: validation_error: Over your plan's limit.",
        true,
        403,
      );
    if (b === 'unknown') throw new ProviderError('timeout', false);
  };
  const provider: EmailProvider & Partial<KitProvider> = {
    id,
    capabilities: {
      mode: 'broadcast',
      confirmations: id === 'resend' ? 'shell' : 'provider',
      transactional: id === 'resend',
      contactLimit: id === 'resend' ? 1000 : 10000,
    },
    upsertContact: (c) => {
      log.push({ method: 'upsertContact', args: [c] });
      const error = refused(c.email);
      if (error !== null) return Promise.reject(error);
      const ref = `ref-${c.subscriberId}`;
      return Promise.resolve(
        control.left !== '' && c.email.startsWith(control.left)
          ? { ref, ended: 'unsubscribed' as const }
          : { ref },
      );
    },
    removeContact: (...args) => {
      log.push({ method: 'removeContact', args });
      return Promise.resolve();
    },
    sendConfirmation: (...args) => {
      log.push({ method: 'sendConfirmation', args });
      const error = refused(args[0]);
      return error === null ? Promise.resolve() : Promise.reject(error);
    },
    sendBroadcast: (issue: Issue) => {
      log.push({ method: 'sendBroadcast', args: [issue] });
      return new Promise((resolve) => {
        fail(control.broadcast);
        resolve({ ref: `b-${issue.postId}` });
      });
    },
    getBroadcast: (ref: string) => {
      log.push({ method: 'getBroadcast', args: [ref] });
      if (control.getBroadcast === 'throw')
        return Promise.reject(new ProviderError('still unknown', false));
      return Promise.resolve({ state: control.getBroadcast });
    },
    listChanges: (since: string, cursor?: string) => {
      log.push({ method: 'listChanges', args: [since, cursor] });
      return Promise.resolve({ events: control.changes });
    },
    ...(id === 'resend'
      ? {
          sendTransactional: (m: TransactionalMessage) => {
            log.push({ method: 'sendTransactional', args: [m] });
            return Promise.resolve();
          },
        }
      : {
          createWebhookEndpoint: (url: string) => {
            log.push({ method: 'createWebhookEndpoint', args: [url] });
            if (control.webhook === 'unavailable')
              return Promise.reject(new ProviderError('Unauthorized', true, 401));
            return Promise.resolve({ id: '31', url, secret: 'whsec_x' });
          },
          deleteWebhookEndpoint: (wid: string) => {
            log.push({ method: 'deleteWebhookEndpoint', args: [wid] });
            return Promise.resolve();
          },
        }),
  };
  return { provider, log, control };
}

function setup(
  options: {
    items?: PrivateItem[];
    publicItems?: ReturnType<typeof publicItem>[];
    newsletter?: Partial<typeof NEWSLETTER>;
    site?: Partial<typeof SITE>;
    provider?: 'resend' | 'kit' | null;
    at?: string;
    daily?: boolean;
  } = {},
) {
  const db = sqliteD1();
  const files = new Map<string, string>();
  const outbox = options.publicItems ?? [];
  files.set('/_shell/outbox.json', JSON.stringify({ version: 1, builtAt: 'x', items: outbox }));
  for (const item of outbox) {
    files.set(item.html, `<p>${item.subject}</p><a href="%%UNSUBSCRIBE_URL%%">u</a>`);
    files.set(item.text, `${item.subject}\nUnsubscribe: %%UNSUBSCRIBE_URL%%`);
  }
  const env = {
    DB: db,
    TOKEN_SECRET: 'x'.repeat(40),
    ASSETS: {
      fetch: (request: Request) => {
        const body = files.get(new URL(request.url).pathname);
        return Promise.resolve(
          body === undefined ? new Response('Not found', { status: 404 }) : new Response(body),
        );
      },
    },
  } as unknown as Env;
  let clock = Date.parse(options.at ?? '2026-11-13T10:00:00Z');
  const now = () => new Date(clock);
  const fake = options.provider === null ? null : fakeProvider(options.provider ?? 'resend');
  if (options.daily !== true) {
    db.query(
      "INSERT INTO state (key, value, updated_at) VALUES ('daily.last', ?, 'x')",
      new Date(clock).toISOString().slice(0, 10),
    );
  }
  const bundle = {
    nextScheduledAt: null,
    repo: 'owner/site',
    items: options.items ?? [],
    settings: {
      site: { ...SITE, ...options.site },
      newsletter: { ...NEWSLETTER, ...options.newsletter },
      consentNoticeVersion: 'abcd1234',
      modules: [],
    },
  };
  const run = () => runDispatcher(env, bundle, { now, provider: fake?.provider ?? null });
  const sends = () =>
    db.query(
      'SELECT key, kind, status, attempts, provider_ref, recipients, error FROM sends ORDER BY key',
    );
  const calls = (method: string) => fake?.log.filter((c) => c.method === method) ?? [];
  return {
    db,
    env,
    bundle,
    run,
    sends,
    calls,
    control: fake?.control,
    provider: fake?.provider,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

function seed(
  db: TestD1,
  id: string,
  email: string,
  status: string,
  extra: Record<string, string | null> = {},
) {
  db.query(
    "INSERT INTO subscribers (id, email, status, source, provider, provider_ref, created_at, confirm_sent_at, updated_at) VALUES (?, ?, ?, 'form:/', ?, ?, ?, ?, ?)",
    id,
    email,
    status,
    extra.provider ?? null,
    extra.provider_ref ?? null,
    extra.created_at ?? '2026-11-12T00:00:00Z',
    extra.confirm_sent_at ?? null,
    extra.updated_at ?? extra.created_at ?? '2026-11-12T00:00:00Z',
  );
  db.query('UPDATE counters SET value = value + 1 WHERE name = ?', `status:${status}`);
}

const minutes = (n: number) => n * 60_000;
const stepsOf = async (run: ReturnType<typeof runDispatcher>) => {
  const result = await run;
  return result.ran ? result.steps : [];
};

describe('issues', () => {
  it('sends a public issue once, with its built email, and records the ref and recipients', async () => {
    const t = setup({ publicItems: [publicItem(1)] });
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:resend', 812)");
    const result = await t.run();
    expect(result).toMatchObject({ steps: expect.arrayContaining(['issues:sent']) as unknown });
    const issue = t.calls('sendBroadcast')[0]?.args[0] as Issue;
    expect(issue).toMatchObject({
      key: 'issue:post1',
      subject: 'Post 1',
      html: '<p>Post 1</p><a href="%%UNSUBSCRIBE_URL%%">u</a>',
    });
    expect(issue.site.fromEmail).toBe('news@writer.example.com');
    expect(t.sends()).toEqual([
      {
        key: 'issue:post1',
        kind: 'issue',
        status: 'sent',
        attempts: 1,
        provider_ref: 'b-post1',
        recipients: 812,
        error: null,
      },
    ]);
    t.advance(minutes(15));
    await t.run();
    expect(t.calls('sendBroadcast')).toHaveLength(1);
  });

  it('sends unlisted issues from the bundle, oldest first, and at most 2 a day', async () => {
    const unlisted = {
      ...testItem(9),
      kind: 'issue' as const,
      key: 'issue:hidden',
      postId: 'hidden',
      publishedAt: '2026-11-10T00:00:00Z',
      subject: 'Hidden',
    };
    const t = setup({ publicItems: [publicItem(2), publicItem(1)], items: [unlisted] });
    await t.run();
    expect(t.calls('sendBroadcast').map((c) => (c.args[0] as Issue).key)).toEqual([
      'issue:hidden',
      'issue:post1',
    ]);
    t.advance(minutes(15));
    await t.run();
    expect(t.calls('sendBroadcast')).toHaveLength(2);
    t.advance(24 * 60 * minutes(1));
    await t.run();
    expect(t.calls('sendBroadcast').map((c) => (c.args[0] as Issue).key)).toContain('issue:post2');
  });

  it('holds every issue with a notice while the postal address or the provider key is missing', async () => {
    const noAddress = setup({ publicItems: [publicItem(1)], site: { postalAddress: '' } });
    await noAddress.run();
    expect(noAddress.calls('sendBroadcast')).toHaveLength(0);
    expect((await readAlerts(noAddress.db)).map((a) => a.kind)).toEqual(['held_no_address']);
    const noKey = setup({ publicItems: [publicItem(1)], provider: null });
    await noKey.run();
    expect(noKey.sends()).toEqual([]);
    expect((await readAlerts(noKey.db))[0]?.message).toBe(
      'Newsletters are on hold because the RESEND_API_KEY secret is missing.',
    );
  });

  it('retries a definite failure on later runs, 3 attempts in all, then raises a notice', async () => {
    const t = setup({ publicItems: [publicItem(1)] });
    if (t.control) t.control.broadcast = 'definite';
    for (let i = 0; i < 4; i++) {
      await t.run();
      t.advance(minutes(15));
    }
    expect(t.calls('sendBroadcast')).toHaveLength(3);
    expect(t.sends()[0]).toMatchObject({ status: 'failed', attempts: 3 });
    const alerts = await readAlerts(t.db);
    expect(alerts[0]?.kind).toBe('send_failed');
    expect(alerts[0]?.message).toContain('The newsletter for "Post 1" failed 3 times');
    // The notice is emailed to the contact address.
    expect(
      t.calls('sendTransactional').map((c) => (c.args[0] as TransactionalMessage).subject),
    ).toEqual([
      '[My site] The newsletter for "Post 1" failed 3 times, so the site won\'t try again.',
    ]);
    expect(alerts[0]?.message).toContain('Resend said: Invalid from address.');
    expect(alerts[0]?.message).toContain(
      "Saving the post again, or changing its time, won't send it.",
    );
  });

  it('raises provider_auth when the key is refused', async () => {
    const t = setup({ publicItems: [publicItem(1)] });
    if (t.control) t.control.broadcast = 'auth';
    await t.run();
    expect((await readAlerts(t.db)).map((a) => a.kind)).toContain('provider_auth');
  });

  it("reports a 403 in the provider's words, not as a bad key, and clears the notices once a send goes (CP-0018 A9, A10)", async () => {
    const t = setup({ publicItems: [publicItem(1)] });
    if (t.control) t.control.broadcast = 'forbidden';
    for (let i = 0; i < 3; i++) {
      await t.run();
      t.advance(minutes(15));
    }
    const alerts = await readAlerts(t.db);
    expect(alerts.map((a) => a.kind)).toEqual(['send_failed']);
    expect(alerts[0]?.message).toContain("Over your plan's limit.");

    // A key refusal and a hold, then the next issue goes out: both notices go, the failure stays.
    const later = setup({ publicItems: [publicItem(1), publicItem(2)] });
    if (later.control) later.control.broadcast = 'auth';
    await later.run();
    await raiseAlert(later.db, {
      kind: 'held_no_address',
      key: 'site',
      at: '2026-11-13T00:00:00Z',
      message: 'held',
    });
    expect((await readAlerts(later.db)).map((a) => a.kind).sort()).toEqual([
      'held_no_address',
      'provider_auth',
    ]);
    if (later.control) later.control.broadcast = 'ok';
    later.advance(minutes(15));
    await later.run();
    expect(later.sends().filter((r) => r.status === 'sent').length).toBeGreaterThan(0);
    expect((await readAlerts(later.db)).map((a) => a.kind)).toEqual([]);
  });

  it('asks about an unknown outcome: sent marks it sent, failed retries, still unknown needs attention', async () => {
    const sent = setup({ publicItems: [publicItem(1)] });
    if (sent.control) sent.control.broadcast = 'unknown';
    await sent.run();
    expect(sent.calls('getBroadcast').map((c) => c.args[0])).toEqual(['issue:post1']);
    expect(sent.sends()[0]?.status).toBe('sent');

    const failed = setup({ publicItems: [publicItem(1)] });
    if (failed.control) {
      failed.control.broadcast = 'unknown';
      failed.control.getBroadcast = 'failed';
    }
    await failed.run();
    expect(failed.sends()[0]?.status).toBe('failed');

    const unknown = setup({ publicItems: [publicItem(1)] });
    if (unknown.control) {
      unknown.control.broadcast = 'unknown';
      unknown.control.getBroadcast = 'throw';
    }
    await unknown.run();
    expect(unknown.sends()[0]?.status).toBe('needs_attention');
    expect((await readAlerts(unknown.db))[0]?.message).toContain(
      "may or may not have gone out, because Resend didn't answer",
    );
    unknown.advance(minutes(15));
    await unknown.run();
    expect(unknown.calls('sendBroadcast')).toHaveLength(1);
  });

  it('resolves a claim left by a run that died mid-send', async () => {
    const t = setup({ publicItems: [publicItem(1)] });
    t.db.query(
      "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES ('issue:post1', 'issue', 'post1', 'claimed', 1, 'resend', '2026-11-13T09:00:00.000Z')",
    );
    await t.run();
    expect(t.calls('getBroadcast').map((c) => c.args[0])).toEqual(['issue:post1']);
    expect(t.sends()[0]?.status).toBe('sent');
    expect(t.calls('sendBroadcast')).toHaveLength(0);
  });
});

describe('a send claimed before a provider switch', () => {
  const claimed =
    "INSERT INTO sends (key, kind, post_id, status, attempts, provider, claimed_at) VALUES ('issue:post1', 'issue', 'post1', 'claimed', 1, 'resend', '2026-11-13T09:00:00.000Z')";

  it('is never asked about or sent again at the new provider, and needs attention', async () => {
    const t = setup({
      publicItems: [publicItem(1)],
      provider: 'kit',
      newsletter: { provider: 'kit' },
    });
    t.db.query(claimed);
    if (t.control) t.control.getBroadcast = 'failed';
    await t.run();
    t.advance(minutes(15));
    await t.run();
    expect(t.calls('getBroadcast')).toHaveLength(0);
    expect(t.calls('sendBroadcast')).toHaveLength(0);
    expect(t.sends()[0]?.status).toBe('needs_attention');
    expect((await readAlerts(t.db)).find((a) => a.kind === 'needs_attention')?.message).toContain(
      "Check Resend's dashboard",
    );
  });

  it('records the new provider when a send that failed for certain is claimed again', async () => {
    const t = setup({
      publicItems: [publicItem(1)],
      provider: 'kit',
      newsletter: { provider: 'kit' },
    });
    t.db.query(claimed.replace("'claimed', 1", "'failed', 1"));
    await t.run();
    expect(t.db.query('SELECT status, provider FROM sends')).toEqual([
      { status: 'sent', provider: 'kit' },
    ]);
  });
});

describe('a large outbox', () => {
  it('looks up more than 100 keys within one query’s parameters', async () => {
    const publicItems = Array.from({ length: 101 }, (_, i) => ({
      ...publicItem(1),
      key: `issue:many${String(i)}`,
      postId: `many${String(i)}`,
    }));
    const t = setup({ publicItems });
    await t.run();
    expect(t.calls('sendBroadcast')).toHaveLength(2);
  });
});

describe('tests', () => {
  it('sends each test once through Resend, keyed by its key, with a harmless unsubscribe link', async () => {
    const t = setup({ items: [testItem(1)], newsletter: { enabled: false } });
    await t.run();
    expect(t.calls('sendTransactional').map((c) => c.args[0])).toEqual([
      {
        to: 'test@writer.example.com',
        subject: '[Test] Draft 1',
        html: '<a href="https://writer.example.com/subscribe/">Unsubscribe</a>',
        text: 'Unsubscribe: https://writer.example.com/subscribe/',
        idempotencyKey: 'test:draft1:bbbbbbbb',
      },
    ]);
    expect(t.sends()[0]).toMatchObject({ kind: 'test', status: 'sent' });
    t.advance(minutes(15));
    await t.run();
    expect(t.calls('sendTransactional')).toHaveLength(1);
  });

  it('always has room to look up an unknown outcome, so it is never given up on unasked', async () => {
    // Whatever the budget has left when a send starts, a timed-out send is looked up, not abandoned.
    for (let left = 8; left <= 24; left++) {
      const t = setup({ publicItems: [publicItem(1)] });
      if (t.control === undefined || t.provider === undefined) return;
      t.control.broadcast = 'unknown';
      t.control.getBroadcast = 'failed';
      const budget = new Budget(40, 20_000);
      budget.count(40 - left);
      const now = () => new Date('2026-11-13T10:00:00Z');
      const env = budget.env(t.env);
      const ctx = context({
        env,
        secrets: env,
        bundle: t.bundle,
        now,
        budget,
        provider: t.provider,
      });
      await issues(ctx);
      const stuck = t.sends().filter((row) => row.status === 'needs_attention');
      expect(stuck, `with ${String(left)} calls left`).toEqual([]);
    }
  });

  it('sends tests with Kit as a broadcast to the test tag', async () => {
    const t = setup({ items: [testItem(1)], provider: 'kit', newsletter: { provider: 'kit' } });
    await t.run();
    expect((t.calls('sendBroadcast')[0]?.args[0] as Issue).kind).toBe('test');
  });

  it('sends Kit tests with no Test address, and holds them without a test tag (CP-0018 A5)', async () => {
    const kit = { provider: 'kit' as const, testTo: '' };
    const t = setup({ items: [testItem(1)], provider: 'kit', newsletter: kit });
    await t.run();
    expect(t.calls('sendBroadcast')).toHaveLength(1);
    const untagged = setup({
      items: [testItem(1)],
      provider: 'kit',
      newsletter: {
        ...kit,
        testTo: 'test@writer.example.com',
        providerOptions: { resend: { segmentId: 'seg' }, kit: { formId: '1', testTagId: '' } },
      },
    });
    await untagged.run();
    expect(untagged.calls('sendBroadcast')).toHaveLength(0);
  });
});

describe('queued confirmations and unsynced subscribers', () => {
  it("sends waiting confirmations within the day's cap, oldest first", async () => {
    const t = setup();
    for (let i = 0; i < 5; i++)
      seed(t.db, `01JBX8Q4M2C7RV5T9K3N6W0YZ${String(i)}`, `p${String(i)}@example.com`, 'pending', {
        created_at: `2026-11-12T0${String(i)}:00:00Z`,
      });
    t.db.query("INSERT INTO counters (name, value) VALUES ('confirmations:2026-11-13', 1)");
    await t.run();
    expect(t.calls('sendConfirmation').map((c) => c.args[0])).toEqual([
      'p0@example.com',
      'p1@example.com',
    ]);
    expect(
      t.db.query("SELECT value FROM counters WHERE name = 'confirmations:2026-11-13'")[0]?.value,
    ).toBe(3);
  });

  it('moves past confirmations the provider refuses for good, so later ones still go', async () => {
    const t = setup();
    if (t.control === undefined) return;
    t.control.refuse = 'bad';
    // Three a day fit the cap; refused ones don't count toward it.
    for (let i = 0; i < 7; i++)
      seed(
        t.db,
        `C${String(i).padStart(2, '0')}`,
        `${i < 5 ? 'bad' : 'good'}${String(i)}@example.com`,
        'pending',
        {
          created_at: `2026-11-12T00:${String(i).padStart(2, '0')}:00Z`,
        },
      );
    for (let run = 0; run < 4; run++) {
      await t.run();
      t.advance(minutes(15));
    }
    const sentTo = t.calls('sendConfirmation').map((c) => c.args[0] as string);
    expect(sentTo.filter((to) => to.startsWith('good'))).toEqual([
      'good5@example.com',
      'good6@example.com',
    ]);
  });

  it('retries a Kit confirmation that failed, once it has waited 10 minutes', async () => {
    const t = setup({ provider: 'kit', newsletter: { provider: 'kit' } });
    seed(t.db, 'K1', 'kit@example.com', 'pending', { created_at: '2026-11-13T09:00:00Z' });
    seed(t.db, 'K2', 'fresh@example.com', 'pending', { created_at: '2026-11-13T09:55:00Z' });
    await t.run();
    expect(t.calls('sendConfirmation').map((c) => c.args[0])).toEqual(['kit@example.com']);
  });

  it('moves past contacts the provider refuses for good, so later ones still sync', async () => {
    const t = setup();
    if (t.control === undefined) return;
    t.control.refuse = 'bad';
    for (let i = 0; i < 10; i++)
      seed(t.db, `S${String(i).padStart(2, '0')}`, `bad${String(i)}@example.com`, 'active');
    seed(t.db, 'S99', 'good@example.com', 'active');
    await t.run();
    t.advance(minutes(15));
    await t.run();
    expect(
      t.db.query("SELECT provider_ref FROM subscribers WHERE id = 'S99'")[0]?.provider_ref,
    ).toBe('ref-S99');
  });

  it('records a subscriber the provider holds as having left as left, with its ref (CP-0013)', async () => {
    const t = setup({ provider: 'kit', newsletter: { provider: 'kit' } });
    if (t.control === undefined) return;
    t.control.left = 'gone';
    seed(t.db, 'S1', 'gone@example.com', 'active', { provider: 'kit' });
    seed(t.db, 'S2', 'here@example.com', 'active', { provider: 'kit' });
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:kit', 2)");
    await t.run();
    expect(t.db.query('SELECT id, status, provider_ref FROM subscribers ORDER BY id')).toEqual([
      { id: 'S1', status: 'unsubscribed', provider_ref: 'ref-S1' },
      { id: 'S2', status: 'active', provider_ref: 'ref-S2' },
    ]);
    expect(
      t.db.query("SELECT type, evidence FROM consent_events WHERE subscriber_id = 'S1'"),
    ).toEqual([{ type: 'withdrawn', evidence: '{"provider_state":"unsubscribed"}' }]);
    expect(
      t.db.query(
        "SELECT name, value FROM counters WHERE name IN ('status:active', 'status:unsubscribed', 'active_provider:kit') ORDER BY name",
      ),
    ).toEqual([
      { name: 'active_provider:kit', value: 1 },
      { name: 'status:active', value: 1 },
      { name: 'status:unsubscribed', value: 1 },
    ]);
  });

  it('leaves a row still at the old provider for the switch, which reads its withdrawals first', async () => {
    const t = setup({ provider: 'kit', newsletter: { provider: 'kit' } });
    seed(t.db, 'S1', 'old@example.com', 'active', { provider: 'resend' });
    seed(t.db, 'S2', 'new@example.com', 'active', { provider: 'kit' });
    await runDispatcher(t.env, t.bundle, {
      now: () => new Date('2026-11-13T10:00:00Z'),
      provider: t.provider ?? null,
      adapter: (id) => (id === 'resend' ? fakeProvider('resend').provider : null),
    });
    expect(t.calls('upsertContact').map((c) => (c.args[0] as { email: string }).email)).toEqual([
      'new@example.com',
    ]);
  });

  it('moves a row to the provider it syncs to when the old one has no key left', async () => {
    const t = setup({ provider: 'kit', newsletter: { provider: 'kit' } });
    seed(t.db, 'S1', 'old@example.com', 'active', { provider: 'resend' });
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:resend', 1)");
    await t.run();
    expect(t.db.query('SELECT provider, provider_ref FROM subscribers')).toEqual([
      { provider: 'kit', provider_ref: 'ref-S1' },
    ]);
    expect(
      t.db.query("SELECT name, value FROM counters WHERE name LIKE 'active_%' ORDER BY name"),
    ).toEqual([
      { name: 'active_provider:kit', value: 1 },
      { name: 'active_provider:resend', value: 0 },
    ]);
  });

  it('gives active subscribers without a provider ref one, 10 a run', async () => {
    const t = setup();
    for (let i = 0; i < 12; i++)
      seed(t.db, `S${String(i).padStart(2, '0')}`, `a${String(i)}@example.com`, 'active');
    await t.run();
    expect(t.calls('upsertContact')).toHaveLength(10);
    expect(
      t.db.query('SELECT COUNT(*) AS n FROM subscribers WHERE provider_ref IS NULL')[0]?.n,
    ).toBe(2);
  });

  it('charges the calls really made, so contacts the provider already has stay in budget', async () => {
    const t = setup();
    for (let i = 0; i < 12; i++)
      seed(t.db, `S${String(i).padStart(2, '0')}`, `a${String(i)}@example.com`, 'active');
    let calls = 0;
    // Resend answers 409 for a contact it has; the adapter then updates it and adds it to the segment.
    const provider = resendProvider({
      apiKey: 're_x',
      segmentId: 'seg',
      site: { ...SITE, fromName: 'A', fromEmail: 'news@writer.example.com' },
      version: '1.0.0',
      sleep: () => Promise.resolve(),
      fetch: ((input: string, init?: RequestInit) => {
        calls += 1;
        return Promise.resolve(
          init?.method === 'POST' && input === 'https://api.resend.com/contacts'
            ? Response.json({ message: 'Contact already exists' }, { status: 409 })
            : Response.json({ id: 'c_1' }),
        );
      }) as typeof fetch,
    });
    const before = t.db.calls;
    const result = await runDispatcher(t.env, t.bundle, {
      now: () => new Date('2026-11-13T10:00:00Z'),
      provider,
      providerCalls: () => calls,
    });
    // The budget never counts fewer calls than were made, so a busier run still stops in time.
    expect(result.ran && result.calls).toBeGreaterThanOrEqual(t.db.calls - before + calls);
    expect(t.db.calls - before + calls).toBeLessThanOrEqual(40);
    expect(calls).toBe(30);
  });
});

describe('the daily work', () => {
  it('runs once a day after 03:00 UTC: prunes old pending rows, buckets and counters', async () => {
    const t = setup({ daily: true, at: '2026-11-13T02:45:00Z' });
    seed(t.db, 'OLD', 'old@example.com', 'pending', { created_at: '2026-11-01T00:00:00Z' });
    seed(t.db, 'NEW', 'new@example.com', 'pending', { created_at: '2026-11-12T00:00:00Z' });
    // Subscribed in March, asked again yesterday: unconfirmed for one day, not eight months.
    seed(t.db, 'BACK', 'back@example.com', 'pending', {
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-11-12T00:00:00Z',
    });
    t.db.query(
      "INSERT INTO consent_events (subscriber_id, type, at) VALUES ('OLD', 'requested', 'x')",
    );
    t.db.query(
      "INSERT INTO rate_buckets (bucket, count, expires_at) VALUES ('ip:a', 1, '2026-11-12T00:00:00Z'), ('ip:b', 1, '2026-11-14T00:00:00Z')",
    );
    t.db.query(
      "INSERT INTO counters (name, value) VALUES ('confirmations:2026-11-10', 5), ('confirmations:2026-11-12', 2)",
    );
    expect(await stepsOf(t.run())).toContain('daily:none');
    t.advance(minutes(20));
    expect(await stepsOf(t.run())).toContain('daily:done');
    expect(t.db.query('SELECT id FROM subscribers ORDER BY id').map((r) => r.id)).toEqual([
      'BACK',
      'NEW',
    ]);
    expect(t.db.query("SELECT value FROM counters WHERE name = 'status:pending'")[0]?.value).toBe(
      2,
    );
    expect(t.db.query('SELECT COUNT(*) AS n FROM consent_events')[0]?.n).toBe(0);
    expect(t.db.query('SELECT bucket FROM rate_buckets').map((r) => r.bucket)).toEqual(['ip:b']);
    // Two days are kept; today's comes from the confirmation this run sent to new@example.com.
    expect(
      t.db.query("SELECT name FROM counters WHERE name LIKE 'confirmations:%'").map((r) => r.name),
    ).toEqual(['confirmations:2026-11-12', 'confirmations:2026-11-13']);
    t.advance(minutes(15));
    expect(await stepsOf(t.run())).toContain('daily:none');
  });

  it('reconciles provider changes and, with Resend, deletes each unsubscribed contact', async () => {
    const t = setup({ daily: true });
    seed(t.db, 'A', 'ana@example.com', 'active', { provider: 'resend', provider_ref: 'c1' });
    if (t.control)
      t.control.changes = [
        { id: 'reconcile:c1', type: 'unsubscribed', email: 'ana@example.com', ref: 'c1', at: '' },
      ];
    await t.run();
    expect(t.calls('listChanges')[0]?.args).toEqual(['2026-11-01T00:00:00Z', undefined]);
    expect(t.db.query("SELECT status FROM subscribers WHERE id = 'A'")[0]?.status).toBe(
      'unsubscribed',
    );
    expect(t.calls('removeContact').map((c) => c.args)).toEqual([['c1', 'unsubscribed']]);
    expect(
      t.db.query("SELECT value FROM state WHERE key = 'reconcile.resend.since'")[0]?.value,
    ).toBe('2026-11-13T10:00:00.000Z');
  });

  it('keeps a reconcile’s starting time when it finishes on a later run', async () => {
    const t = setup({ daily: true });
    if (t.provider === undefined) return;
    // Each page costs enough calls that one run can't read them all.
    let pages = 0;
    t.provider.listChanges = (_since, cursor) => {
      pages += 1;
      const n = Number(cursor ?? 0);
      return Promise.resolve({
        events: [{ id: String(n), type: 'unsubscribed', email: 'x@example.com', at: '' }],
        ...(n < 29 ? { next: String(n + 1) } : {}),
      });
    };
    await t.run();
    expect(pages).toBeLessThan(30);
    for (let i = 0; i < 4; i++) {
      t.advance(minutes(15));
      await t.run();
    }
    expect(pages).toBe(30);
    expect(
      t.db.query("SELECT value FROM state WHERE key = 'reconcile.resend.since'")[0]?.value,
    ).toBe('2026-11-13T10:00:00.000Z');
  });

  it('raises the contact-limit notice at 90%, once, until the list falls below 80%', async () => {
    const t = setup({ daily: true });
    t.db.query("INSERT INTO counters (name, value) VALUES ('active_provider:resend', 905)");
    await t.run();
    const alerts = await readAlerts(t.db);
    expect(alerts.find((a) => a.kind === 'contact_limit')?.message).toBe(
      "Your list has 905 contacts, 90% of Resend's free limit of 1,000. Plan the next step: Kit's free plan, or a paid plan at Resend.",
    );
    expect(t.db.query("SELECT value FROM state WHERE key = 'limit.resend'")[0]?.value).toBe(
      'notified',
    );
  });

  it('holds the backup reminder until the site has its address and a subscriber (CP-0018 A9)', async () => {
    const empty = setup({ daily: true });
    empty.db.query("UPDATE counters SET value = 0 WHERE name = 'status:active'");
    await empty.run();
    expect(empty.calls('sendTransactional').some((c) => JSON.stringify(c).includes('backup'))).toBe(
      false,
    );
    expect(empty.db.query("SELECT value FROM state WHERE key = 'backup.last'")).toEqual([]);
    const unnamed = setup({ daily: true, site: { url: 'https://example.com' } });
    unnamed.db.query("UPDATE counters SET value = 5 WHERE name = 'status:active'");
    await unnamed.run();
    expect(unnamed.db.query("SELECT value FROM state WHERE key = 'backup.last'")).toEqual([]);
  });

  it('emails the backup reminder on the first daily run of a month', async () => {
    const t = setup({ daily: true });
    t.db.query("UPDATE counters SET value = 812 WHERE name = 'status:active'");
    await t.run();
    const reminder = t
      .calls('sendTransactional')
      .map((c) => c.args[0] as TransactionalMessage)
      .find((m) => m.subject.includes('backup'));
    expect(reminder).toMatchObject({
      to: 'me@writer.example.com',
      subject: '[My site] Monthly backup reminder',
      idempotencyKey: 'backup:2026-11',
    });
    expect(reminder?.text).toBe(reminderText(SITE, 'owner/site', 812));
    expect(reminder?.text).toContain('download https://github.com/owner/site/archive/HEAD.zip');
    expect(reminder?.text).toContain('You have 812 active subscribers.');
    expect(t.db.query("SELECT value FROM state WHERE key = 'backup.last'")[0]?.value).toBe(
      '2026-11',
    );
  });

  it("creates Kit's webhook endpoint and keeps its secret, or records that the plan has none", async () => {
    const t = setup({ daily: true, provider: 'kit', newsletter: { provider: 'kit' } });
    t.db.query("UPDATE counters SET value = 3 WHERE name = 'status:active'");
    await t.run();
    expect(t.calls('createWebhookEndpoint').map((c) => c.args[0])).toEqual([
      'https://writer.example.com/api/hooks/kit',
    ]);
    expect(
      JSON.parse(String(t.db.query("SELECT value FROM state WHERE key = 'kit.webhook'")[0]?.value)),
    ).toEqual({
      id: '31',
      url: 'https://writer.example.com/api/hooks/kit',
      secret: 'whsec_x',
    });
    // With Kit, the backup reminder shows in /admin instead of an email.
    expect((await readAlerts(t.db)).map((a) => a.kind)).toContain('backup_reminder');

    const none = setup({ daily: true, provider: 'kit', newsletter: { provider: 'kit' } });
    if (none.control) none.control.webhook = 'unavailable';
    await none.run();
    expect(
      JSON.parse(
        String(none.db.query("SELECT value FROM state WHERE key = 'kit.webhook'")[0]?.value),
      ),
    ).toMatchObject({ unavailable: true });
    expect((await readAlerts(none.db)).map((a) => a.kind)).toContain('kit_webhooks_unavailable');
  });
});

describe('the budget', () => {
  it('stays within 40 counted calls however much work waits, and finishes it on later runs', async () => {
    const t = setup({
      daily: true,
      items: Array.from({ length: 10 }, (_, i) => testItem(i)),
      publicItems: [publicItem(1), publicItem(2)],
    });
    for (let i = 0; i < 30; i++)
      seed(t.db, `P${String(i).padStart(2, '0')}`, `q${String(i)}@example.com`, 'pending');
    for (let i = 0; i < 15; i++)
      seed(t.db, `A${String(i).padStart(2, '0')}`, `a${String(i)}@example.com`, 'active');
    const before = t.db.calls;
    const first = await t.run();
    expect(first.ran && first.calls).toBeLessThanOrEqual(40);
    expect(t.db.calls - before).toBeLessThanOrEqual(40);
    for (let i = 0; i < 6; i++) {
      t.advance(minutes(15));
      const next = await t.run();
      expect(next.ran && next.calls).toBeLessThanOrEqual(40);
    }
    expect(
      t
        .calls('sendTransactional')
        .filter((c) => (c.args[0] as TransactionalMessage).subject.startsWith('[Test]')),
    ).toHaveLength(10);
    expect(t.calls('sendBroadcast')).toHaveLength(2);
  });
});
