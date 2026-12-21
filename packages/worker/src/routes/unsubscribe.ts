// GET and POST /api/unsubscribe (§12.4; RFC 8058). The token never expires. A POST with
// List-Unsubscribe=One-Click unsubscribes at once and answers in text; the page's button posts
// from=page and lands on /unsubscribed/. A request without a token asks for a fresh link by email.
import { emailHash, ipBucket } from '../crypto.js';
import { SQL } from '../db.js';
import { normaliseEmail } from '../email-address.js';
import { escapeHtml, readBody, redirect, text } from '../http.js';
import { change } from '../ledger.js';
import { queueRemoval, removed } from '../removals.js';
import type { Context } from '../context.js';
import { iso, newsletterSettings, siteInfo } from '../newsletter.js';
import { readerPage } from '../pages/reader.js';
import { hmacKey, signToken, verifyToken } from '../tokens.js';

type Row = {
  id: string;
  email: string;
  status: string;
  provider: string | null;
  provider_ref: string | null;
};

function noLongerWorks(ctx: Context, status = 200): Response {
  const site = ctx.bundle.settings.site;
  if (newsletterSettings(ctx.bundle).provider === 'kit') {
    return readerPage({
      title: 'This link no longer works',
      site,
      status,
      paragraphs: [
        'Use the unsubscribe link in any recent email from this site; it works at once.',
      ],
    });
  }
  return readerPage({
    title: 'This link no longer works',
    site,
    status,
    paragraphs: ["Enter your address and we'll email you a new one."],
    form: { action: '/api/unsubscribe', fields: {}, button: 'Send me a link', email: true },
  });
}

export async function unsubscribePage(request: Request, ctx: Context): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t');
  const key = await hmacKey(ctx.env);
  const check = await verifyToken(
    key,
    'unsubscribe',
    token,
    Math.floor(ctx.now().getTime() / 1000),
  );
  if (!check.ok) return noLongerWorks(ctx);
  const site = ctx.bundle.settings.site;
  return readerPage({
    title: `Unsubscribe from ${site.title}`,
    site,
    form: {
      action: `/api/unsubscribe?t=${encodeURIComponent(token ?? '')}`,
      fields: { from: 'page' },
      button: 'Unsubscribe',
    },
  });
}

export async function unsubscribe(request: Request, ctx: Context): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t');
  const body = await readBody(request);
  if (body instanceof Response) return body;
  if (token === null) return requestLink(request, ctx, body.data.email);
  const oneClick = body.data['List-Unsubscribe'] === 'One-Click';
  const key = await hmacKey(ctx.env);
  const check = await verifyToken(
    key,
    'unsubscribe',
    token,
    Math.floor(ctx.now().getTime() / 1000),
  );
  if (!check.ok) return oneClick ? text('Bad Request', 400) : noLongerWorks(ctx, 400);
  const done = () => (oneClick ? text('Unsubscribed', 200) : redirect('/unsubscribed/'));
  const { env } = ctx;
  const row = await env.DB.prepare(SQL.subscriberById).bind(check.id).first<Row>();
  if (row === null || (row.status !== 'active' && row.status !== 'pending')) return done();
  const at = iso(ctx.now());
  const left = change(env.DB, {
    id: row.id,
    from: row.status,
    to: 'unsubscribed',
    write: [
      ...queueRemoval(env.DB, { id: row.id, from: row.status }, 'unsubscribed', at),
      env.DB.prepare(SQL.subscriberUnsubscribe).bind(row.id, at),
    ],
    consent: {
      type: 'withdrawn',
      noticeVersion: null,
      evidence: JSON.stringify({ method: oneClick ? 'one-click' : 'page' }),
      at,
    },
    provider: row.provider,
  });
  const won = left.won(await env.DB.batch(left.statements));
  // The contact is at the row's provider, which after a switch may not be the one configured now.
  const provider = ctx.adapterFor(row.provider);
  if (won && row.provider !== null && row.provider_ref !== null && provider !== null) {
    const removal = {
      id: row.id,
      provider: row.provider,
      ref: row.provider_ref,
      reason: 'unsubscribed' as const,
    };
    ctx.waitUntil(
      provider
        .removeContact(removal.ref, removal.reason)
        .then(() => env.DB.batch(removed(env.DB, removal)))
        .catch(async (error: unknown) => {
          // Still queued: the dispatcher tries again.
          console.error(
            JSON.stringify({
              route: '/api/unsubscribe',
              step: 'removeContact',
              error: error instanceof Error ? error.message : String(error),
              emailHash: await emailHash(row.email),
            }),
          );
        }),
    );
  }
  return done();
}

/**
 * A fresh unsubscribe link by email (Resend), with the sign-ups' rate limit and the same reply for
 * every address.
 */
async function requestLink(
  request: Request,
  ctx: Context,
  input: string | undefined,
): Promise<Response> {
  const site = ctx.bundle.settings.site;
  const reply = readerPage({
    title: 'Check your email',
    site,
    paragraphs: ["If that address is subscribed, we've sent it a link to unsubscribe."],
  });
  const email = normaliseEmail(input);
  const provider = ctx.provider;
  if (
    email === null ||
    provider?.sendTransactional === undefined ||
    newsletterSettings(ctx.bundle).provider === 'kit'
  )
    return reply;
  const { env } = ctx;
  const now = ctx.now();
  const key = await hmacKey(env);
  const bucket = await ipBucket(key, request.headers.get('CF-Connecting-IP') ?? 'unknown', now);
  const count = await env.DB.prepare(SQL.rateCount)
    .bind(bucket, iso(new Date(now.getTime() + 86_400_000)))
    .first<{ count: number }>();
  if ((count?.count ?? 0) > 5) return reply;
  const row = await env.DB.prepare(SQL.subscriberByEmail)
    .bind(email)
    .first<{ id: string; status: string }>();
  if (row?.status !== 'active') return reply;
  const info = siteInfo(ctx.bundle);
  const link = `${info.url}/api/unsubscribe?t=${await signToken(key, 'unsubscribe', row.id, 0)}`;
  const send = provider.sendTransactional.bind(provider);
  ctx.waitUntil(
    send({
      to: email,
      subject: `Your unsubscribe link for ${info.title}`,
      text: `Here is the link to stop getting new posts from ${info.title} by email:\n\n${link}\n\nIf you didn't ask for this, ignore this email.\n`,
      html: `<p>Here is the link to stop getting new posts from ${escapeHtml(info.title)} by email:</p><p><a href="${escapeHtml(link)}">Unsubscribe</a></p><p>If you didn't ask for this, ignore this email.</p>`,
      idempotencyKey: `unsubscribe-link:${row.id}:${iso(now).slice(0, 13)}`,
    }).catch(() => undefined),
  );
  return reply;
}
