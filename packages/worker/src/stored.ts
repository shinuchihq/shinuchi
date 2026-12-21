// Values the setup screens keep in `state` (CP-0004; Worker and newsletter tab, state). A secret set
// in Cloudflare (§13.2) always wins over its stored value. resolveEnv fills in only what a handler
// needs and the secrets lack, with one D1 read, and none at all on a site set up with secrets.
import { SQL } from './db.js';
import { accessToken, OAUTH_KEYS } from './resend-oauth.js';
import type { Env } from './env.js';
import { readWebhook } from './webhooks.js';

/** The GitHub App made through Connect GitHub, from GitHub's manifest conversion. */
export interface StoredGithubApp {
  id: number;
  slug: string;
  clientId: string;
  clientSecret: string;
  /** The app's private key, PKCS#1 PEM, for the rebuild commit (dispatcher step 1). */
  pem: string;
  /** The account that owns the app, which had to be in ADMIN_LOGINS. */
  owner: string;
  /** The app's page on GitHub, where it's installed. */
  htmlUrl: string;
  createdAt: string;
}

export const STORED = {
  app: 'github.app',
  resendKey: 'provider.resend.key',
  kitKey: 'provider.kit.key',
  resendWebhook: 'resend.webhook',
  resendSegment: 'resend.segment',
  /** The OAuth grant from Connect Resend (CP-0018 A3). */
  resendOauth: OAUTH_KEYS.grant,
} as const;

/** The clock and fetch a refresh of Resend's access token needs. */
export interface ResolveDeps {
  now: () => Date;
  fetch: typeof fetch;
}

/** What a handler needs: sign-in, the provider's key and segment, the webhook secret, the app key. */
export type Need = 'github' | 'provider' | 'webhook' | 'app';

/** A secret or stored value that is set and not empty. */
export const has = (value: string | undefined): value is string =>
  typeof value === 'string' && value !== '';

function parse(value: string | undefined): unknown {
  if (value === undefined) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function parseApp(value: string | undefined | null): StoredGithubApp | null {
  const app = parse(value ?? undefined) as Partial<StoredGithubApp> | null;
  if (
    app === null ||
    typeof app.id !== 'number' ||
    !has(app.clientId) ||
    !has(app.clientSecret) ||
    !has(app.pem)
  )
    return null;
  return app as StoredGithubApp;
}

/** The `state` keys a set of needs reads, leaving out what the secrets already give. */
function keysFor(env: Env, needs: readonly Need[]): string[] {
  const keys = new Set<string>();
  for (const need of needs) {
    if (need === 'github' && !(has(env.GITHUB_CLIENT_ID) && has(env.GITHUB_CLIENT_SECRET)))
      keys.add(STORED.app);
    if (need === 'app') keys.add(STORED.app);
    if (need === 'provider') {
      if (!has(env.RESEND_API_KEY)) {
        keys.add(STORED.resendKey);
        keys.add(STORED.resendOauth);
      }
      if (!has(env.KIT_API_KEY)) keys.add(STORED.kitKey);
      keys.add(STORED.resendSegment);
    }
    if (need === 'webhook' && !has(env.PROVIDER_WEBHOOK_SECRET)) keys.add(STORED.resendWebhook);
  }
  return [...keys];
}

/** Reads `state` rows by key, in one statement. */
export async function readStored(db: D1Database, keys: readonly string[]) {
  if (keys.length === 0) return new Map<string, string>();
  const placeholders = keys.map((_, i) => `?${String(i + 1)}`).join(', ');
  const rows = await db
    .prepare(`${SQL.stateMany} (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  return new Map(rows.results.map((row) => [row.key, row.value]));
}

/**
 * The env with stored values filled in where the secrets are missing. The segment only counts when
 * Settings names none, which providerFor decides; a stored app gives sign-in and the rebuild key.
 */
export async function resolveEnv(
  env: Env,
  needs: readonly Need[],
  deps?: ResolveDeps,
): Promise<Env> {
  const keys = keysFor(env, needs);
  if (keys.length === 0) return env;
  let stored: Map<string, string>;
  try {
    stored = await readStored(env.DB, keys);
  } catch {
    return env; // the database isn't migrated yet: the secrets are all there is
  }
  const out: Env = { ...env };
  const app = parseApp(stored.get(STORED.app));
  if (app !== null) {
    out.githubApp = app;
    if (!(has(env.GITHUB_CLIENT_ID) && has(env.GITHUB_CLIENT_SECRET))) {
      out.GITHUB_CLIENT_ID = app.clientId;
      out.GITHUB_CLIENT_SECRET = app.clientSecret;
    }
  }
  const resendKey = stored.get(STORED.resendKey);
  if (!has(env.RESEND_API_KEY) && has(resendKey)) out.RESEND_API_KEY = resendKey;
  // A grant from Connect Resend wins over a pasted key: connecting removes the key, so both are
  // there only for the moment between the two writes.
  const grant = stored.get(STORED.resendOauth);
  if (!has(env.RESEND_API_KEY) && has(grant) && deps !== undefined) {
    const token = await accessToken({
      db: env.DB,
      stored: grant,
      now: deps.now(),
      fetch: deps.fetch,
    });
    if (token !== null) {
      out.RESEND_API_KEY = token;
      out.resendOauth = true;
    }
  }
  const kitKey = stored.get(STORED.kitKey);
  if (!has(env.KIT_API_KEY) && has(kitKey)) out.KIT_API_KEY = kitKey;
  const segment = parse(stored.get(STORED.resendSegment)) as { id?: unknown } | null;
  if (typeof segment?.id === 'string' && segment.id !== '') out.resendSegmentId = segment.id;
  const secret = readWebhook(stored.get(STORED.resendWebhook)).secret;
  if (!has(env.PROVIDER_WEBHOOK_SECRET) && has(secret)) out.PROVIDER_WEBHOOK_SECRET = secret;
  return out;
}

/** Whether sign-in can start: the two secrets, or an app from Connect GitHub. */
export function signInReady(env: Env): boolean {
  return has(env.GITHUB_CLIENT_ID) && has(env.GITHUB_CLIENT_SECRET);
}
