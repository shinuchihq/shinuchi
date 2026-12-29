// @shinuchi/worker: createWorker() (§13; Worker and newsletter tab). The Worker runs only for /api/*
// and /oauth/* (run_worker_first) and for its Cron Trigger; readers' requests never reach it.
import { adminBatchBudget, requestBudget, type Budget } from './budget.js';
import { context, type Context } from './context.js';
import { bundle as privateBundle, type PrivateOutbox } from './bundle.js';
import {
  lastDispatchAt,
  needsAttention,
  pingAllowsRun,
  runDispatcher,
  scheduleCheck,
} from './dispatcher/run.js';
import type { Env, WorkerHandler, WorkerModule } from './env.js';
import { declaredOver, json, jsonError, withWorkerHeaders } from './http.js';
import { route, ROUTE_KEY, type Routes } from './router.js';
import { authorize, callback, renew } from './routes/oauth.js';
import { confirm, confirmPage } from './routes/confirm.js';
import { subscribe } from './routes/subscribe.js';
import { hook } from './routes/hooks.js';
import {
  dismiss,
  erase,
  exportSubscribers,
  importSubscribers,
  stats,
  sync,
} from './routes/admin.js';
import { checkAdmin } from './admin.js';
import { kitFor, providerFor, resendFor, type ProviderDeps } from './provider.js';
import {
  connectProvider,
  sendSetupTest,
  setupCallback,
  setupFacts,
  setupStart,
  setupStatus,
} from './routes/setup.js';
import { resolveEnv, type Need } from './stored.js';
import { unsubscribe, unsubscribePage } from './routes/unsubscribe.js';
import type { EmailProvider, ResendProvider } from '@shinuchi/providers';
import { tokenSecretOk } from './tokens.js';
import { resendCallback, resendClient } from './routes/resend.js';
import { VERSION } from './version.js';

export type { Env, WorkerHandler, WorkerModule } from './env.js';

export interface CreateWorkerOptions {
  /** Fork routes: the key 'hello' serves /api/x/hello. */
  routes?: Record<string, WorkerHandler>;
  /** The same third-party modules passed to shell(). */
  modules?: WorkerModule[];
}

/** Test seams: the private bundle and the clock. Sites never pass these. */
export interface WorkerInternals {
  bundle?: Pick<PrivateOutbox, 'nextScheduledAt' | 'settings' | 'repo'> &
    Partial<Pick<PrivateOutbox, 'builtAt'>>;
  now?: () => Date;
  /** The email provider for these settings, or null while its key is missing. */
  provider?: (env: Env) => EmailProvider | null;
  /** The adapter for a named provider, for erase and the provider switch. */
  adapter?: (env: Env, id: 'resend' | 'kit') => EmailProvider | null;
  /** Outside calls the Worker makes itself, such as GitHub's user check. */
  fetch?: typeof fetch;
  /** The adapters' wait between calls, so tests needn't wait. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * The `builtAt` a ping sends, as `{ "builtAt": "2026-12-16T06:04:59Z" }`, or null. Older ping
 * scripts send no body, and anything unreadable counts as none, so those pings run as before.
 */
async function pingBuiltAt(request: Request): Promise<string | null> {
  if (declaredOver(request, 1024)) return null;
  try {
    const text = await request.text();
    if (text.length > 1024) return null;
    const value = (JSON.parse(text) as { builtAt?: unknown } | null)?.builtAt;
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

export function createWorker(
  options: CreateWorkerOptions = {},
  internals: WorkerInternals = {},
): ExportedHandler<Env> {
  const bundle = internals.bundle ?? privateBundle;
  const now = internals.now ?? (() => new Date());
  const deps = {
    now,
    ...(internals.fetch === undefined ? {} : { fetch: internals.fetch }),
    ...(internals.sleep === undefined ? {} : { sleep: internals.sleep }),
  };
  // Adapter deps whose fetch counts each call, so a handler can charge its budget for the calls its
  // adapters really made, whatever one contact costs at the provider (D27).
  const counting = () => {
    let calls = 0;
    const outside = internals.fetch ?? fetch;
    const counted: typeof fetch = (input, init) => {
      calls += 1;
      return outside(input, init);
    };
    return { deps: { ...deps, fetch: counted }, calls: () => calls };
  };
  const adapterOf = (env: Env, id: 'resend' | 'kit', adapterDeps: ProviderDeps = deps) => {
    if (internals.adapter !== undefined) return internals.adapter(env, id);
    if (id === 'resend') return env.RESEND_API_KEY ? resendFor(env, bundle, adapterDeps) : null;
    return env.KIT_API_KEY ? kitFor(env, bundle, adapterDeps) : null;
  };
  // One context per request, every call counted on its budget. A secret in Cloudflare wins; what it
  // lacks comes from `state`, set by Get started (CP-0004).
  const open = async (
    given: Env,
    budget: Budget,
    needs: readonly Need[],
    waitUntil: (promise: Promise<unknown>) => void,
  ): Promise<Context> => {
    const secrets = budget.env(given);
    const env = await resolveEnv(secrets, needs, {
      now,
      fetch: budget.fetch(internals.fetch ?? fetch),
    });
    const counted = counting();
    return context({
      env,
      secrets,
      bundle,
      now,
      budget,
      provider:
        internals.provider === undefined
          ? providerFor(env, bundle, counted.deps)
          : internals.provider(env),
      providerCalls: counted.calls,
      adapter: (id) => adapterOf(env, id, counted.deps),
      adapterWith: (id, apiKey) =>
        id === 'resend'
          ? resendFor({ ...env, RESEND_API_KEY: apiKey }, bundle, counted.deps)
          : kitFor({ ...env, KIT_API_KEY: apiKey }, bundle, counted.deps),
      waitUntil,
      ...(internals.fetch === undefined ? {} : { fetch: internals.fetch }),
    });
  };
  const newsletter =
    (
      handler: (request: Request, ctx: Context) => Promise<Response>,
      needs: readonly Need[] = ['provider'],
    ): WorkerHandler =>
    async (request, given, ctx) =>
      handler(
        request,
        await open(given, requestBudget(), needs, (promise) => {
          ctx.waitUntil(promise);
        }),
      );
  const admin =
    (handler: (request: Request, ctx: Context) => Promise<Response>): WorkerHandler =>
    async (request, given, ctx) => {
      // Every call this request makes counts itself, the GitHub check included, so import and sync
      // stay inside D27.
      const budget = adminBatchBudget();
      const access = await checkAdmin(
        request,
        budget.env(given),
        now(),
        budget.fetch(internals.fetch ?? fetch),
      );
      if (!access.ok) return access.response;
      const response = await handler(
        request,
        await open(given, budget, ['provider'], (promise) => {
          ctx.waitUntil(promise);
        }),
      );
      if (access.setCookie === undefined) return response;
      const out = new Response(response.body, response);
      out.headers.append('Set-Cookie', access.setCookie);
      return out;
    };
  const dispatch = async (given: Env) => {
    const env = await resolveEnv(given, ['provider', 'app'], {
      now,
      fetch: internals.fetch ?? fetch,
    });
    const counted = counting();
    return runDispatcher(env, bundle, {
      now,
      ...(internals.provider === undefined
        ? { provider: providerFor(env, bundle, counted.deps), providerCalls: counted.calls }
        : { provider: internals.provider(env) }),
      adapter: (id) => adapterOf(env, id, counted.deps),
      ...(internals.fetch === undefined ? {} : { fetch: internals.fetch }),
    }).catch((error: unknown) => {
      console.error(
        JSON.stringify({
          route: 'dispatcher',
          error: error instanceof Error ? error.name : 'Error',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    });
  };

  const routes: Routes = {
    '/api/health': {
      GET: async (_request, env) => {
        try {
          const [last, attention] = await Promise.all([
            lastDispatchAt(env),
            needsAttention(env, now()),
          ]);
          return json({
            // A TOKEN_SECRET under 32 characters makes health say ok: false (Security primitives).
            ok: tokenSecretOk(env),
            version: VERSION,
            lastDispatchAt: last,
            needsAttention: attention,
          });
        } catch {
          // The database is unreachable or not migrated yet; the line still answers.
          return json({ ok: false, version: VERSION, lastDispatchAt: null, needsAttention: 0 });
        }
      },
    },
    // Wakes the dispatcher at most once a minute (§13.1). Only the site's own host may, so a Preview
    // or Version URL of a build can never start a send (Security primitives, Who is calling). A ping
    // from a build newer than this Worker's reached the old version mid-rollout: it is told to retry
    // and leaves the gate alone, so the new version's run is not held for a minute (CP-0018 C2).
    '/api/internal/deployed': {
      POST: async (request, env, ctx) => {
        if (new URL(request.url).host === new URL(bundle.settings.site.url).host) {
          const from = await pingBuiltAt(request);
          if (from !== null && bundle.builtAt !== undefined && from > bundle.builtAt) {
            return json(
              { error: { code: 'unavailable', message: 'An older build answered. Try again.' } },
              503,
              { 'Retry-After': '10' },
            );
          }
          if (await pingAllowsRun(env, now())) ctx.waitUntil(dispatch(env));
        }
        return json({ ok: true }, 202);
      },
    },
    // Subscribe, confirm and unsubscribe (§12.4).
    '/api/subscribe': { POST: newsletter(subscribe) },
    '/api/confirm': { GET: newsletter(confirmPage), POST: newsletter(confirm) },
    '/api/unsubscribe': { GET: newsletter(unsubscribePage), POST: newsletter(unsubscribe) },
    // Provider webhooks: unsubscribes, bounces, complaints and Kit's confirmations.
    '/api/hooks/resend': {
      POST: newsletter(
        hook('resend', (ctx) => resendFor(ctx.env, bundle, deps)),
        ['provider', 'webhook'],
      ),
    },
    '/api/hooks/kit': {
      POST: newsletter(hook('kit', (ctx) => kitFor(ctx.env, bundle, deps))),
    },
    // The subscriber tools' endpoints (§12.6), behind admin access.
    '/api/admin/stats': { GET: admin(stats) },
    '/api/admin/alerts/dismiss': { POST: admin(dismiss) },
    '/api/admin/subscribers': { GET: admin(exportSubscribers) },
    '/api/admin/import': { POST: admin(importSubscribers) },
    '/api/admin/erase': { POST: admin(erase) },
    '/api/admin/sync': { POST: admin(sync) },
    // Get started: what setup still needs, and the email provider's key (CP-0004).
    '/api/admin/setup': { GET: admin(setupFacts) },
    '/api/admin/provider': { POST: admin(connectProvider) },
    '/api/admin/test': { POST: admin(sendSetupTest) },
    // GitHub sign-in for the CMS (§9.1), and Connect GitHub, which makes its app (CP-0004).
    '/oauth/authorize': { GET: authorize },
    '/oauth/callback': { GET: callback },
    '/oauth/access_token': { POST: renew },
    '/oauth/setup': { GET: setupStart },
    '/oauth/setup/callback': { GET: setupCallback({ now, fetch: internals.fetch ?? fetch }) },
    '/oauth/setup/status': { GET: setupStatus },
    // Connect Resend (CP-0018 A3): the site's OAuth client document, and the way back from Resend.
    '/oauth/resend/client': { GET: resendClient(bundle) },
    '/oauth/resend/callback': {
      GET: resendCallback({
        bundle,
        now,
        fetch: internals.fetch ?? fetch,
        adapter: (env) =>
          (internals.adapter?.(env, 'resend') as ResendProvider | null | undefined) ??
          resendFor(env, bundle, deps),
      }),
    },
  };
  for (const [key, handler] of Object.entries(options.routes ?? {})) {
    if (!ROUTE_KEY.test(key))
      throw new Error(`createWorker(): routes key "${key}" must match ${String(ROUTE_KEY)}.`);
    routes[`/api/x/${key}`] = { GET: handler, POST: handler };
  }
  for (const module of options.modules ?? []) {
    for (const [key, handler] of Object.entries(module.workerRoutes ?? {})) {
      if (!ROUTE_KEY.test(key)) {
        throw new Error(
          `createWorker(): module ${module.name}: route key "${key}" must match ${String(ROUTE_KEY)}.`,
        );
      }
      routes[`/api/m/${module.name}/${key}`] = { GET: handler, POST: handler };
    }
  }

  return {
    async fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith('/api/') && !pathname.startsWith('/oauth/')) {
        // Only reached when run_worker_first is set wider than §13.2 says; the static file serves it.
        return env.ASSETS.fetch(request);
      }
      try {
        return withWorkerHeaders(await route(routes, request, env, ctx));
      } catch (error) {
        console.error(
          JSON.stringify({
            route: pathname,
            error: error instanceof Error ? error.name : 'Error',
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        return withWorkerHeaders(
          jsonError('unavailable', 'The service is unavailable. Try again later.', 503),
        );
      }
    },
    // The Cron Trigger, which runs only on the deployed version. Every 15th minute runs the whole
    // dispatcher; the minutes between only check for a scheduled post that is due (CP-0018 A2,
    // §12.5). A site whose wrangler.jsonc still says every 15 minutes runs the whole dispatcher
    // every time, as before.
    scheduled(controller, env, ctx) {
      const at = Number.isFinite(controller.scheduledTime)
        ? controller.scheduledTime
        : now().getTime();
      if (new Date(at).getUTCMinutes() % 15 === 0) {
        ctx.waitUntil(dispatch(env));
        return;
      }
      ctx.waitUntil(
        scheduleCheck(env, bundle, {
          now,
          ...(internals.fetch === undefined ? {} : { fetch: internals.fetch }),
        }).catch((error: unknown) => {
          console.error(
            JSON.stringify({
              route: 'dispatcher',
              step: 'schedule_check',
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }),
      );
    },
  };
}
