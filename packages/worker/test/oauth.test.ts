// GitHub sign-in (Writer and CMS tab, Sign-in; Interfaces tab, Worker API and Tokens and cookies).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, type Env } from '../src/index.js';
import { handoffHtml, handoffMessage } from '../src/pages/handoff.js';

const configured = {
  ASSETS: { fetch: () => Promise.resolve(new Response('static file')) },
  GITHUB_CLIENT_ID: 'Iv1.example',
  GITHUB_CLIENT_SECRET: 'secret-example',
} as unknown as Env;
const notConfigured: Env = { ...configured, GITHUB_CLIENT_ID: '' };
const ctx = { waitUntil: () => undefined } as unknown as ExecutionContext;

const worker = createWorker();
const call = (path: string, env: Env = configured, headers: Record<string, string> = {}) =>
  worker.fetch?.(
    new Request(`https://writer.example.com${path}`, { headers }) as never,
    env,
    ctx,
  ) as Promise<Response>;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /oauth/authorize', () => {
  it('redirects to GitHub with the state in an HttpOnly cookie', async () => {
    const response = await call(
      '/oauth/authorize?provider=github&site_id=writer.example.com&scope=repo,user',
    );
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.origin + location.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('Iv1.example');
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://writer.example.com/oauth/callback',
    );
    expect(location.searchParams.get('scope')).toBe('repo,user');
    const state = location.searchParams.get('state') ?? '';
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.headers.get('Set-Cookie')).toBe(
      `shell_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=600`,
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('makes a new state each time', async () => {
    const a = await call('/oauth/authorize?provider=github');
    const b = await call('/oauth/authorize?provider=github');
    expect(a.headers.get('Set-Cookie')).not.toBe(b.headers.get('Set-Cookie'));
  });

  it('refuses another provider with a 400 page', async () => {
    const response = await call('/oauth/authorize?provider=gitlab');
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('signs in with GitHub only');
  });

  it('tells the CMS when sign-in is not set up', async () => {
    const response = await call('/oauth/authorize?provider=github', notConfigured);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('press Connect GitHub in the editor');
  });
});

describe('GET /oauth/callback', () => {
  const withState = { Cookie: 'other=1; shell_oauth_state=abc123' };

  it('exchanges the code and hands the token to the CMS window', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ access_token: 'ghu_example', token_type: 'bearer' }));
    const response = await call('/oauth/callback?code=c0de&state=abc123', configured, withState);
    expect(response.status).toBe(200);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect((url as URL).href).toBe('https://github.com/login/oauth/access_token');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Accept')).toBe('application/json');
    expect(JSON.parse(init?.body as string)).toEqual({
      client_id: 'Iv1.example',
      client_secret: 'secret-example',
      code: 'c0de',
      redirect_uri: 'https://writer.example.com/oauth/callback',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const html = await response.text();
    expect(html).toContain(JSON.stringify(handoffMessage({ token: 'ghu_example' })));
    expect(response.headers.get('Set-Cookie')).toBe(
      'shell_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=0',
    );
  });

  it('sends the hand-off headers: a nonce policy and no opener policy (D24)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ access_token: 'ghu_example' }));
    const response = await call('/oauth/callback?code=c&state=abc123', configured, withState);
    const csp = response.headers.get('Content-Security-Policy') ?? '';
    const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
    expect(csp).toBe(
      `default-src 'none'; script-src 'nonce-${nonce ?? ''}'; frame-ancestors 'none'; base-uri 'none'`,
    );
    expect(nonce).toHaveLength(24);
    expect(await response.text()).toContain(`<script nonce="${nonce ?? ''}">`);
    expect(response.headers.get('Cross-Origin-Opener-Policy')).toBeNull();
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it.each([
    ['a wrong state', '/oauth/callback?code=c&state=wrong', withState, 'expired'],
    ['no cookie', '/oauth/callback?code=c&state=abc123', {}, 'expired'],
    ['no code', '/oauth/callback?state=abc123', withState, 'expired'],
    [
      'a cancelled sign-in',
      '/oauth/callback?error=access_denied&state=abc123',
      withState,
      'cancelled',
    ],
  ])('reports %s without calling GitHub', async (_, path, headers, word) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const html = await (await call(path, configured, headers)).text();
    expect(html).toContain('authorization:github:error:');
    expect(html).toContain(word);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a code GitHub refuses, and GitHub being unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({ error: 'bad_verification_code' }),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      await (await call('/oauth/callback?code=c&state=abc123', configured, withState)).text(),
    ).toContain("GitHub didn't accept the sign-in");
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network'));
    expect(
      await (await call('/oauth/callback?code=c&state=abc123', configured, withState)).text(),
    ).toContain("GitHub couldn't be reached");
  });
});

describe('the hand-off page', () => {
  it('keeps a message that holds </script> inside its script', () => {
    const html = handoffHtml({ error: '</script><img src=x onerror=alert(1)>' }, 'n0nce');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('<img');
  });

  /** Runs the page's script against a stand-in window and opener. */
  function run(result: Parameters<typeof handoffHtml>[0], opener: boolean) {
    const html = handoffHtml(result, 'n0nce');
    const code = /<script nonce="n0nce">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const sent: [unknown, string][] = [];
    const listeners: ((event: { source: unknown; origin: string; data: unknown }) => void)[] = [];
    const paragraph = { textContent: '' };
    const win = {
      opener: opener
        ? { postMessage: (data: unknown, origin: string) => sent.push([data, origin]) }
        : null,
      addEventListener: (_: string, listener: (typeof listeners)[number]) =>
        listeners.push(listener),
      removeEventListener: () => listeners.splice(0),
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the page's own script against stand-ins
    const script = new Function('window', 'document', 'location', code) as (
      ...args: unknown[]
    ) => void;
    script(win, { getElementById: () => paragraph }, { origin: 'https://writer.example.com' });
    const deliver = (
      data: unknown,
      origin = 'https://writer.example.com',
      source: unknown = win.opener,
    ) => {
      for (const listener of [...listeners]) listener({ source, origin, data });
    };
    return { sent, deliver, paragraph };
  }

  it('says authorizing first, then sends the token only after the CMS echoes it', () => {
    const { sent, deliver } = run({ token: 'ghu_example' }, true);
    expect(sent).toEqual([['authorizing:github', 'https://writer.example.com']]);
    deliver('authorizing:github', 'https://evil.example.org');
    deliver('something else');
    expect(sent).toHaveLength(1);
    deliver('authorizing:github');
    expect(sent[1]).toEqual([
      'authorization:github:success:{"provider":"github","token":"ghu_example"}',
      'https://writer.example.com',
    ]);
    deliver('authorizing:github');
    expect(sent).toHaveLength(2);
  });

  it('explains a lost opener instead of failing silently', () => {
    const { sent, paragraph } = run({ token: 'ghu_example' }, false);
    expect(sent).toEqual([]);
    expect(paragraph.textContent).toContain('lost its link to the editor');
  });
});

describe('POST /oauth/access_token', () => {
  const renew = (body: unknown, env: Env = configured, type = 'application/json') =>
    worker.fetch?.(
      new Request('https://writer.example.com/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': type },
        body: JSON.stringify(body),
      }) as never,
      env,
      ctx,
    ) as Promise<Response>;
  // As Sveltia sends it: it has no client ID to give.
  const asked = { grant_type: 'refresh_token', client_id: '', refresh_token: 'ghr_example1' };

  it('renews a sign-in with the app’s secret, which never leaves the Worker', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        access_token: 'ghu_new',
        refresh_token: 'ghr_new',
        expires_in: 28800,
        refresh_token_expires_in: 15897600,
      }),
    );
    const response = await renew(asked);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(await response.json()).toEqual({
      access_token: 'ghu_new',
      refresh_token: 'ghr_new',
      expires_in: 28800,
      token_type: 'bearer',
    });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect((url as URL).href).toBe('https://github.com/login/oauth/access_token');
    expect(JSON.parse(init?.body as string)).toEqual({
      client_id: 'Iv1.example',
      client_secret: 'secret-example',
      grant_type: 'refresh_token',
      refresh_token: 'ghr_example1',
    });
  });

  it('asks GitHub nothing for anything but a refresh token sent as JSON', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const body of [
      {},
      { ...asked, grant_type: 'authorization_code', code: 'c0de' },
      { ...asked, refresh_token: 'ghu_example' },
      { ...asked, refresh_token: ['ghr_example'] },
      { ...asked, refresh_token: `ghr_${'a'.repeat(300)}` },
    ])
      expect((await renew(body)).status).toBe(400);
    expect((await renew(asked, configured, 'text/plain')).status).toBe(415);
    expect((await renew(asked, notConfigured)).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await call('/oauth/access_token')).status).toBe(405);
  });

  it('says when the sign-in has ended, and when GitHub is out of reach', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ error: 'bad_refresh_token' }))
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockRejectedValueOnce(new Error('offline'));
    expect((await renew(asked)).status).toBe(401);
    expect((await renew(asked)).status).toBe(502);
    expect((await renew(asked)).status).toBe(502);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
