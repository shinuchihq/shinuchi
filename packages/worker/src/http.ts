// Replies (Worker and newsletter tab, Worker structure). _headers does not apply to the Worker, so
// every Worker response carries these headers itself.
const WORKER_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
};

/** Text or an attribute value, escaped for the HTML pages and emails the Worker writes. */
export const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

export function withWorkerHeaders(response: Response): Response {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(WORKER_HEADERS)) out.headers.set(name, value);
  return out;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function text(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers },
  });
}

export type ErrorCode =
  | 'invalid_email'
  | 'rate_limited'
  | 'token_invalid'
  | 'token_expired'
  | 'not_allowed'
  | 'provider_error'
  | 'unavailable';

/** A JSON error in the shape of the Interfaces tab. */
export function jsonError(code: ErrorCode, message: string, status: number): Response {
  return json({ error: { code, message } }, status);
}

/** A Set-Cookie value: the name, the value and the attributes of the Interfaces tab. */
export function cookie(name: string, value: string, attributes: string): string {
  return `${name}=${value}; ${attributes}`;
}

export type Body = { kind: 'json' | 'form'; data: Record<string, string> };

const JSON_LIMIT = 64 * 1024;
const FORM_LIMIT = 4 * 1024;

/** Whether the body says it is over `limit`, so a big one is refused before it is read. */
export function declaredOver(request: Request, limit: number): boolean {
  const length = Number(request.headers.get('Content-Length') ?? '');
  return Number.isFinite(length) && length > limit;
}

/** An admin route's body: a JSON object within 64 KB, else the Response to send instead. */
export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | Response> {
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return text('Unsupported Media Type', 415);
  if (declaredOver(request, JSON_LIMIT)) return text('Payload Too Large', 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > JSON_LIMIT) return text('Payload Too Large', 413);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // Falls through to the error below.
  }
  return jsonError('not_allowed', 'The request body must be a JSON object.', 400);
}

/**
 * A POST body as JSON or a form, within the Worker tab's limits: 413 over 64 KB of JSON or 4 KB of
 * form, 415 for any other content type. A form is URL-encoded or, as RFC 8058 §3.2 says a mail
 * client should send a one-click unsubscribe, multipart. Returns a Response to send instead when it
 * can't be read.
 */
export async function readBody(
  request: Request,
  allow: 'json' | 'any' = 'any',
): Promise<Body | Response> {
  const header = request.headers.get('Content-Type') ?? '';
  const type = header.split(';')[0]?.trim().toLowerCase();
  const isJson = type === 'application/json';
  const isMultipart = type === 'multipart/form-data';
  const isForm = type === 'application/x-www-form-urlencoded' || isMultipart;
  if (!isJson && !(isForm && allow === 'any')) return text('Unsupported Media Type', 415);
  const limit = isJson ? JSON_LIMIT : FORM_LIMIT;
  if (declaredOver(request, limit)) return text('Payload Too Large', 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > limit) return text('Payload Too Large', 413);
  if (isMultipart) {
    try {
      const form = await new Response(bytes, { headers: { 'Content-Type': header } }).formData();
      const data: Record<string, string> = {};
      for (const [key, value] of form) if (typeof value === 'string') data[key] = value;
      return { kind: 'form', data };
    } catch {
      return text('Bad Request', 400);
    }
  }
  const raw = new TextDecoder().decode(bytes);
  if (isForm) return { kind: 'form', data: Object.fromEntries(new URLSearchParams(raw)) };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const data: Record<string, string> = {};
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed))
        if (typeof value === 'string') data[key] = value;
    }
    return { kind: 'json', data };
  } catch {
    return jsonError('invalid_email', 'The request body is not valid JSON.', 400);
  }
}

const STATUS: Record<ErrorCode, number> = {
  invalid_email: 400,
  rate_limited: 429,
  token_invalid: 400,
  token_expired: 410,
  not_allowed: 403,
  provider_error: 502,
  unavailable: 503,
};

const MESSAGES: Record<ErrorCode, string> = {
  invalid_email: "That doesn't look like an email address.",
  rate_limited: 'There have been too many tries. Please wait an hour.',
  token_invalid: "This link isn't valid.",
  token_expired: 'This link has expired.',
  not_allowed: "That isn't allowed.",
  provider_error: "The email service didn't answer.",
  unavailable: 'The service is unavailable. Try again later.',
};

/** An error for a JSON caller, or a 303 to the static error page for a form (Interfaces tab). */
export function errorReply(code: ErrorCode, json: boolean): Response {
  if (json) return jsonError(code, MESSAGES[code], STATUS[code]);
  return new Response(null, {
    status: 303,
    headers: { Location: `/subscribe/error/?code=${code}#${code}` },
  });
}

export function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } });
}

/** Whether the caller wants JSON: a JSON body, or an Accept header that names it. */
export function wantsJson(request: Request, body?: Body): boolean {
  return (
    body?.kind === 'json' || (request.headers.get('Accept') ?? '').includes('application/json')
  );
}
