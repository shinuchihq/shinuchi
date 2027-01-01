// The writer's GitHub sign-in, which Sveltia keeps in localStorage, and its renewal. GitHub ends an
// access token after 8 hours and gives a refresh token with it, good for 6 months and for one use
// (docs.github.com, Refreshing user access tokens, read 29 Dec 2026). Sveltia renews its own requests
// through POST /oauth/access_token; this does the same for the editor's other requests to GitHub,
// under Sveltia's lock and in its storage, so the two never spend one refresh token twice.

const USER_KEY = 'sveltia-cms.user';
/** Sveltia's own lock (5.8.0, git/shared/api.js): one renewal at a time across tabs and frames. */
const LOCK = 'sveltia-cms.token-refresh';

export interface StoredUser {
  token?: unknown;
  refreshToken?: unknown;
  backendName?: unknown;
  login?: unknown;
}

export function storedUser(): StoredUser | null {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as StoredUser | null;
  } catch {
    return null;
  }
}

export function githubToken(): string | null {
  const token = storedUser()?.token;
  return typeof token === 'string' ? token : null;
}

const filled = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** A token to use in place of `ended`, which GitHub refused, or null when there is none to be had. */
export async function renewToken(ended: string): Promise<string | null> {
  const renew = async (): Promise<string | null> => {
    const user = storedUser();
    if (user === null || !filled(user.token)) return null;
    if (user.token !== ended) return user.token; // Sveltia or another tab has renewed it already
    if (!filled(user.refreshToken)) return null;
    try {
      const response = await fetch('/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: user.refreshToken }),
      });
      if (!response.ok) return null;
      const answer = (await response.json()) as { access_token?: unknown; refresh_token?: unknown };
      if (!filled(answer.access_token)) return null;
      const value = JSON.stringify({
        ...user,
        token: answer.access_token,
        ...(filled(answer.refresh_token) ? { refreshToken: answer.refresh_token } : {}),
      });
      localStorage.setItem(USER_KEY, value);
      // Browsers tell only other pages of a change to storage; Sveltia listens for it on this one.
      if (typeof StorageEvent !== 'undefined')
        globalThis.dispatchEvent(new StorageEvent('storage', { key: USER_KEY, newValue: value }));
      return answer.access_token;
    } catch {
      return null;
    }
  };
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks === undefined ? renew() : locks.request(LOCK, renew);
}

/** Tokens GitHub has refused on this page. A caller may hold one through a whole publish or read. */
const ended = new Set<string>();

/**
 * fetch for GitHub's API with the writer's token: when GitHub says it ended, renews it and asks once
 * more. A token known to have ended isn't sent again, because after several refused ones GitHub turns
 * the account away for a while, its good tokens too (docs.github.com, Authenticating to the REST API,
 * Failed login limit, read 31 Dec 2026).
 */
export async function githubFetch(input: string | URL | Request, init: RequestInit = {}) {
  const held = /^Bearer (.+)$/.exec(new Headers(init.headers).get('Authorization') ?? '')?.[1];
  if (held === undefined) return fetch(input, init);
  const send = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
  const sent = ended.has(held) ? (githubToken() ?? held) : held;
  const response = await send(sent);
  if (response.status !== 401) return response;
  ended.add(sent);
  const token = await renewToken(sent);
  return token === null ? response : send(token);
}

/**
 * The token, renewed first if GitHub has ended it, for the site's own Worker: it can't tell an ended
 * sign-in from another account's.
 */
export async function liveToken(): Promise<string | null> {
  const token = githubToken();
  if (token === null || !filled(storedUser()?.refreshToken)) return token;
  try {
    await githubFetch('https://api.github.com/user', {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    });
  } catch {
    // GitHub didn't answer: the token may still be good.
  }
  return githubToken();
}
