// Connect Resend's two public routes (CP-0018 A3; Interfaces tab, Worker API). GET
// /oauth/resend/client serves the site's client ID metadata document; GET /oauth/resend/callback is
// where Resend sends the writer back after they approve. The sign-in itself starts behind admin
// access, from POST /api/admin/provider with `{ "provider": "resend", "oauth": true }`.
import type { ResendProvider } from '@shinuchi/providers';
import { equalInConstantTime } from '../crypto.js';
import { SQL } from '../db.js';
import type { Env, WorkerHandler } from '../env.js';
import { cookie, escapeHtml, json } from '../http.js';
import type { Bundle } from '../newsletter.js';
import { setupPage } from '../pages/setup.js';
import {
  clientDocument,
  finishSignIn,
  OAUTH_COOKIE,
  OAUTH_COOKIE_PATH,
  OAuthError,
} from '../resend-oauth.js';
import { resolveEnv, STORED } from '../stored.js';
import { readCookie } from './oauth.js';
import { setUpResend } from './setup.js';

/** The cookie's attributes: the callback alone receives it, for the 15 minutes a sign-in lasts. */
export const OAUTH_COOKIE_ATTRIBUTES = `HttpOnly; Secure; SameSite=Lax; Path=${OAUTH_COOKIE_PATH}`;

/**
 * GET /oauth/resend/client: the client ID metadata document. Like every Worker reply it says
 * no-store, which Resend reads as its 5-minute floor (the guide's "Client ID Metadata Documents").
 */
export function resendClient(bundle: Bundle): WorkerHandler {
  return (request) => {
    const origin = new URL(request.url).origin;
    return Promise.resolve(json(clientDocument(origin, bundle.settings.site.title)));
  };
}

const BACK = '<p><a class="button" href="/admin/#/pages/setup">Back to Get started</a></p>';

/** What the writer reads when Resend sends them back with an error, or the swap fails. */
function failure(code: string): string {
  if (code === 'access_denied')
    return `<h1>Resend wasn't connected</h1>
<p>You didn't approve the connection at Resend. Nothing changed. To try again, press
<b>Connect Resend</b> in Get started.</p>`;
  if (code === 'expired')
    return `<h1>This link has expired</h1>
<p>Connecting Resend has to finish within 15 minutes, in the browser that started it. Press
<b>Connect Resend</b> in Get started to start again.</p>`;
  return `<h1>Resend didn't connect</h1>
<p>Resend answered <code>${escapeHtml(code)}</code>. Press <b>Connect Resend</b> in Get started to
try again. If it keeps failing, paste an API key there instead.</p>`;
}

/** GET /oauth/resend/callback?code=…&state=…, or ?error=… when the writer declined. */
export function resendCallback(options: {
  bundle: Bundle;
  now: () => Date;
  fetch: typeof fetch;
  adapter: (env: Env) => ResendProvider;
}): WorkerHandler {
  return async (request, env) => {
    const url = new URL(request.url);
    const clear = {
      'Set-Cookie': cookie(OAUTH_COOKIE, '', `${OAUTH_COOKIE_ATTRIBUTES}; Max-Age=0`),
    };
    const page = (body: string, status = 200) =>
      setupPage('Connect Resend', `${body}\n${BACK}`, { status, headers: clear });

    const declined = url.searchParams.get('error');
    if (declined !== null) return page(failure(declined), 400);

    let connected;
    try {
      connected = await finishSignIn({
        db: env.DB,
        code: url.searchParams.get('code'),
        state: url.searchParams.get('state'),
        cookieState: readCookie(request, OAUTH_COOKIE),
        now: options.now(),
        fetch: options.fetch,
        equal: equalInConstantTime,
      });
    } catch (error) {
      const code = error instanceof OAuthError ? error.code : 'unknown';
      console.warn(JSON.stringify({ route: '/oauth/resend/callback', error: code }));
      return page(failure(code), code === 'expired' ? 400 : 502);
    }

    // The grant replaces a pasted key, so the site has one way in to Resend.
    await env.DB.prepare(SQL.stateDelete).bind(STORED.resendKey).run();
    const resolved = await resolveEnv(env, ['provider', 'webhook'], {
      now: options.now,
      fetch: options.fetch,
    });
    const withToken = { ...resolved, RESEND_API_KEY: connected.grant.access };
    const problems = await setUpResend({
      env: withToken,
      bundle: options.bundle,
      adapter: options.adapter(withToken),
      origin: connected.origin,
      now: options.now(),
    });
    return page(
      `<h1>Resend is connected</h1>
<p>Your site sends through your Resend account now, with nothing to copy. It made what it needs
there: a list for your subscribers, a webhook for unsubscribes and bounces, and your sending
domain.</p>
${
  problems.length === 0
    ? ''
    : `<p class="note">${problems.map(escapeHtml).join(' ')} Press <b>Set up Resend again</b> in Get started to retry.</p>`
}`,
    );
  };
}
