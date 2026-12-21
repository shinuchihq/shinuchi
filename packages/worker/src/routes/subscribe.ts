// POST /api/subscribe (§12.4; Worker and newsletter tab, Subscribe, confirm and unsubscribe). An
// active address, a filled honeypot and a hit limit all get the same success reply, so the form can't
// be used to learn who subscribes.
import { ProviderError } from '@shinuchi/providers';
import { emailHash, ipBucket } from '../crypto.js';
import { SQL } from '../db.js';
import { normaliseEmail } from '../email-address.js';
import { errorReply, json, readBody, redirect, wantsJson } from '../http.js';
import { change, type Status } from '../ledger.js';
import type { Context } from '../context.js';
import { iso, newsletterSettings, siteInfo } from '../newsletter.js';
import { CONFIRM_TTL_S, hmacKey, signToken } from '../tokens.js';
import { ulid } from '../ulid.js';

const DAY = 24 * 60 * 60 * 1000;
const PER_HOUR = 5;

export async function subscribe(request: Request, ctx: Context): Promise<Response> {
  const settings = newsletterSettings(ctx.bundle);
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const asJson = wantsJson(request, body);
  // 1. The newsletter must be on, with its provider's key.
  if (!settings.enabled || ctx.provider === null) return errorReply('unavailable', asJson);
  const success = () => (asJson ? json({ ok: true }) : redirect('/subscribe/check-email/'));
  // 2. The honeypot.
  if ((body.data.website ?? '') !== '') return success();
  // 3. The address and its source.
  const email = normaliseEmail(body.data.email);
  if (email === null) return errorReply('invalid_email', asJson);
  const referer = (() => {
    try {
      return new URL(request.headers.get('Referer') ?? '').pathname;
    } catch {
      return '';
    }
  })();
  const source = (body.data.source ?? '').slice(0, 200) || referer || '/subscribe/';
  const { env } = ctx;
  const now = ctx.now();
  const key = await hmacKey(env);
  // 4. Five requests per hashed IP an hour.
  const bucket = await ipBucket(key, request.headers.get('CF-Connecting-IP') ?? 'unknown', now);
  const count = await env.DB.prepare(SQL.rateCount)
    .bind(bucket, iso(new Date(now.getTime() + DAY)))
    .first<{ count: number }>();
  if ((count?.count ?? 0) > PER_HOUR) return success();
  // 5. The row.
  const row = await env.DB.prepare(SQL.subscriberByEmail)
    .bind(email)
    .first<{ id: string; status: string; confirm_sent_at: string | null }>();
  if (row?.status === 'active') return success();
  if (
    row?.status === 'pending' &&
    row.confirm_sent_at !== null &&
    now.getTime() - Date.parse(row.confirm_sent_at) < DAY
  ) {
    return success();
  }
  if (row?.status === 'erased') return success();
  const at = iso(now);
  const id = row?.id ?? ulid(now.getTime());
  const notice = ctx.bundle.settings.consentNoticeVersion;
  const consent = {
    type: 'requested',
    noticeVersion: notice,
    evidence: JSON.stringify({ page: source }),
    at,
  };
  // A new row is inserted first, and its event and count follow only if it was; a returning row is
  // re-pended. Either way a racing request that lost writes nothing, and leaves the confirmation to
  // the one that won.
  const requested = change(env.DB, {
    id,
    from: row === null ? null : (row.status as Status),
    to: 'pending',
    write: [
      row === null
        ? env.DB.prepare(SQL.subscriberInsert).bind(id, email, source, at)
        : env.DB.prepare(SQL.subscriberRepend).bind(id, source, at, row.status),
    ],
    consent,
    provider: null,
  });
  const won = requested.won(await env.DB.batch(requested.statements));
  // 6. Reply at once; the confirmation goes out after.
  if (won) ctx.waitUntil(sendConfirmation(ctx, id, email, key, now));
  return success();
}

/** The confirmation email, within the day's cap; a row over the cap waits for the dispatcher. */
export async function sendConfirmation(
  ctx: Context,
  id: string,
  email: string,
  key: CryptoKey,
  now: Date,
): Promise<boolean> {
  const { env, provider } = ctx;
  if (provider?.sendConfirmation === undefined) return false;
  const settings = newsletterSettings(ctx.bundle);
  const counter = `confirmations:${iso(now).slice(0, 10)}`;
  const site = siteInfo(ctx.bundle);
  const token = await signToken(
    key,
    'confirm',
    id,
    Math.floor(now.getTime() / 1000) + CONFIRM_TTL_S,
  );
  // A place under the day's cap is taken before the send, so sign-ups at once can't all have the
  // last one.
  const shell = provider.capabilities.confirmations === 'shell';
  if (shell) {
    const place = await env.DB.prepare(SQL.confirmationTake)
      .bind(counter, settings.maxConfirmationsPerDay)
      .first();
    if (place === null) return false;
  }
  try {
    await provider.sendConfirmation(email, `${site.url}/api/confirm?t=${token}`, site);
  } catch (error) {
    console.error(
      JSON.stringify({
        route: '/api/subscribe',
        step: 'confirmation',
        error: error instanceof Error ? error.message : String(error),
        emailHash: await emailHash(email),
      }),
    );
    // A definite refusal sent nothing, so it gives its place back; an unknown outcome keeps it. An
    // address refused for good leaves the queue, as if sent, so it can't hold up the rows behind
    // it; the prune removes it after 7 days. Anything else is tried again later.
    if (error instanceof ProviderError && error.definite) {
      const writes = [
        ...(shell ? [env.DB.prepare(SQL.confirmationRelease).bind(counter)] : []),
        ...(error.status === 429
          ? []
          : [env.DB.prepare(SQL.subscriberConfirmSent).bind(id, iso(now))]),
      ];
      if (writes.length > 0) await env.DB.batch(writes);
    }
    return false;
  }
  await env.DB.prepare(SQL.subscriberConfirmSent).bind(id, iso(now)).run();
  return true;
}
