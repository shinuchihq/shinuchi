// A recorded mock of a provider's API (Tooling and release tab, Tests: Unit and contract). It replays
// exchanges in order and fails on any request it does not expect. Until F-RESEND and F-KIT record
// real traffic, the exchanges follow the vendors' documented examples (read 13 Nov 2026).

export interface Exchange {
  method: string;
  path: string;
  /** When set, the request body must equal this. */
  body?: unknown;
  /** Headers the request must carry. */
  headers?: Record<string, string>;
  status: number;
  response?: unknown;
  /** Throw instead of answering, as a network failure would. */
  networkError?: boolean;
}

export interface RecordedMock {
  fetch: typeof fetch;
  /** Requests seen, in order. */
  seen: { method: string; path: string; body: unknown; headers: Headers }[];
  /** Fails when expected exchanges were never asked for. */
  done: () => void;
}

export function recordedMock(base: string, exchanges: Exchange[]): RecordedMock {
  const queue = [...exchanges];
  const seen: RecordedMock['seen'] = [];
  const respond = (input: RequestInfo | URL, init?: RequestInit): Response => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const path = url.href.slice(base.length);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const headers = new Headers(init?.headers);
    seen.push({ method, path, body, headers });
    const next = queue.shift();
    if (next === undefined) throw new Error(`Unexpected request: ${method} ${path}`);
    if (next.method !== method || next.path !== path)
      throw new Error(`Expected ${next.method} ${next.path}, got ${method} ${path}`);
    if (next.body !== undefined && JSON.stringify(next.body) !== JSON.stringify(body))
      throw new Error(`Unexpected body for ${method} ${path}: ${JSON.stringify(body)}`);
    for (const [name, value] of Object.entries(next.headers ?? {})) {
      if (headers.get(name) !== value)
        throw new Error(`Expected header ${name}: ${value}, got ${String(headers.get(name))}`);
    }
    if (next.networkError === true) throw new TypeError('fetch failed');
    return new Response(next.response === undefined ? null : JSON.stringify(next.response), {
      status: next.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  // A throw inside the executor becomes a rejection, as a failed fetch would be.
  const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      resolve(respond(input, init));
    })) as typeof fetch;
  return {
    fetch: fetcher,
    seen,
    done: () => {
      if (queue.length > 0)
        throw new Error(`Never asked for: ${queue.map((e) => `${e.method} ${e.path}`).join(', ')}`);
    },
  };
}

export async function svixSignature(secret: string, id: string, timestamp: string, body: string) {
  const key = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(`${id}.${timestamp}.${body}`),
  );
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
}

export async function kitSignature(secret: string, timestamp: string, body: string) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
