// GitHub sign-in for the CMS (Writer and CMS tab, Sign-in; §9.1, §13.1): a port of Sveltia CMS
// Authenticator's flow, so no outside sign-in service is involved. The state sits in an HttpOnly
// cookie, and the token is handed only to the site's own origin (§15.1).
import { base64url, equalInConstantTime, randomBytes } from '../crypto.js';
import { setState } from '../db.js';
import type { WorkerHandler } from '../env.js';
import { cookie, json, jsonError, readJsonObject } from '../http.js';
import { handoffPage, plainPage } from '../pages/handoff.js';
import { resolveEnv, signInReady } from '../stored.js';

export const STATE_COOKIE = 'shell_oauth_state';
const STATE_ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax; Path=/oauth';
const GITHUB = 'https://github.com';
const TIMEOUT_MS = 10_000;

const MESSAGES = {
  notSetUp:
    "Sign-in isn't set up yet. Close this window, then press Connect GitHub in the editor at /admin.",
  cancelled: 'Sign-in was cancelled on GitHub. Close this window and try again.',
  expired:
    'This sign-in expired or was started in another window. Close this window and sign in again.',
  github: "GitHub didn't accept the sign-in. Close this window and try again.",
  unreachable: "GitHub couldn't be reached. Close this window and try again in a minute.",
} as const;

/** GET /oauth/authorize?provider=github&site_id=…&scope=…, as Sveltia sends it. */
export const authorize: WorkerHandler = async (request, given) => {
  const url = new URL(request.url);
  if (url.searchParams.get('provider') !== 'github') {
    return plainPage('This site signs in with GitHub only. Close this window and try again.', 400);
  }
  // The secrets, or the app from Connect GitHub (CP-0004).
  const env = await resolveEnv(given, ['github']);
  if (!signInReady(env)) return handoffPage({ error: MESSAGES.notSetUp });
  const state = base64url(randomBytes(32));
  const target = new URL('/login/oauth/authorize', GITHUB);
  target.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID ?? '',
    redirect_uri: `${url.origin}/oauth/callback`,
    state,
    // A GitHub App ignores the scope; its permissions come from the app's settings (§9.1).
    scope: url.searchParams.get('scope') ?? 'repo',
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      'Set-Cookie': cookie(STATE_COOKIE, state, `${STATE_ATTRIBUTES}; Max-Age=600`),
    },
  });
};

/** GET /oauth/callback?code=…&state=…: exchange the code and hand the token to the CMS window. */
export const callback: WorkerHandler = async (request, given) => {
  const url = new URL(request.url);
  const env = await resolveEnv(given, ['github']);
  const clear = { 'Set-Cookie': cookie(STATE_COOKIE, '', `${STATE_ATTRIBUTES}; Max-Age=0`) };
  const reply = async (result: { token: string; refreshToken?: string } | { error: string }) => {
    const response = await handoffPage(result);
    for (const [name, value] of Object.entries(clear)) response.headers.append(name, value);
    return response;
  };

  if (!signInReady(env)) return reply({ error: MESSAGES.notSetUp });
  if (url.searchParams.has('error')) return reply({ error: MESSAGES.cancelled });
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const expected = readCookie(request, STATE_COOKIE);
  if (
    code === null ||
    code === '' ||
    state === null ||
    expected === null ||
    expected === '' ||
    !(await equalInConstantTime(state, expected))
  ) {
    return reply({ error: MESSAGES.expired });
  }

  let answer: {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
    error?: unknown;
  };
  try {
    const response = await fetch(new URL('/login/oauth/access_token', GITHUB), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${url.origin}/oauth/callback`,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return await reply({ error: MESSAGES.github });
    answer = await response.json<typeof answer>();
  } catch {
    return reply({ error: MESSAGES.unreachable });
  }
  if (typeof answer.access_token !== 'string' || answer.access_token === '') {
    if (answer.error !== undefined) {
      console.warn(
        JSON.stringify({
          route: '/oauth/callback',
          error: typeof answer.error === 'string' ? answer.error : 'unknown',
        }),
      );
    }
    return reply({ error: MESSAGES.github });
  }
  // GitHub gives an expiring token unless the app opted out; the setup checklist shows which.
  try {
    await setState(
      env.DB,
      'github.tokens',
      answer.expires_in === undefined ? 'lasting' : 'expiring',
      new Date().toISOString(),
    );
  } catch {
    // The database isn't ready; the checklist simply can't say yet.
  }
  return reply({
    token: answer.access_token,
    ...(typeof answer.refresh_token === 'string' ? { refreshToken: answer.refresh_token } : {}),
  });
};

/** A GitHub App's refresh token. */
const REFRESH_TOKEN = /^ghr_[A-Za-z0-9_]{1,255}$/;

/**
 * POST /oauth/access_token: a new access token for a refresh token, so a sign-in lasts longer than the
 * 8 hours GitHub gives a token. Sveltia sends this by itself when GitHub refuses one, to
 * auth_endpoint with /authorize replaced. It runs here because GitHub wants the app's client secret.
 * The refresh token is the caller's proof: GitHub takes only one it gave this app. Asking for JSON
 * keeps another site's page from sending it without a preflight, which nothing here answers.
 */
export const renew: WorkerHandler = async (request, given) => {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const { grant_type: grant, refresh_token: token } = body;
  if (grant !== 'refresh_token' || typeof token !== 'string' || !REFRESH_TOKEN.test(token))
    return jsonError('token_invalid', "This isn't a GitHub refresh token.", 400);
  const env = await resolveEnv(given, ['github']);
  if (!signInReady(env)) return jsonError('unavailable', "Sign-in isn't set up yet.", 503);
  let answer: Record<string, unknown>;
  try {
    const response = await fetch(new URL('/login/oauth/access_token', GITHUB), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: token,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return jsonError('provider_error', "GitHub didn't renew the sign-in.", 502);
    answer = await response.json<Record<string, unknown>>();
  } catch {
    return jsonError('provider_error', "GitHub couldn't be reached.", 502);
  }
  // GitHub reports a used or ended refresh token with a 200 and an `error`.
  if (typeof answer.access_token !== 'string' || answer.access_token === '')
    return jsonError('token_expired', 'This sign-in has ended. Sign in again.', 401);
  return json({
    access_token: answer.access_token,
    ...(typeof answer.refresh_token === 'string' ? { refresh_token: answer.refresh_token } : {}),
    ...(typeof answer.expires_in === 'number' ? { expires_in: answer.expires_in } : {}),
    token_type: 'bearer',
  });
};

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}
