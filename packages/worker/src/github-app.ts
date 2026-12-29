// The site's own GitHub App (CP-0004; Worker and newsletter tab, Connect GitHub). Connect GitHub sends
// GitHub a manifest and converts the code it returns
// (https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest);
// the app's private key then signs a JWT (RS256, iat 60 s back, under 10 minutes,
// https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app)
// for the installation token that makes the rebuild commit, which Workers Builds builds although it
// changes no file (https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/).
// All read 19 and 20 Nov 2026.
import { base64url, randomBytes } from './crypto.js';
import type { StoredGithubApp } from './stored.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
const NAME_LIMIT = 34; // "The name cannot be longer than 34 characters."

/**
 * The app's name: the site's address, CMS and four random characters. GitHub refuses a name anyone
 * uses, and the first person to meet that would be a writer in the middle of setting up.
 */
export function appName(hostname: string, suffix = () => base32(4)): string {
  const base = hostname.replace(/\.workers\.dev$/i, '');
  const name = `${base} CMS ${suffix()}`;
  if (name.length <= NAME_LIMIT) return name;
  return `${(base.split('.')[0] ?? base).slice(0, 25)} CMS ${suffix()}`;
}

function base32(length: number): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  return [...randomBytes(length)].map((byte) => alphabet[byte % alphabet.length]).join('');
}

/** The manifest: §9.1's permissions, no webhook, and the site's sign-in and setup addresses. */
export function appManifest(origin: string, name: string) {
  return {
    name,
    url: origin,
    description: `Lets the editor at ${origin}/admin save to this site's repository.`,
    hook_attributes: { url: `${origin}/`, active: false },
    redirect_url: `${origin}/oauth/setup/callback`,
    callback_urls: [`${origin}/oauth/callback`],
    setup_url: `${origin}/admin/`,
    setup_on_update: false,
    public: false,
    request_oauth_on_install: false,
    default_permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
    default_events: [],
  };
}

export class GithubError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'GithubError';
  }
}

async function github(
  doFetch: typeof fetch,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await doFetch(`${API}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'shinuchi',
        ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GithubError(`GitHub couldn't be reached for ${path}`, null);
  }
  if (!response.ok)
    throw new GithubError(`GitHub answered ${String(response.status)} to ${path}`, response.status);
  return response.status === 204 ? null : await response.json<unknown>();
}

const field = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (at, key) =>
      at !== null && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined,
    value,
  );
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The conversion of a manifest code: the app's credentials and its owner, or a GithubError. */
export async function convertManifest(
  code: string,
  doFetch: typeof fetch,
  now: Date,
): Promise<StoredGithubApp & { ownerType: string }> {
  const body = await github(doFetch, `/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: 'POST',
  });
  const app = {
    id: field(body, 'id'),
    slug: text(field(body, 'slug')),
    clientId: text(field(body, 'client_id')),
    clientSecret: text(field(body, 'client_secret')),
    pem: text(field(body, 'pem')),
    owner: text(field(body, 'owner', 'login')),
    ownerType: text(field(body, 'owner', 'type')),
    htmlUrl: text(field(body, 'html_url')),
    createdAt: now.toISOString(),
  };
  if (
    typeof app.id !== 'number' ||
    app.clientId === '' ||
    app.clientSecret === '' ||
    app.pem === '' ||
    app.owner === ''
  )
    throw new GithubError("GitHub's answer had no app credentials", null);
  return { ...app, id: app.id };
}

/** DER length bytes. */
function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return [0x80 | bytes.length, ...bytes];
}

/** A PKCS#1 RSAPrivateKey wrapped as PKCS#8, which Web Crypto imports. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = [0x02, 0x01, 0x00];
  // AlgorithmIdentifier { rsaEncryption (1.2.840.113549.1.1.1), NULL }
  const algorithm = [
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ];
  const octets = [0x04, ...derLength(pkcs1.length)];
  const inner = version.length + algorithm.length + octets.length + pkcs1.length;
  const head = [0x30, ...derLength(inner), ...version, ...algorithm, ...octets];
  const out = new Uint8Array(head.length + pkcs1.length);
  out.set(head);
  out.set(pkcs1, head.length);
  return out;
}

async function signingKey(pem: string): Promise<CryptoKey> {
  const match = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(pem);
  if (match === null) throw new GithubError("The app's private key isn't PEM", null);
  const der = Uint8Array.from(atob((match[2] ?? '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const pkcs8 = match[1] === 'RSA PRIVATE KEY' ? pkcs1ToPkcs8(der) : der;
  return crypto.subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** The app's JWT: issued 60 seconds back, expiring 9 minutes on, issued by its client ID. */
export async function appJwt(app: Pick<StoredGithubApp, 'clientId' | 'pem'>, now: Date) {
  const iat = Math.floor(now.getTime() / 1000) - 60;
  const header = base64url(utf8(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = base64url(utf8(JSON.stringify({ iat, exp: iat + 600, iss: app.clientId })));
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    await signingKey(app.pem),
    utf8(`${header}.${payload}`),
  );
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

/**
 * An empty commit on the site's branch, made as the app, so Workers Builds rebuilds the site
 * (dispatcher step 1). Six calls: the installation, its token, the branch, its commit, the new
 * commit and the branch update. A branch that moved meanwhile fails the update, and the next run
 * tries again.
 */
export async function rebuildCommit(options: {
  app: Pick<StoredGithubApp, 'clientId' | 'pem'>;
  repo: string;
  /** The build's branch, or null to use the repository's default branch (one more call). */
  branch: string | null;
  message: string;
  now: Date;
  fetch: typeof fetch;
}): Promise<string> {
  const { repo, message } = options;
  const jwt = await appJwt(options.app, options.now);
  const installation = field(
    await github(options.fetch, `/repos/${repo}/installation`, { token: jwt }),
    'id',
  );
  if (typeof installation !== 'number' && typeof installation !== 'string')
    throw new GithubError("GitHub's answer had no installation", null);
  const token = text(
    field(
      await github(options.fetch, `/app/installations/${String(installation)}/access_tokens`, {
        method: 'POST',
        token: jwt,
      }),
      'token',
    ),
  );
  if (token === '') throw new GithubError("GitHub's answer had no installation token", null);
  const branch =
    options.branch ??
    text(field(await github(options.fetch, `/repos/${repo}`, { token }), 'default_branch'));
  if (branch === '') throw new GithubError("GitHub's answer had no default branch", null);
  // Each part of a branch such as release/2026 is encoded on its own; the slashes stay.
  const path = branch.split('/').map(encodeURIComponent).join('/');
  const ref = `/repos/${repo}/git/refs/heads/${path}`;
  const head = text(
    field(
      await github(options.fetch, `/repos/${repo}/git/ref/heads/${path}`, {
        token,
      }),
      'object',
      'sha',
    ),
  );
  const tree = text(
    field(
      await github(options.fetch, `/repos/${repo}/git/commits/${head}`, { token }),
      'tree',
      'sha',
    ),
  );
  if (head === '' || tree === '')
    throw new GithubError(`GitHub's answer had no ${branch} commit`, null);
  const commit = text(
    field(
      await github(options.fetch, `/repos/${repo}/git/commits`, {
        method: 'POST',
        token,
        body: { message, tree, parents: [head] },
      }),
      'sha',
    ),
  );
  if (commit === '') throw new GithubError("GitHub's answer had no new commit", null);
  await github(options.fetch, ref, { method: 'PATCH', token, body: { sha: commit, force: false } });
  return commit;
}
