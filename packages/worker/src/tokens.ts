// The HMAC key and tokens (Worker and newsletter tab, Security primitives; Interfaces tab, Tokens and
// cookies). A token is `<id>.<expiry>.<mac>`, where mac is the HMAC-SHA256 of `<purpose>|<id>|<expiry>`
// as base64url without padding. Checking goes in order: the shape, then the MAC in constant time,
// and only then the expiry.
import { base64url, randomBytes } from './crypto.js';
import { getState, SQL } from './db.js';
import type { Env } from './env.js';

export type Purpose = 'confirm' | 'unsubscribe' | 'admin';

/** A confirm link lives 7 days, so its expiry also tells when it was made. */
export const CONFIRM_TTL_S = 7 * 24 * 60 * 60;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const EXPIRY = /^[0-9]{1,10}$/;
const MAC = /^[A-Za-z0-9_-]{43}$/;

let cached: { secret: string; key: CryptoKey } | null = null;

/** TOKEN_SECRET's bytes, else the key the Worker made once and keeps in state. */
export async function hmacKey(
  env: Env,
  now: () => string = () => new Date().toISOString(),
): Promise<CryptoKey> {
  let secret = env.TOKEN_SECRET;
  if (secret === undefined || secret === '') {
    secret = (await getState(env.DB, 'token_secret')) ?? undefined;
    if (secret === undefined) {
      const at = now();
      await env.DB.prepare(SQL.stateInsertOnce)
        .bind('token_secret', base64url(randomBytes(32)), at)
        .run();
      // Two first requests at once agree on whichever row won.
      secret = (await getState(env.DB, 'token_secret')) ?? '';
    }
  }
  if (cached?.secret === secret) return cached.key;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  cached = { secret, key };
  return key;
}

/** Whether TOKEN_SECRET, when set, is long enough (/api/health reports ok: false otherwise). */
export function tokenSecretOk(env: Env): boolean {
  return env.TOKEN_SECRET === undefined || env.TOKEN_SECRET === '' || env.TOKEN_SECRET.length >= 32;
}

export async function signToken(
  key: CryptoKey,
  purpose: Purpose,
  id: string,
  expiry: number,
): Promise<string> {
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${purpose}|${id}|${String(expiry)}`),
  );
  return `${id}.${String(expiry)}.${base64url(new Uint8Array(mac))}`;
}

export type TokenCheck =
  { ok: true; id: string; expiry: number } | { ok: false; code: 'token_invalid' | 'token_expired' };

export async function verifyToken(
  key: CryptoKey,
  purpose: Purpose,
  token: string | null,
  nowSeconds: number,
): Promise<TokenCheck> {
  const parts = (token ?? '').split('.');
  if (parts.length !== 3) return { ok: false, code: 'token_invalid' };
  const [id = '', expiry = '', mac = ''] = parts;
  if (!(purpose === 'admin' ? LOGIN : ULID).test(id) || !EXPIRY.test(expiry) || !MAC.test(mac)) {
    return { ok: false, code: 'token_invalid' };
  }
  const bytes = Uint8Array.from(atob(mac.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) =>
    c.charCodeAt(0),
  );
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    bytes,
    new TextEncoder().encode(`${purpose}|${id}|${expiry}`),
  );
  if (!valid) return { ok: false, code: 'token_invalid' };
  const at = Number(expiry);
  if (at !== 0 && at < nowSeconds) return { ok: false, code: 'token_expired' };
  return { ok: true, id, expiry: at };
}
