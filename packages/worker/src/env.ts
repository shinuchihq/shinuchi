// The Worker's bindings and secrets (Interfaces tab, Email provider interface: Env; §13.2).
import type { StoredGithubApp } from './stored.js';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_LOGINS?: string;
  TOKEN_SECRET?: string;
  // Since CP-0004 each of these is optional: when unset, resolveEnv fills it from `state`.
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  KIT_API_KEY?: string;
  PROVIDER_WEBHOOK_SECRET?: string;
  DEPLOY_HOOK_URL?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  /** Filled by resolveEnv, never a binding: the app made through Connect GitHub (CP-0004). */
  githubApp?: StoredGithubApp;
  /** Filled by resolveEnv, never a binding: the Resend segment the Worker created (CP-0004). */
  resendSegmentId?: string;
  /** Filled by resolveEnv: RESEND_API_KEY is an access token from Connect Resend (CP-0018 A3). */
  resendOauth?: true;
}

export type WorkerHandler = (
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) => Promise<Response>;

/** The part of a ShellModule the Worker uses; any ShellModule from @shinuchi/core fits it. */
export interface WorkerModule {
  name: string;
  workerRoutes?: Record<string, WorkerHandler>;
}
