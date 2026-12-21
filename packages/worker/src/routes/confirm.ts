// GET and POST /api/confirm (§12.4). The GET shows one button, so link scanners that open every GET
// confirm no one; the POST makes a pending row active.
import { emailHash } from '../crypto.js';
import { SQL } from '../db.js';
import { readBody, redirect } from '../http.js';
import { upserted } from '../events.js';
import { answers, change } from '../ledger.js';
import type { Context } from '../context.js';
import { iso, newsletterSettings, siteInfo } from '../newsletter.js';
import { readerPage } from '../pages/reader.js';
import { CONFIRM_TTL_S, hmacKey, signToken, verifyToken } from '../tokens.js';
import { welcomeEmail } from '../welcome.js';

type Row = { id: string; email: string; status: string; asked_at: string | null };

const errorPage = (code: string) => redirect(`/subscribe/error/?code=${code}#${code}`);

async function rowFor(ctx: Context, token: string | null) {
  const key = await hmacKey(ctx.env);
  const check = await verifyToken(key, 'confirm', token, Math.floor(ctx.now().getTime() / 1000));
  if (!check.ok) return { error: check.code } as const;
  const row = await ctx.env.DB.prepare(SQL.subscriberForConfirm).bind(check.id).first<Row>();
  // Whether the link was made for the request the row waits on now.
  const current = row !== null && answers(row.asked_at, (check.expiry - CONFIRM_TTL_S) * 1000);
  return { row, current } as const;
}

export async function confirmPage(request: Request, ctx: Context): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t');
  const found = await rowFor(ctx, token);
  if ('error' in found) return errorPage(found.error);
  const site = ctx.bundle.settings.site;
  if (found.row === null) return errorPage('token_expired');
  if (found.row.status === 'pending' && found.current) {
    return readerPage({
      title: 'Confirm your subscription',
      site,
      paragraphs: [`Confirm that you want new posts from ${site.title} by email.`],
      form: {
        action: '/api/confirm',
        fields: { t: token ?? '' },
        button: 'Confirm my subscription',
      },
    });
  }
  if (found.row.status === 'active') {
    return readerPage({
      title: "You're already subscribed",
      site,
      link: { href: '/', text: `Go to ${site.title}` },
    });
  }
  return readerPage({
    title: 'This link no longer works',
    site,
    paragraphs: ['Subscribe again to get a new one.'],
    link: { href: '/subscribe/', text: 'Subscribe' },
  });
}

export async function confirm(request: Request, ctx: Context): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const found = await rowFor(ctx, body.data.t ?? null);
  if ('error' in found) return errorPage(found.error);
  const row = found.row;
  if (row === null) return errorPage('token_expired');
  if (row.status === 'active') return redirect('/subscribe/confirmed/');
  if (row.status !== 'pending' || !found.current)
    return confirmPage(
      new Request(`${new URL(request.url).origin}/api/confirm?t=${body.data.t ?? ''}`),
      ctx,
    );
  const { env } = ctx;
  const at = iso(ctx.now());
  const provider = ctx.provider?.id ?? (ctx.bundle.settings.newsletter.provider as string);
  const confirmed = change(env.DB, {
    id: row.id,
    from: 'pending',
    to: 'active',
    write: [env.DB.prepare(SQL.subscriberConfirm).bind(row.id, at, provider)],
    consent: {
      type: 'confirmed',
      noticeVersion: ctx.bundle.settings.consentNoticeVersion,
      evidence: JSON.stringify({ method: 'link' }),
      at,
    },
    provider,
  });
  // A racing request that confirmed first syncs the contact and sends the welcome.
  if (confirmed.won(await env.DB.batch(confirmed.statements)))
    ctx.waitUntil(syncContact(ctx, row.id, row.email, at));
  return redirect('/subscribe/confirmed/');
}

/**
 * upsertContact, storing its ref; a failure leaves the ref null, and the dispatcher retries. A
 * provider that already holds the address as having left ends the row (CP-0013). Otherwise,
 * with welcome.enabled on Resend, the welcome email, keyed `welcome:<id>:<confirmed_at>` so a repeat
 * can't send it twice.
 */
async function syncContact(
  ctx: Context,
  id: string,
  email: string,
  confirmedAt: string,
): Promise<void> {
  const { provider } = ctx;
  if (provider === null) return;
  const log = async (step: string, error: unknown) => {
    console.error(
      JSON.stringify({
        route: '/api/confirm',
        step,
        error: error instanceof Error ? error.message : String(error),
        emailHash: await emailHash(email),
      }),
    );
  };
  try {
    const answer = await provider.upsertContact({ email, subscriberId: id });
    const db = ctx.env.DB;
    await db.batch(upserted(db, { id, provider: provider.id }, answer, iso(ctx.now())));
    // Already gone at the provider (CP-0013): the row ended, so no welcome.
    if (answer.ended !== undefined) return;
  } catch (error) {
    await log('upsertContact', error);
  }
  const { welcome } = newsletterSettings(ctx.bundle);
  if (!welcome.enabled || welcome.body.trim() === '' || provider.sendTransactional === undefined)
    return;
  try {
    const site = siteInfo(ctx.bundle);
    const token = await signToken(await hmacKey(ctx.env), 'unsubscribe', id, 0);
    await provider.sendTransactional(
      welcomeEmail({
        to: email,
        subject: welcome.subject,
        body: welcome.body,
        site,
        unsubscribeUrl: `${site.url}/api/unsubscribe?t=${token}`,
        idempotencyKey: `welcome:${id}:${confirmedAt}`,
      }),
    );
  } catch (error) {
    await log('welcome', error);
  }
}
