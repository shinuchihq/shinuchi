// Admin access for every /api/admin/* request (Worker and newsletter tab, Admin endpoints: Access;
// Interfaces tab, Tokens and cookies). A shell_admin cookie that verifies, for a login still in
// ADMIN_LOGINS, admits the request; otherwise the caller's GitHub token is checked against
// ADMIN_LOGINS and the cookie is set. Every POST must also send X-Shell-Admin: 1.
import type { Env } from './env.js';
import { cookie, jsonError } from './http.js';
import { readCookie } from './routes/oauth.js';
import { hmacKey, signToken, verifyToken } from './tokens.js';

const ADMIN_COOKIE = 'shell_admin';
const ATTRIBUTES = 'HttpOnly; Secure; SameSite=Strict; Path=/api/admin';
const TTL_S = 12 * 60 * 60;

export type AdminCheck =
  { ok: true; login: string; setCookie?: string } | { ok: false; response: Response };

export function adminLogins(env: Env): string[] {
  return (env.ADMIN_LOGINS ?? '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter((login) => login !== '');
}

const refuse = (message: string) => ({
  ok: false as const,
  response: jsonError('not_allowed', message, 403),
});

export async function checkAdmin(
  request: Request,
  env: Env,
  now: Date,
  doFetch: typeof fetch = fetch,
): Promise<AdminCheck> {
  const logins = adminLogins(env);
  if (logins.length === 0)
    return refuse(
      'No one can manage subscribers yet. Add your GitHub login as the ADMIN_LOGINS secret.',
    );
  if (request.method === 'POST' && request.headers.get('X-Shell-Admin') !== '1')
    return refuse('Admin requests must send X-Shell-Admin: 1.');
  const key = await hmacKey(env);
  const seconds = Math.floor(now.getTime() / 1000);
  const fromCookie = await verifyToken(key, 'admin', readCookie(request, ADMIN_COOKIE), seconds);
  if (fromCookie.ok && logins.includes(fromCookie.id.toLowerCase()))
    return { ok: true, login: fromCookie.id };

  const header = request.headers.get('Authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (token === undefined) return refuse("You're not signed in as an admin.");
  let login: unknown;
  try {
    const response = await doFetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'shinuchi',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) login = (await response.json<{ login?: unknown }>()).login;
  } catch {
    login = undefined;
  }
  if (typeof login !== 'string' || !logins.includes(login.toLowerCase()))
    return refuse(
      `Your GitHub account${typeof login === 'string' ? ` (@${login})` : ''} isn't allowed to manage subscribers. Ask the site owner to add it to ADMIN_LOGINS.`,
    );
  const value = await signToken(key, 'admin', login, seconds + TTL_S);
  return {
    ok: true,
    login,
    setCookie: cookie(ADMIN_COOKIE, value, `${ATTRIBUTES}; Max-Age=${String(TTL_S)}`),
  };
}
