// The calls both adapters make (Worker and newsletter tab, Resend adapter and Kit adapter: Errors).
// A 2xx is success. 408, 5xx, a timeout or a network error throws ProviderError with definite:
// false, since the provider may have acted; any other 4xx, 429 included, throws with definite: true,
// since it did not. Calls go one at a time, at least `gapMs` apart, under the provider's rate limit.
import { ProviderError } from './types.js';

interface CallOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface Reply {
  status: number;
  body: unknown;
}

export interface ClientOptions {
  base: string;
  headers: Record<string, string>;
  /** The least time between two calls' starts. */
  gapMs: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}

export type Client = (call: CallOptions) => Promise<Reply>;

const TIMEOUT_MS = 10_000;

/**
 * The most list pages `getBroadcast` reads when it looks a broadcast up by key. The dispatcher
 * budgets for them, plus the one stats or state call and Resend's send of a draft.
 */
export const LOOKUP_PAGES = 5;

/** A short reason from an error body: Resend's `message`, Kit's `errors`, else the status. */
export function reason(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const { message, errors, name } = body as Record<string, unknown>;
    if (typeof message === 'string')
      return typeof name === 'string' ? `${name}: ${message}` : message;
    if (Array.isArray(errors) && errors.every((e) => typeof e === 'string'))
      return errors.join('; ');
  }
  return `HTTP ${String(status)}`;
}

/**
 * An error reaches logs, stored notices and the writer's email, so no address goes into one (§15.1):
 * not from a path, such as Resend's /contacts/<address>, nor quoted back by the provider. Any
 * token, as `tokens` splits them, that holds an @ goes whole.
 */
const redact = (text: string, tokens: RegExp): string =>
  text.replace(tokens, (token) => (/@|%40/.test(token) ? '[address]' : token));
const PATH_TOKENS = /[^/?&=]+/g;
const TEXT_TOKENS = /[^\s<>"(),;:[\]]+/g;
const detail = (error: unknown) =>
  redact(error instanceof Error ? error.message : String(error), TEXT_TOKENS);

export function createClient(options: ClientOptions): Client {
  const fetcher = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const clock = options.clock ?? Date.now;
  let last = -Infinity;
  let queue: Promise<unknown> = Promise.resolve();

  const send = async (call: CallOptions): Promise<Reply> => {
    const where = `${call.method} ${redact(call.path, PATH_TOKENS)}`;
    const wait = last + options.gapMs - clock();
    if (wait > 0) await sleep(wait);
    last = clock();
    let response: Response;
    try {
      response = await fetcher(`${options.base}${call.path}`, {
        method: call.method,
        headers: {
          ...options.headers,
          ...(call.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...call.headers,
        },
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ProviderError(`${where}: ${detail(error)}`, false);
    }
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      // The provider answered, so it may have acted: an unknown outcome, like a timeout.
      throw new ProviderError(`${where}: the answer broke off (${detail(error)})`, false);
    }
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = text;
      }
    }
    if (response.ok) return { status: response.status, body };
    const definite = response.status < 500 && response.status !== 408;
    throw new ProviderError(
      `${where}: ${redact(reason(body, response.status), TEXT_TOKENS)}`,
      definite,
      response.status,
    );
  };

  return (call) => {
    const result = queue.then(() => send(call));
    queue = result.catch(() => undefined);
    return result;
  };
}

/** The value at a path in a JSON body, or undefined. */
export function pick(body: unknown, ...path: string[]): unknown {
  let value = body;
  for (const key of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Equal byte strings, compared without stopping at the first difference. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

export async function hmacSha256(key: Uint8Array, text: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(text));
}

export const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A webhook that fails verification: 401 for a bad or missing signature, 400 for a stale one. */
export function webhookRefusal(message: string, status: 400 | 401): ProviderError {
  return new ProviderError(message, true, status);
}
