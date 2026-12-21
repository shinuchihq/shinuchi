// Connect Resend through OAuth (CP-0018 A3; Worker and newsletter tab, Setup). Every site is its own
// OAuth client, described by a client ID metadata document the Worker serves on the site's own
// host, so nothing is registered with Resend and no secret exists: a public client with PKCE
// (resend.com/docs/guides/building-a-resend-oauth-client, "Client ID Metadata Documents", read 16 Dec
// 2026). The grant gives a 15-minute access token and a 60-day refresh token that rotates on every
// use. A replayed refresh token fails and can revoke the whole grant, so a refresh is claimed with a
// conditional write before it is spent, and a run that loses the race reads the winner's token.
import { base64url, randomBytes, sha256 } from './crypto.js';
import { getState, SQL } from './db.js';

const RESEND_AUTHORIZE = 'https://api.resend.com/oauth/authorize';
const RESEND_TOKEN = 'https://api.resend.com/oauth/token';
const RESEND_REVOKE = 'https://api.resend.com/oauth/revoke';

/** `state` keys: the grant, and the sign-in under way. */
export const OAUTH_KEYS = { grant: 'resend.oauth', pending: 'resend.oauth.pending' } as const;
/** The cookie that ties the callback to the browser that started it. */
export const OAUTH_COOKIE = 'shell_resend';
export const OAUTH_COOKIE_PATH = '/oauth/resend';

/** How long the writer has to approve at Resend. Its code itself lives 10 minutes. */
const PENDING_MS = 15 * 60_000;
/** An access token this close to its end is refreshed first. */
const EARLY_MS = 60_000;
/** A claim on the refresh token that has lasted this long belongs to a run that died. */
const CLAIM_MS = 30_000;

export interface Grant {
  access: string;
  /** ISO time the access token ends. */
  accessUntil: string;
  refresh: string;
  /** The client ID it was issued to: the document's URL. */
  clientId: string;
  connectedAt: string;
  /** ISO time a run claimed the refresh token, or absent. */
  claimedAt?: string;
  /** Set when Resend refused the refresh token: the writer must connect again. */
  ended?: string;
}

interface Pending {
  state: string;
  verifier: string;
  origin: string;
  until: string;
}

const clientIdFor = (origin: string) => `${origin}/oauth/resend/client`;
const redirectFor = (origin: string) => `${origin}/oauth/resend/callback`;

/** The client ID metadata document. Public by design: it holds no secret. */
export function clientDocument(origin: string, siteTitle: string) {
  const name = (siteTitle.trim() || new URL(origin).hostname).slice(0, 200);
  return {
    client_id: clientIdFor(origin),
    client_name: name,
    client_uri: origin,
    redirect_uris: [redirectFor(origin)],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    // Segments, webhooks, domains and contacts need full_access; emails:send covers sending only.
    scope: 'full_access',
  };
}

function parseJson(value: string | null | undefined): unknown {
  if (value === null || value === undefined) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function readGrant(value: string | null | undefined): Grant | null {
  const grant = parseJson(value) as Partial<Grant> | null;
  if (
    grant === null ||
    typeof grant.access !== 'string' ||
    typeof grant.refresh !== 'string' ||
    typeof grant.accessUntil !== 'string' ||
    typeof grant.clientId !== 'string'
  )
    return null;
  return grant as Grant;
}

/** Starts a sign-in: the authorize URL and the state for the cookie. */
export async function startSignIn(db: D1Database, origin: string, now: Date) {
  const state = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(48));
  const challenge = base64url(await sha256(verifier));
  const pending: Pending = {
    state,
    verifier,
    origin,
    until: new Date(now.getTime() + PENDING_MS).toISOString(),
  };
  await db
    .prepare(SQL.stateSet)
    .bind(OAUTH_KEYS.pending, JSON.stringify(pending), now.toISOString())
    .run();
  const url = new URL(RESEND_AUTHORIZE);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientIdFor(origin));
  url.searchParams.set('redirect_uri', redirectFor(origin));
  url.searchParams.set('scope', 'full_access');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return { url: url.toString(), state };
}

export class OAuthError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'OAuthError';
  }
}

interface TokenAnswer {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  error?: unknown;
}

async function tokenCall(doFetch: typeof fetch, body: Record<string, string>) {
  const response = await doFetch(RESEND_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  let answer: TokenAnswer;
  try {
    answer = await response.json<TokenAnswer>();
  } catch {
    answer = {};
  }
  if (
    !response.ok ||
    typeof answer.access_token !== 'string' ||
    typeof answer.refresh_token !== 'string'
  ) {
    const code =
      typeof answer.error === 'string' ? answer.error : `http_${String(response.status)}`;
    throw new OAuthError(`Resend's token endpoint answered ${code}.`, code);
  }
  const seconds = typeof answer.expires_in === 'number' ? answer.expires_in : 900;
  return { access: answer.access_token, refresh: answer.refresh_token, seconds };
}

/**
 * The callback: checks the state against the pending sign-in and the cookie, swaps the code for the
 * grant and keeps it. Throws OAuthError with a code the page can explain.
 */
export async function finishSignIn(options: {
  db: D1Database;
  code: string | null;
  state: string | null;
  cookieState: string | null;
  now: Date;
  fetch: typeof fetch;
  equal: (a: string, b: string) => Promise<boolean>;
}): Promise<{ grant: Grant; origin: string }> {
  const { db, now } = options;
  const pending = parseJson(await getState(db, OAUTH_KEYS.pending)) as Pending | null;
  const fresh = pending !== null && Date.parse(pending.until) > now.getTime();
  if (
    !fresh ||
    options.state === null ||
    options.cookieState === null ||
    !(await options.equal(options.state, pending.state)) ||
    !(await options.equal(options.cookieState, pending.state))
  )
    throw new OAuthError('The sign-in expired or was started elsewhere.', 'expired');
  // One use: a second visit to the same link finds nothing pending.
  await db.prepare(SQL.stateDelete).bind(OAUTH_KEYS.pending).run();
  if (options.code === null || options.code === '')
    throw new OAuthError('Resend sent no code.', 'no_code');
  const tokens = await tokenCall(options.fetch, {
    grant_type: 'authorization_code',
    client_id: clientIdFor(pending.origin),
    code: options.code,
    redirect_uri: redirectFor(pending.origin),
    code_verifier: pending.verifier,
  });
  const at = now.toISOString();
  const grant: Grant = {
    access: tokens.access,
    accessUntil: new Date(now.getTime() + tokens.seconds * 1000).toISOString(),
    refresh: tokens.refresh,
    clientId: clientIdFor(pending.origin),
    connectedAt: at,
  };
  await db.prepare(SQL.stateSet).bind(OAUTH_KEYS.grant, JSON.stringify(grant), at).run();
  return { grant, origin: pending.origin };
}

/**
 * A usable access token for a stored grant, refreshing it when it ends within a minute. Null when the
 * grant has ended, or when its token has run out while another run holds the refresh.
 */
export async function accessToken(options: {
  db: D1Database;
  stored: string;
  now: Date;
  fetch: typeof fetch;
}): Promise<string | null> {
  const { db, now } = options;
  const grant = readGrant(options.stored);
  if (grant === null || grant.ended !== undefined) return null;
  if (Date.parse(grant.accessUntil) - EARLY_MS > now.getTime()) return grant.access;
  // The refresh starts a minute early, so while another run holds it the old token still works.
  const stillValid = Date.parse(grant.accessUntil) > now.getTime() ? grant.access : null;
  const claimedAt = grant.claimedAt === undefined ? 0 : Date.parse(grant.claimedAt);
  if (now.getTime() - claimedAt < CLAIM_MS) return stillValid;

  // Claim the refresh token: only the run whose write matches the value it read goes on.
  const at = now.toISOString();
  const claimed = JSON.stringify({ ...grant, claimedAt: at });
  const won = await db
    .prepare(SQL.stateSwap)
    .bind(OAUTH_KEYS.grant, claimed, at, options.stored)
    .run();
  if (won.meta.changes !== 1) return stillValid;
  // Each outcome is written only over the claim, so a connection made meanwhile, by the writer
  // connecting again, is never overwritten by this older grant's refresh.
  const settle = async (next: object) =>
    (
      await db
        .prepare(SQL.stateSwap)
        .bind(OAUTH_KEYS.grant, JSON.stringify(next), at, claimed)
        .run()
    ).meta.changes === 1;

  let tokens;
  try {
    tokens = await tokenCall(options.fetch, {
      grant_type: 'refresh_token',
      client_id: grant.clientId,
      refresh_token: grant.refresh,
    });
  } catch (error) {
    const ended = error instanceof OAuthError && error.code === 'invalid_grant';
    // Refused: the grant is gone and the writer connects again. Anything else: release the claim.
    const next = ended
      ? { ...grant, ended: at, claimedAt: undefined }
      : { ...grant, claimedAt: undefined };
    await settle(next);
    return null;
  }
  const next: Grant = {
    access: tokens.access,
    accessUntil: new Date(now.getTime() + tokens.seconds * 1000).toISOString(),
    refresh: tokens.refresh,
    clientId: grant.clientId,
    connectedAt: grant.connectedAt,
  };
  if (await settle(next)) return next.access;
  // Replaced meanwhile: the new connection's token is the one to use.
  const current = readGrant(await getState(db, OAUTH_KEYS.grant));
  return current !== null &&
    current.ended === undefined &&
    Date.parse(current.accessUntil) > now.getTime()
    ? current.access
    : null;
}

/** Revokes the grant at Resend, best effort, when the writer switches to an API key. */
export async function revokeGrant(stored: string | null, doFetch: typeof fetch): Promise<void> {
  const grant = readGrant(stored);
  if (grant === null || grant.ended !== undefined) return;
  try {
    await doFetch(RESEND_REVOKE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: grant.refresh, client_id: grant.clientId }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // The grant is forgotten here either way; Resend ends it after 60 days unused.
  }
}
