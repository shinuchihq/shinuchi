// Webhook upkeep (Worker and newsletter tab, Resend adapter and Kit adapter: Webhooks): one address
// rule and one set of steps, for setup and the daily work, Resend and Kit.
import { describe, expect, it } from 'vitest';
import { getState } from '../src/db.js';
import { pointWebhook, readWebhook, webhookUrl } from '../src/webhooks.js';
import { sqliteD1 } from './sqlite-d1.js';

const bundle = (url: string) =>
  ({ settings: { site: { url } } }) as unknown as Parameters<typeof webhookUrl>[0];

describe('webhook upkeep', () => {
  it('points at the site, or before the site has an address at the request, else nowhere', () => {
    expect(webhookUrl(bundle('https://writer.example.org'), 'kit')).toBe(
      'https://writer.example.org/api/hooks/kit',
    );
    expect(webhookUrl(bundle('https://example.com'), 'resend', 'https://a.workers.dev')).toBe(
      'https://a.workers.dev/api/hooks/resend',
    );
    expect(webhookUrl(bundle('https://example.com'), 'resend')).toBeNull();
  });

  it('reads a stored webhook, or nothing from a missing or broken one', () => {
    expect(readWebhook('{"id":"w1","url":"u"}')).toEqual({ id: 'w1', url: 'u' });
    expect([readWebhook(null), readWebhook('not json'), readWebhook('3')]).toEqual([{}, {}, {}]);
  });

  it('makes a new webhook when the address changed, removes the older one and stores the new', async () => {
    const db = sqliteD1();
    const log: string[] = [];
    const point = (stored: { id?: string; url?: string; unavailable?: boolean }, url: string) =>
      pointWebhook({
        db,
        key: 'resend.webhook',
        stored,
        url,
        at: '2026-11-13T10:00:00Z',
        make: (to) => {
          log.push(`make ${to}`);
          return Promise.resolve({ id: 'w2', url: to, secret: 's' });
        },
        remove: (id) => {
          log.push(`remove ${id}`);
          return Promise.reject(new Error('gone already'));
        },
      });
    expect(
      await point({ id: 'w1', url: 'https://a/api/hooks/resend' }, 'https://a/api/hooks/resend'),
    ).toBe(false);
    expect(
      await point({ id: 'w1', url: 'https://old/api/hooks/resend' }, 'https://a/api/hooks/resend'),
    ).toBe(true);
    // Kit's "unavailable" is asked again even at the same address.
    expect(
      await point(
        { url: 'https://a/api/hooks/resend', unavailable: true },
        'https://a/api/hooks/resend',
      ),
    ).toBe(true);
    expect(log).toEqual([
      'make https://a/api/hooks/resend',
      'remove w1',
      'make https://a/api/hooks/resend',
    ]);
    expect(readWebhook(await getState(db, 'resend.webhook'))).toEqual({
      id: 'w2',
      url: 'https://a/api/hooks/resend',
      secret: 's',
    });
  });
});
