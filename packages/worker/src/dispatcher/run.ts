// The dispatcher (§12.5; Worker and newsletter tab, The dispatcher). The Cron Trigger and the
// post-deploy ping start it. Each run, in order: the lock, scheduled posts, waiting removals, stale
// claims, issues, tests, queued confirmations, unsynced subscribers, the daily work, and the finish.
// Every step checks the budget first and leaves unfinished work for the next run.
import type { EmailProvider } from '@shinuchi/providers';
import { MESSAGES, raiseAlert } from '../alerts.js';
import { dispatcherBudget, requestBudget, type Budget } from '../budget.js';
import type { PrivateOutbox } from '../bundle.js';
import { getState, SQL } from '../db.js';
import type { Env } from '../env.js';
import { GithubError, rebuildCommit } from '../github-app.js';
import { context, type Context } from '../context.js';
import { iso, newsletterSettings, type Bundle } from '../newsletter.js';
import { removalRange } from '../removals.js';
import { resolveEnv } from '../stored.js';
import { dailyWork } from './daily.js';
import { pendingRemovals, type WaitingRemoval } from './removals.js';
import {
  issues,
  queuedConfirmations,
  STALE_AFTER_MS,
  staleClaims,
  tests,
  unsyncedSubscribers,
  type StaleClaim,
} from './sends.js';

const LOCK_MS = 60_000;
const HOOK_RETRY_MS = 30 * 60_000;
const TIMEOUT_MS = 10_000;

export interface RunDeps {
  now?: () => Date;
  fetch?: typeof fetch;
  /** The configured email provider, or null while its key is missing. */
  provider?: EmailProvider | null;
  /** The count of the provider's own fetches, when its adapter was built with a counted fetch. */
  providerCalls?: () => number;
  /** The adapter for a named provider, for contacts still at the one switched away from. */
  adapter?: (id: 'resend' | 'kit') => EmailProvider | null;
}

export type RunResult =
  { ran: false; reason: 'locked' } | { ran: true; steps: string[]; calls: number };

export async function runDispatcher(
  given: Env,
  bundle: Bundle,
  deps: RunDeps = {},
): Promise<RunResult> {
  const now = deps.now ?? (() => new Date());
  const budget = dispatcherBudget(() => now().getTime());
  // Everything this run calls counts itself on the budget.
  const env = budget.env(given);
  const doFetch = budget.fetch(deps.fetch ?? fetch);
  const start = now();

  // 0. Lock: a crashed run's lock expires by itself after 60 seconds.
  const lock = await env.DB.prepare(SQL.lockTake)
    .bind(iso(new Date(start.getTime() + LOCK_MS)), iso(start))
    .first();
  if (lock === null) return { ran: false, reason: 'locked' };
  // The finish always runs, so its call is set aside now.
  budget.hold(1);

  const steps: string[] = [];
  try {
    // 1. Scheduled posts. A called hook ends the run; the new build's ping continues the work.
    const schedule = await scheduledPosts(env, bundle, budget, now, doFetch);
    steps.push(`schedule:${schedule}`);
    if (schedule === 'hook_called' || schedule === 'commit_made')
      return { ran: true, steps, calls: budget.used };

    const ctx: Context = context({
      env,
      secrets: env,
      bundle,
      now,
      budget,
      provider: deps.provider ?? null,
      ...(deps.providerCalls === undefined ? {} : { providerCalls: deps.providerCalls }),
      ...(deps.adapter === undefined ? {} : { adapter: deps.adapter }),
    });
    // The waiting removals, the stale claims and the daily marker, read in one batch; the removals
    // of the provider that sends come first.
    const sending = ctx.provider?.id ?? newsletterSettings(bundle).provider;
    const [removals, stale, daily] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(SQL.removalsDue).bind(...removalRange(sending)),
      env.DB.prepare(SQL.sendsStale).bind(iso(new Date(now().getTime() - STALE_AFTER_MS))),
      env.DB.prepare(SQL.stateGet).bind('daily.last'),
    ]);
    // 1a. Waiting removals, before anything can be sent.
    const waiting = (removals?.results ?? []) as unknown as WaitingRemoval[];
    if (waiting.length > 0) steps.push(`removed:${String(await pendingRemovals(ctx, waiting))}`);
    // 2. Stale claims, resolved as unknown outcomes.
    const staleRows = (stale?.results ?? []) as unknown as StaleClaim[];
    if (staleRows.length > 0) steps.push(`stale:${String(await staleClaims(ctx, staleRows))}`);
    // 3 and 4. Issues. 5. Tests. 6. Queued confirmations. 7. Unsynced subscribers.
    steps.push(`issues:${await issues(ctx)}`);
    steps.push(`tests:${await tests(ctx)}`);
    steps.push(`confirmations:${String(await queuedConfirmations(ctx))}`);
    steps.push(`synced:${String(await unsyncedSubscribers(ctx))}`);
    // 8. Daily work.
    const dailyLast = (daily?.results[0] as { value?: string } | undefined)?.value ?? null;
    steps.push(`daily:${await dailyWork(ctx, dailyLast)}`);
  } finally {
    // 9. Finish: record the run for /api/health and release the lock, in one batch.
    const end = iso(now());
    await env.DB.batch([
      env.DB.prepare(SQL.stateSet).bind('dispatch.last', end, end),
      env.DB.prepare(SQL.lockRelease).bind(end),
    ]);
    // One line a run for Workers Logs: each step's outcome, such as issues:sent,failed, and the
    // calls made. It holds counts and outcomes only, never an address (CP-0018 C3).
    // eslint-disable-next-line no-console -- an info line, not a warning or an error
    console.log(
      JSON.stringify({ route: 'dispatcher', step: 'summary', steps, calls: budget.used }),
    );
  }
  return { ran: true, steps, calls: budget.used };
}

/**
 * The minutely check between the quarter-hourly runs (CP-0018 A2, §12.5). Until the bundle's
 * nextScheduledAt passes it reads nothing. Once it has passed, it asks for the rebuild at most once
 * for that time: one D1 read, then, on the first try only, the rebuild and one write. A refused or
 * failed ask is left to the quarter-hourly runs, as before. It stays inside a request's 10 calls.
 */
export async function scheduleCheck(
  given: Env,
  bundle: Pick<PrivateOutbox, 'nextScheduledAt' | 'repo' | 'branch'>,
  deps: Pick<RunDeps, 'now' | 'fetch'> = {},
): Promise<Awaited<ReturnType<typeof scheduledPosts>> | 'not_due'> {
  const now = deps.now ?? (() => new Date());
  const due = bundle.nextScheduledAt;
  if (due === null || Date.parse(due) > now().getTime()) return 'not_due';
  const budget = requestBudget();
  // The app's stored credentials (one read), the schedule keys (one read), at most 7 calls to
  // GitHub and the record (one batch): 10 calls at most.
  const env = await resolveEnv(budget.env(given), ['app']);
  const outcome = await scheduledPosts(
    env,
    bundle,
    budget,
    now,
    budget.fetch(deps.fetch ?? fetch),
    {
      once: true,
    },
  );
  // A failed or impossible ask isn't repeated every minute: the quarter-hourly run retries it, and
  // raises the notice when GitHub refuses or no way to rebuild is set.
  if (outcome === 'commit_failed' || outcome === 'hook_failed' || outcome === 'hook_missing') {
    const at = iso(now());
    await env.DB.prepare(SQL.stateSet).bind('schedule.tried', due, at).run();
  }
  return outcome;
}

/**
 * Step 1. When the bundle's nextScheduledAt has passed, the build is older than that time, a scheduled
 * post's or the end of an event (CP-0007), so the site needs a rebuild, unless one was asked for this time less than 30 minutes ago: call the
 * deploy hook when DEPLOY_HOOK_URL is set, else make an empty commit as the site's GitHub App
 * (CP-0004), which Workers Builds builds the same way. Returns what it did.
 */
export async function scheduledPosts(
  env: Env,
  bundle: Pick<PrivateOutbox, 'nextScheduledAt' | 'repo' | 'branch'>,
  budget: Budget,
  now: () => Date,
  doFetch: typeof fetch,
  /** The minutely check: ask once for this time, and record the try whatever its outcome. */
  options: { once?: boolean } = {},
): Promise<
  | 'none'
  | 'waiting'
  | 'hook_called'
  | 'hook_failed'
  | 'hook_missing'
  | 'commit_made'
  | 'commit_failed'
> {
  const due = bundle.nextScheduledAt;
  if (due === null || Date.parse(due) > now().getTime()) return 'none';
  if (!budget.allows(3)) return 'waiting';

  // The three keys in one read.
  const { results } = await env.DB.prepare(`${SQL.stateMany} (?1, ?2, ?3)`)
    .bind('schedule.for', 'schedule.hook_at', 'schedule.tried')
    .all<{ key: string; value: string }>();
  const read = new Map(results.map((r) => [r.key, r.value]));
  const scheduledFor = read.get('schedule.for') ?? null;
  const hookAt = read.get('schedule.hook_at') ?? null;
  const recent =
    scheduledFor === due && hookAt !== null && now().getTime() - Date.parse(hookAt) < HOOK_RETRY_MS;
  if (recent) return 'waiting';
  if (options.once === true && read.get('schedule.tried') === due) return 'waiting';
  // The minutely check records its one try with the ask's own record (scheduleCheck).
  const tried = (at: string) =>
    options.once === true ? [env.DB.prepare(SQL.stateSet).bind('schedule.tried', due, at)] : [];

  const hook = env.DEPLOY_HOOK_URL;
  if ((hook === undefined || hook === '') && env.githubApp !== undefined && bundle.repo !== null) {
    // The installation, its token, the branch name, the branch, its commit, the commit, the update
    // and the record.
    if (!budget.allows(8)) return 'waiting';
    try {
      await rebuildCommit({
        app: env.githubApp,
        repo: bundle.repo,
        branch: bundle.branch ?? null,
        message: `Publish posts scheduled for ${due}`,
        now: now(),
        fetch: doFetch,
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          route: 'dispatcher',
          step: 'schedule',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      // A refusal won't heal by itself, so it's a notice; anything else retries next run. The
      // minutely check leaves the notice to the quarter-hourly run, which asks again.
      if (
        options.once !== true &&
        error instanceof GithubError &&
        (error.status === 401 || error.status === 403 || error.status === 404)
      ) {
        await raiseAlert(env.DB, {
          kind: 'schedule_app_failed',
          key: due,
          at: iso(now()),
          message: MESSAGES.schedule_app_failed,
        });
      }
      return 'commit_failed';
    }
    const at = iso(now());
    await env.DB.batch([
      env.DB.prepare(SQL.stateSet).bind('schedule.for', due, at),
      env.DB.prepare(SQL.stateSet).bind('schedule.hook_at', at, at),
      ...tried(at),
    ]);
    return 'commit_made';
  }
  if (hook === undefined || hook === '') {
    if (options.once === true) return 'hook_missing';
    await raiseAlert(env.DB, {
      kind: 'schedule_hook_missing',
      key: due,
      at: iso(now()),
      message: MESSAGES.schedule_hook_missing,
    });
    return 'hook_missing';
  }

  try {
    const response = await doFetch(hook, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`the deploy hook answered ${String(response.status)}`);
  } catch (error) {
    // Nothing is stored, so the next run calls it again.
    console.error(
      JSON.stringify({
        route: 'dispatcher',
        step: 'schedule',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return 'hook_failed';
  }
  const at = iso(now());
  await env.DB.batch([
    env.DB.prepare(SQL.stateSet).bind('schedule.for', due, at),
    env.DB.prepare(SQL.stateSet).bind('schedule.hook_at', at, at),
    ...tried(at),
  ]);
  return 'hook_called';
}

/** POST /api/internal/deployed: at most one ping-started run a minute (§13.1). */
export async function pingAllowsRun(env: Env, now: Date): Promise<boolean> {
  const row = await env.DB.prepare(SQL.pingGate)
    .bind(iso(now), iso(new Date(now.getTime() - 60_000)))
    .first();
  return row !== null;
}

export async function lastDispatchAt(env: Env): Promise<string | null> {
  return getState(env.DB, 'dispatch.last');
}

export async function needsAttention(env: Env, now: Date): Promise<number> {
  const row = await env.DB.prepare(SQL.needsAttentionCount)
    .bind(iso(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)))
    .first<{ n: number }>();
  return row?.n ?? 0;
}
