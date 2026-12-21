// POST /api/hooks/resend and /api/hooks/kit (Interfaces tab, Worker API; Worker and newsletter tab,
// Resend adapter and Kit adapter: Webhooks). JSON only, at most 64 KB. The adapter verifies the
// signature and maps the events; a missing or bad signature gives 401, a stale timestamp or a
// malformed body 400. Verified events apply as the daily reconcile applies them, then 204.
import { ProviderError, type EmailProvider } from '@shinuchi/providers';
import { applyEvents } from '../events.js';
import { declaredOver, jsonError, text } from '../http.js';
import type { Context } from '../context.js';

const LIMIT = 64 * 1024;

export function hook(
  name: 'resend' | 'kit',
  adapter: (ctx: Context) => EmailProvider,
): (request: Request, ctx: Context) => Promise<Response> {
  return async (request, ctx) => {
    const type = (request.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return text('Unsupported Media Type', 415);
    if (declaredOver(request, LIMIT)) return text('Payload Too Large', 413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > LIMIT) return text('Payload Too Large', 413);
    const provider = adapter(ctx);
    if (provider.parseWebhook === undefined) return text('Not found', 404);
    let events;
    try {
      events = await provider.parseWebhook(
        new Request(request.url, { method: 'POST', headers: request.headers, body: raw }),
        ctx.env,
      );
    } catch (error) {
      if (error instanceof ProviderError && (error.status === 400 || error.status === 401)) {
        console.error(JSON.stringify({ route: `/api/hooks/${name}`, error: error.message }));
        return error.status === 401
          ? jsonError('not_allowed', 'The signature is missing or wrong.', 401)
          : jsonError('not_allowed', 'The request is stale or malformed.', 400);
      }
      throw error;
    }
    await applyEvents(ctx.env.DB, events, {
      provider: name,
      noticeVersion: ctx.bundle.settings.consentNoticeVersion,
      now: ctx.now(),
    });
    return new Response(null, { status: 204 });
  };
}
