// Renewing the GitHub sign-in for the editor's own requests (token.ts). Sveltia renews its own.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { githubFetch, liveToken, renewToken } from '../src/cms/browser/token.js';

let stored: string | null;
let good: string;
let renewals: unknown[];
let told: unknown[];
let refused: number;

beforeEach(() => {
  good = 'ghu_new';
  renewals = [];
  told = [];
  refused = 0;
  stored = JSON.stringify({ login: 'ana', token: 'ghu_old', refreshToken: 'ghr_1' });
  vi.stubGlobal('localStorage', {
    getItem: () => stored,
    setItem: (_: string, value: string) => (stored = value),
  });
  let held: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, run: () => Promise<unknown>) => (held = held.then(run)) },
  });
  vi.stubGlobal(
    'StorageEvent',
    class extends Event {
      constructor(type: string, init: { key: string; newValue: string }) {
        super(type);
        told.push(JSON.parse(init.newValue));
      }
    },
  );
  vi.stubGlobal('dispatchEvent', () => true);
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    if (url === '/oauth/access_token') {
      renewals.push(JSON.parse(init.body as string));
      return Promise.resolve(
        renewals.length === 1
          ? Response.json({ access_token: 'ghu_new', refresh_token: 'ghr_2' })
          : Response.json({}, { status: 401 }),
      );
    }
    const sent = new Headers(init.headers).get('Authorization');
    if (sent !== `Bearer ${good}`) refused++;
    return Promise.resolve(new Response(sent, { status: sent === `Bearer ${good}` ? 200 : 401 }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const ask = (token = 'ghu_old') =>
  githubFetch('https://api.github.com/x', { headers: { Authorization: `Bearer ${token}` } });

it('renews an ended sign-in once, keeps it for Sveltia, and asks again', async () => {
  const answers = await Promise.all([ask(), ask(), ask()]);
  expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
  // A refresh token works once, so three requests that fail together share one renewal.
  expect(renewals).toEqual([{ grant_type: 'refresh_token', refresh_token: 'ghr_1' }]);
  const user = { login: 'ana', token: 'ghu_new', refreshToken: 'ghr_2' };
  expect(JSON.parse(stored ?? '')).toEqual(user);
  expect(told).toEqual([user]);
});

it('sends an ended token once, though the caller still holds it', async () => {
  stored = JSON.stringify({ token: 'ghu_held', refreshToken: 'ghr_1' });
  for (let i = 0; i < 5; i++) expect((await ask('ghu_held')).status).toBe(200);
  expect(refused).toBe(1);
  expect(renewals).toHaveLength(1);
});

it('takes the token Sveltia or another tab has renewed', async () => {
  stored = JSON.stringify({ token: 'ghu_new', refreshToken: 'ghr_2' });
  expect((await ask()).status).toBe(200);
  expect(renewals).toEqual([]);
});

it('leaves a refusal it can’t mend, and asks nothing for a token that doesn’t end', async () => {
  stored = JSON.stringify({ token: 'ghu_old' });
  expect((await ask()).status).toBe(401);
  expect(await renewToken('ghu_old')).toBeNull();
  expect(await liveToken()).toBe('ghu_old');
  expect(renewals).toEqual([]);
  stored = null;
  expect(await liveToken()).toBeNull();
});

it('gives the site’s Worker a token GitHub still takes', async () => {
  expect(await liveToken()).toBe('ghu_new');
  expect(await liveToken()).toBe('ghu_new');
  expect(renewals).toHaveLength(1);
});
