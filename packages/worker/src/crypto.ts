// Random bytes, base64url and digests (Worker and newsletter tab, Security primitives). Web Crypto
// only, so the same code runs on workerd and in the tests.

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/**
 * Whether two texts are equal, compared as SHA-256 digests so the time taken doesn't depend on
 * where they first differ.
 */
export async function equalInConstantTime(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return difference === 0;
}

export async function sha256Hex(text: string): Promise<string> {
  return [...(await sha256(text))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** For log lines: the first 12 hex characters of the address's SHA-256, never the address (§15.1). */
export async function emailHash(email: string): Promise<string> {
  return (await sha256Hex(email)).slice(0, 12);
}

/**
 * The rate bucket of an IP address in the current UTC hour: `ip:<h>:<hour>`, where h is the first 16
 * hex characters of the SHA-256 of a daily salt plus the address. The salt is the HMAC of
 * `ip-salt|<UTC date>`, so it changes each day and is never stored (§15.1).
 */
export async function ipBucket(key: CryptoKey, ip: string, now: Date): Promise<string> {
  const iso = now.toISOString();
  const salt = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`ip-salt|${iso.slice(0, 10)}`),
  );
  const h = (await sha256Hex(`${base64url(new Uint8Array(salt))}${ip}`)).slice(0, 16);
  return `ip:${h}:${iso.slice(0, 13)}`;
}
