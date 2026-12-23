// Connect GitHub and Get started (CP-0004; Interfaces tab, Worker API; Worker and newsletter tab,
// Setup). GET /oauth/setup sends GitHub the site's app manifest, GET /oauth/setup/callback keeps the
// app GitHub made, and GET /oauth/setup/status tells /admin whether sign-in can start. Behind admin
// access, GET /api/admin/setup reports what setup still needs, and POST /api/admin/provider keeps an
// email provider's key and, with Resend, makes the segment and the webhook the site needs.
import { ProviderError, type KitProvider, type ResendProvider } from '@shinuchi/providers';
import { adminLogins } from '../admin.js';
import { base64url, equalInConstantTime, randomBytes } from '../crypto.js';
import { setState, SQL } from '../db.js';
import type { Env, WorkerHandler } from '../env.js';
import { appManifest, appName, convertManifest, GithubError } from '../github-app.js';
import { cookie, escapeHtml, json, jsonError, readJsonObject } from '../http.js';
import { iso, newsletterSettings, type Bundle } from '../newsletter.js';
import { setupPage } from '../pages/setup.js';
import {
  has,
  parseApp,
  readStored,
  resolveEnv,
  signInReady,
  STORED,
  type StoredGithubApp,
} from '../stored.js';
import { readCookie, STATE_COOKIE } from './oauth.js';
import { pointWebhook, readWebhook, webhookUrl } from '../webhooks.js';
import { OAUTH_COOKIE, readGrant, revokeGrant, startSignIn } from '../resend-oauth.js';
import { OAUTH_COOKIE_ATTRIBUTES } from './resend.js';
import type { Context } from '../context.js';

const STATE_ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax; Path=/oauth';

const NO_ADMIN = `<h1>Who runs this site?</h1>
<p>Before it connects to GitHub, your site needs to know your GitHub username. In Cloudflare, open
<b>Workers &amp; Pages</b>, this Worker, then <b>Settings</b> → <b>Variables and Secrets</b>, and add
a secret named <code>ADMIN_LOGINS</code> that holds your GitHub username. Then reload this page.</p>`;

/** GET /oauth/setup: the page that sends GitHub the manifest. */
export const setupStart: WorkerHandler = async (request, given) => {
  const url = new URL(request.url);
  const logins = adminLogins(given);
  if (logins.length === 0) return setupPage('Connect GitHub', NO_ADMIN, { status: 409 });
  if (has(given.GITHUB_CLIENT_ID) && has(given.GITHUB_CLIENT_SECRET)) {
    return setupPage(
      'Connect GitHub',
      `<h1>GitHub is already connected</h1>
<p>This site signs in with the <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code>
secrets in Cloudflare. To connect a new app here instead, remove those two secrets first.</p>
<p><a class="button" href="/admin/">Open the editor</a></p>`,
    );
  }
  const env = await resolveEnv(given, ['app']);
  const state = base64url(randomBytes(32));
  const manifest = appManifest(url.origin, appName(url.hostname));
  const existing = env.githubApp;
  return setupPage(
    'Connect GitHub',
    `<h1>Connect your site to GitHub</h1>
${
  existing === undefined
    ? ''
    : `<p class="note">This site already has an app, <b>${escapeHtml(existing.slug)}</b>. Make a new one only if that one stopped working, for example because it was deleted on GitHub.</p>`
}
<p>Your editor saves your writing to your site's repository on GitHub. For that, your site makes
its own small GitHub App, which may change that one repository and nothing else.</p>
<ol>
<li><a href="https://github.com/login" target="_blank" rel="noopener">Sign in to GitHub</a> as
<b>${escapeHtml(logins.join(' or '))}</b>, if you aren't already: this site accepts an app made by
that account only.</li>
<li>Press <b>Create the app</b>. GitHub opens with everything filled in: press
<b>Create GitHub App</b> there.</li>
<li>Install the app on your site's repository. GitHub then brings you back to your editor.</li>
</ol>
<form method="post" action="https://github.com/settings/apps/new?state=${state}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<button type="submit">Create the app</button>
</form>
<p class="note">If GitHub asks you to sign in and then shows an empty form, come back to this page and
press <b>Create the app</b> again. GitHub needs a name nobody else uses; if it says the name is taken,
change the name there.</p>`,
    {
      formToGithub: true,
      headers: { 'Set-Cookie': cookie(STATE_COOKIE, state, `${STATE_ATTRIBUTES}; Max-Age=3600`) },
    },
  );
};

/** GET /oauth/setup/callback?code=…&state=…: keep the app GitHub made, if an admin owns it. */
export function setupCallback(deps: { now: () => Date; fetch: typeof fetch }): WorkerHandler {
  return async (request, env) => {
    const url = new URL(request.url);
    const clear = { 'Set-Cookie': cookie(STATE_COOKIE, '', `${STATE_ATTRIBUTES}; Max-Age=0`) };
    const page = (title: string, body: string, status = 200) =>
      setupPage(title, body, { status, headers: clear });

    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const expected = readCookie(request, STATE_COOKIE);
    if (
      !has(code ?? undefined) ||
      !has(state ?? undefined) ||
      !has(expected ?? undefined) ||
      !(await equalInConstantTime(state ?? '', expected ?? ''))
    ) {
      return page(
        'Connect GitHub',
        `<h1>This link has expired</h1>
<p>Connecting GitHub has to finish within an hour, in the browser that started it.
<a href="/oauth/setup">Start again</a>.</p>`,
        400,
      );
    }
    const logins = adminLogins(env);
    if (logins.length === 0) return page('Connect GitHub', NO_ADMIN, 409);

    let app;
    try {
      app = await convertManifest(code ?? '', deps.fetch, deps.now());
    } catch (error) {
      console.warn(
        JSON.stringify({
          route: '/oauth/setup/callback',
          error: error instanceof GithubError ? error.message : 'unknown',
        }),
      );
      return page(
        'Connect GitHub',
        `<h1>GitHub didn't hand over the app</h1>
<p>GitHub may be busy, or this page was opened twice. <a href="/oauth/setup">Try again</a>; if
GitHub made an app anyway, delete it first under <b>Settings</b> → <b>Developer settings</b> →
<b>GitHub Apps</b>.</p>`,
        502,
      );
    }
    if (app.ownerType !== 'User' || !logins.includes(app.owner.toLowerCase())) {
      return page(
        'Connect GitHub',
        `<h1>This app belongs to another account</h1>
<p>GitHub made the app <b>${escapeHtml(app.slug)}</b> for <b>${escapeHtml(app.owner)}</b>, but this
site accepts an app made by <b>${escapeHtml(logins.join(' or '))}</b> only. Delete
<b>${escapeHtml(app.slug)}</b> on GitHub (<b>Settings</b> → <b>Developer settings</b> →
<b>GitHub Apps</b>), sign in to GitHub as ${escapeHtml(logins.join(' or '))}, and
<a href="/oauth/setup">start again</a>.</p>
${
  app.ownerType === 'User'
    ? ''
    : '<p class="note">For a repository that belongs to an organisation, make the app by hand, as the setup guide explains.</p>'
}`,
        403,
      );
    }
    const stored: StoredGithubApp = {
      id: app.id,
      slug: app.slug,
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      pem: app.pem,
      owner: app.owner,
      htmlUrl: app.htmlUrl,
      createdAt: app.createdAt,
    };
    await setState(env.DB, STORED.app, JSON.stringify(stored), iso(deps.now()));
    const install = has(app.htmlUrl) ? app.htmlUrl : `https://github.com/apps/${app.slug}`;
    return page(
      'Install your GitHub App',
      `<h1>Your GitHub App is ready</h1>
<p>One more step: install it on your site's repository.</p>
<ol>
<li>Press <b>Install on GitHub</b>, then <b>Install</b> on the app's page.</li>
<li>Choose <b>Only select repositories</b>, pick your site's repository, and press
<b>Install</b>.</li>
</ol>
<p><a class="button" href="${escapeHtml(install)}">Install on GitHub</a></p>
<p class="note">GitHub then brings you back to your editor, where you sign in with GitHub.</p>`,
    );
  };
}

/** GET /oauth/setup/status: whether sign-in can start, so /admin shows the editor or Connect GitHub. */
export const setupStatus: WorkerHandler = async (_request, given) => {
  const env = await resolveEnv(given, ['github']);
  return json({ connected: signInReady(env) });
};

/** The sending domain: the From address's, else the site's own domain. */
function sendingDomain(bundle: Bundle): string | null {
  const from = newsletterSettings(bundle).fromEmail;
  const at = from.lastIndexOf('@');
  if (at > 0) return from.slice(at + 1).toLowerCase();
  const host = new URL(bundle.settings.site.url).hostname;
  return host === 'example.com' || host.endsWith('.workers.dev') ? null : host;
}

/** The id of the segment the site made at Resend, from its stored record. */
function parseSegment(value: string | undefined): string | null {
  try {
    const id = (JSON.parse(value ?? 'null') as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

/**
 * The Resend part of setup: a segment when Settings names none, the webhook (unless the writer runs
 * their own with PROVIDER_WEBHOOK_SECRET), and the sending domain, added when Resend lacks it.
 * Each step that fails reports it and leaves the rest; running it again is safe.
 */
export async function setUpResend(options: {
  env: Env;
  bundle: Bundle;
  adapter: ResendProvider;
  origin: string;
  now: Date;
}): Promise<string[]> {
  const { env, bundle, adapter } = options;
  const problems: string[] = [];
  const stored = await readStored(env.DB, [STORED.resendSegment, STORED.resendWebhook]);
  const at = iso(options.now);

  // A segment the site made that this account doesn't hold: the writer connected another Resend
  // account (or deleted the segment there). The site's segment and webhook belong to the old one,
  // so they are made again here, and every active subscriber is copied in by the dispatcher's sync,
  // as after a failed sync. The old account keeps its copy.
  const made = parseSegment(stored.get(STORED.resendSegment));
  let remakeWebhook = false;
  if (newsletterSettings(bundle).providerOptions.resend.segmentId === '' && made !== null) {
    try {
      if (!(await adapter.hasSegment(made))) {
        await env.DB.batch([
          env.DB.prepare(SQL.stateDelete).bind(STORED.resendSegment),
          env.DB.prepare(SQL.stateDelete).bind(STORED.resendWebhook),
          env.DB.prepare(SQL.stateDelete).bind('sync.after'),
          env.DB.prepare(SQL.resyncResend),
        ]);
        // The old webhook's secret was the site's own, not one the writer set.
        remakeWebhook = stored.delete(STORED.resendWebhook);
        stored.delete(STORED.resendSegment);
        console.warn(JSON.stringify({ route: 'setup', resend: 'another account' }));
      }
    } catch (error) {
      problems.push(
        `Resend didn't say whether it holds your subscriber segment (${message(error)}).`,
      );
    }
  }

  if (
    newsletterSettings(bundle).providerOptions.resend.segmentId === '' &&
    !stored.has(STORED.resendSegment)
  ) {
    try {
      const name = `${bundle.settings.site.title} subscribers`.slice(0, 100);
      const segment = await adapter.createSegment(name);
      await setState(env.DB, STORED.resendSegment, JSON.stringify({ ...segment, name }), at);
    } catch (error) {
      problems.push(`Resend didn't make the subscriber segment (${message(error)}).`);
    }
  }

  if (remakeWebhook || !has(env.PROVIDER_WEBHOOK_SECRET) || stored.has(STORED.resendWebhook)) {
    const url = webhookUrl(bundle, 'resend', options.origin);
    try {
      if (url !== null)
        await pointWebhook({
          db: env.DB,
          key: STORED.resendWebhook,
          stored: readWebhook(stored.get(STORED.resendWebhook)),
          url,
          at,
          make: (to) => adapter.createWebhook(to),
          remove: (id) => adapter.deleteWebhook(id),
        });
    } catch (error) {
      problems.push(`Resend didn't make the webhook (${message(error)}).`);
    }
  }

  const domain = sendingDomain(bundle);
  if (domain !== null) {
    try {
      const known = (await adapter.domains()).find((d) => d.name.toLowerCase() === domain);
      if (known === undefined) await adapter.createDomain(domain);
    } catch (error) {
      problems.push(`Resend didn't add ${domain} (${message(error)}).`);
    }
  }
  return problems;
}

/**
 * The Kit part of setup: the webhook endpoint that tells the site about confirmations and
 * unsubscribes, made at Connect so a new reader is confirmed on the site within minutes, not after
 * the next daily run, which only repairs it (CP-0018 B2). A plan without webhooks is reported and
 * left to the daily run, which stores it as `unavailable` and raises the notice.
 */
async function setUpKit(options: {
  env: Env;
  bundle: Bundle;
  adapter: KitProvider;
  origin: string;
  now: Date;
}): Promise<string[]> {
  const { env, bundle, adapter } = options;
  if (typeof adapter.createWebhookEndpoint !== 'function') return [];
  const url = webhookUrl(bundle, 'kit', options.origin);
  if (url === null) return [];
  const at = iso(options.now);
  const stored = await readStored(env.DB, ['kit.webhook']);
  try {
    await pointWebhook({
      db: env.DB,
      key: 'kit.webhook',
      stored: readWebhook(stored.get('kit.webhook')),
      url,
      at,
      make: (to) => adapter.createWebhookEndpoint(to),
      remove: (id) => adapter.deleteWebhookEndpoint(id),
    });
  } catch (error) {
    if (error instanceof ProviderError && (error.status === 401 || error.status === 403))
      return [
        "Kit's plan doesn't include webhooks, so changes made at Kit reach the site once a day.",
      ];
    return [`Kit didn't make the webhook (${message(error)}). The daily run tries again.`];
  }
  return [];
}

const message = (error: unknown) =>
  error instanceof ProviderError && error.status === 401
    ? 'the API key was refused'
    : error instanceof Error
      ? error.message
      : String(error);

/**
 * A Domain Connect link only when it adds sending records alone. Resend's template has an `inbound`
 * group, an MX record that would send the domain's own mail to Resend, and a link that names no
 * groups applies them all (Domain-Connect/Templates, resend.com.mail-send-and-receive-hybrid.json,
 * read 16 Dec 2026). So a link is offered only when its groupId names groups and none is inbound;
 * otherwise the writer adds the records shown, as before.
 */
function sendingOnly(
  link: { url: string; dnsProvider: string } | null,
): { url: string; dnsProvider: string } | null {
  if (link === null) return null;
  let groups: string[];
  try {
    groups = (new URL(link.url).searchParams.get('groupId') ?? '')
      .split(',')
      .map((g) => g.trim().toLowerCase())
      .filter((g) => g !== '');
  } catch {
    return null;
  }
  return groups.length > 0 && !groups.includes('inbound') ? link : null;
}

/** GET /api/admin/setup: what setup has done and what it still needs (never a key's value). */
export async function setupFacts(request: Request, ctx: Context): Promise<Response> {
  const origin = new URL(request.url).origin;
  return json(await facts(ctx, origin));
}

/** `resendKey`: a key just kept, which the request's own env doesn't hold yet. */
async function facts(ctx: Context, origin: string, resendKey?: string) {
  const raw = ctx.secrets;
  const stored = await readStored(raw.DB, [
    STORED.app,
    STORED.resendKey,
    STORED.kitKey,
    STORED.resendSegment,
    STORED.resendWebhook,
    STORED.resendOauth,
    'github.tokens',
    'kit.webhook',
  ]);
  // The provider's key as the request resolved it: a fresh access token after Connect Resend.
  const resolved = await resolveEnv(raw, ['github', 'webhook']);
  const key = resendKey ?? ctx.env.RESEND_API_KEY;
  const env = has(key) ? { ...resolved, RESEND_API_KEY: key } : resolved;
  const grant = readGrant(stored.get(STORED.resendOauth));
  const app = parseApp(stored.get(STORED.app));
  const { site } = ctx.bundle.settings;
  const settings = newsletterSettings(ctx.bundle);
  const siteHost = new URL(site.url).hostname;
  const providerId = settings.provider;
  const keyFrom = (secret: string | undefined, key: string) =>
    has(secret) ? 'secret' : stored.has(key) ? 'stored' : null;

  let domain: {
    name: string;
    status: string;
    records: { type: string; name: string; value: string; status: string; priority?: number }[];
    /** Domain Connect: add the records at the DNS provider with one approval (CP-0018 A3). */
    connect?: { url: string; dnsProvider: string } | null;
  } | null = null;
  let providerError: string | null = null;
  const domainName = sendingDomain(ctx.bundle);
  if (providerId === 'resend' && has(env.RESEND_API_KEY) && domainName !== null) {
    try {
      const adapter = ctx.adapterWith('resend', env.RESEND_API_KEY) as ResendProvider;
      const known = (await adapter.domains()).find((d) => d.name.toLowerCase() === domainName);
      if (known !== undefined) {
        const full = await adapter.domain(known.id);
        const connect =
          full.status === 'verified'
            ? null
            : await adapter.connectLink(known.id).then(sendingOnly, () => null);
        domain = {
          name: full.name,
          status: full.status,
          connect,
          records: full.records.map(({ type, name, value, status, priority }) => ({
            type,
            name,
            value,
            status,
            ...(priority === undefined ? {} : { priority }),
          })),
        };
      } else {
        domain = { name: domainName, status: 'missing', records: [] };
      }
    } catch (error) {
      providerError = message(error);
    }
  }

  const kitWebhook = stored.has('kit.webhook')
    ? readWebhook(stored.get('kit.webhook')).unavailable === true
      ? 'unavailable'
      : 'created'
    : null;

  return {
    github: {
      connected: signInReady(env),
      via:
        has(raw.GITHUB_CLIENT_ID) && has(raw.GITHUB_CLIENT_SECRET)
          ? 'secrets'
          : app === null
            ? null
            : 'app',
      app: app?.slug ?? null,
      appUrl: app === null ? null : `https://github.com/settings/apps/${app.slug}`,
      tokens: stored.get('github.tokens') ?? null,
    },
    site: {
      url: site.url,
      customDomain: siteHost !== 'example.com' && !siteHost.endsWith('.workers.dev'),
      urlSet: siteHost !== 'example.com',
      titleSet: site.title !== '' && site.title !== 'My site',
      contactEmail: site.contactEmail !== '',
      postalAddress: site.postalAddress !== '',
    },
    newsletter: {
      enabled: settings.enabled,
      provider: providerId,
      fromEmail: settings.fromEmail !== '',
      testTo: settings.testTo !== '',
      testTagId: settings.providerOptions.kit.testTagId.trim() !== '',
      startedAt: settings.startedAt !== null,
    },
    provider: {
      id: providerId,
      key:
        providerId === 'resend'
          ? has(raw.RESEND_API_KEY)
            ? 'secret'
            : grant !== null && grant.ended === undefined
              ? 'oauth'
              : keyFrom(raw.RESEND_API_KEY, STORED.resendKey)
          : keyFrom(raw.KIT_API_KEY, STORED.kitKey),
      // Resend refused the connection's refresh: the writer connects again (CP-0018 A3).
      oauthEnded: grant?.ended !== undefined,
      // The other provider has a key: connected, but not yet chosen in Site settings (CP-0018 A11).
      otherKey:
        (providerId === 'resend'
          ? keyFrom(raw.KIT_API_KEY, STORED.kitKey)
          : ((grant !== null && grant.ended === undefined ? 'oauth' : null) ??
            keyFrom(raw.RESEND_API_KEY, STORED.resendKey))) !== null,
      segment:
        settings.providerOptions.resend.segmentId !== ''
          ? 'settings'
          : stored.has(STORED.resendSegment)
            ? 'created'
            : null,
      webhook:
        providerId === 'kit'
          ? kitWebhook
          : stored.has(STORED.resendWebhook)
            ? 'created'
            : has(raw.PROVIDER_WEBHOOK_SECRET)
              ? 'secret'
              : null,
      formId: settings.providerOptions.kit.formId !== '',
      domain,
      error: providerError,
    },
    scheduling: has(raw.DEPLOY_HOOK_URL) ? 'deploy_hook' : app === null ? null : 'github_app',
    // p=none alone is a valid record. A rua address brings aggregate XML reports every half hour,
    // which a writer can't use (CP-0018 C1).
    dmarc: domainName === null ? null : 'v=DMARC1; p=none',
    origin,
  };
}

/**
 * POST /api/admin/provider, `{ "provider": "resend" | "kit", "apiKey": "…" }`: checks the key with
 * the provider and keeps it, then, with Resend, makes what the site needs. Without `apiKey` it runs
 * the Resend steps again with the key the site has. Answers with the same facts as GET.
 */
export async function connectProvider(request: Request, ctx: Context): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const id = body.provider;
  if (id !== 'resend' && id !== 'kit')
    return jsonError('not_allowed', 'Choose resend or kit as the provider.', 400);
  const origin = new URL(request.url).origin;
  const now = ctx.now();
  // Connect Resend: the Worker keeps the sign-in's state and verifier, and the browser goes to
  // Resend's authorize address with a cookie that only the callback receives (CP-0018 A3).
  if (id === 'resend' && body.oauth === true) {
    const started = await startSignIn(ctx.env.DB, origin, now);
    return json({ authorize: started.url }, 200, {
      'Set-Cookie': cookie(OAUTH_COOKIE, started.state, `${OAUTH_COOKIE_ATTRIBUTES}; Max-Age=900`),
    });
  }
  const given = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const env = await resolveEnv(ctx.env, ['provider', 'webhook']);
  const apiKey = given !== '' ? given : id === 'resend' ? env.RESEND_API_KEY : env.KIT_API_KEY;
  if (!has(apiKey))
    return jsonError(
      'not_allowed',
      `Paste your ${id === 'resend' ? 'Resend' : 'Kit'} API key.`,
      400,
    );

  const adapter = ctx.adapterWith(id, apiKey);
  if (given !== '') {
    try {
      // A read that needs a valid key: Resend's domains, or Kit's subscribers.
      if (id === 'resend') await (adapter as ResendProvider).domains();
      else await adapter.listChanges?.(iso(now));
    } catch (error) {
      const refused =
        error instanceof ProviderError && (error.status === 401 || error.status === 403);
      return jsonError(
        refused ? 'not_allowed' : 'provider_error',
        refused
          ? `${id === 'resend' ? 'Resend' : 'Kit'} refused that API key. Check that you copied all of it${id === 'resend' ? ', and that it has full access' : ''}.`
          : `${id === 'resend' ? 'Resend' : 'Kit'} couldn't be reached. Try again in a minute.`,
        refused ? 403 : 502,
      );
    }
    await setState(
      ctx.env.DB,
      id === 'resend' ? STORED.resendKey : STORED.kitKey,
      apiKey,
      iso(now),
    );
    // A pasted Resend key replaces Connect Resend's grant, which is revoked at Resend.
    if (id === 'resend') {
      const stored = await readStored(ctx.env.DB, [STORED.resendOauth]);
      if (stored.has(STORED.resendOauth)) {
        await revokeGrant(stored.get(STORED.resendOauth) ?? null, ctx.fetch);
        await ctx.env.DB.prepare(SQL.stateDelete).bind(STORED.resendOauth).run();
      }
    }
  }

  const problems =
    id === 'resend'
      ? await setUpResend({
          env: { ...env, RESEND_API_KEY: apiKey },
          bundle: ctx.bundle,
          adapter: adapter as ResendProvider,
          origin,
          now,
        })
      : await setUpKit({
          env,
          bundle: ctx.bundle,
          adapter: adapter as KitProvider,
          origin,
          now,
        });
  return json({ ...(await facts(ctx, origin, id === 'resend' ? apiKey : undefined)), problems });
}

/**
 * POST /api/admin/test (CP-0018 A3): Get started's Send me a test. One plain email through the
 * provider, from the live build's From address to its Test address, else the contact address, so the
 * writer sees the whole path work before a post goes out. Kit sends no single emails: its tests go
 * to its test tag when a post is published with Send me a test on.
 */
export async function sendSetupTest(_request: Request, ctx: Context): Promise<Response> {
  const settings = newsletterSettings(ctx.bundle);
  const { site } = ctx.bundle.settings;
  if (settings.provider === 'kit')
    return jsonError(
      'not_allowed',
      "Kit sends tests to its test tag: turn on Send me a test in a post's settings, then publish.",
      400,
    );
  const provider = ctx.adapterFor('resend');
  if (provider?.sendTransactional === undefined)
    return jsonError('unavailable', 'Connect Resend first.', 409);
  if (settings.fromEmail === '')
    return jsonError(
      'not_allowed',
      'Turn on the newsletter first, and wait for your site to publish it: the test is sent from its From address.',
      409,
    );
  const to = settings.testTo || site.contactEmail;
  if (to === '')
    return jsonError(
      'not_allowed',
      'Add a Test address in Site settings → Newsletter and publish it, then try again.',
      409,
    );
  const now = ctx.now();
  try {
    await provider.sendTransactional({
      to,
      subject: `A test from ${site.title}`,
      text: `This is a test from your site, ${site.url}.\n\nIt reached you, so your site can send email through Resend from ${settings.fromEmail}.\n`,
      html: `<p>This is a test from your site, <a href="${escapeHtml(site.url)}">${escapeHtml(site.url)}</a>.</p>\n<p>It reached you, so your site can send email through Resend from ${escapeHtml(settings.fromEmail)}.</p>\n`,
      // One per minute, however often the button is pressed.
      idempotencyKey: `setup-test:${iso(now).slice(0, 16)}`,
    });
  } catch (error) {
    return jsonError(
      'provider_error',
      `Resend didn't send it: ${message(error)}. If your domain isn't verified yet, wait for Check again to say so.`,
      502,
    );
  }
  return json({ sent: true, to });
}
