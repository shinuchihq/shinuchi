// What a handler or a dispatcher run works with (Worker and newsletter tab). One shape, built once
// per invocation by context(): the env, the settings bundle, the clock, the call budget, and the
// email providers, each metered on that budget.
import type { EmailProvider } from '@shinuchi/providers';
import type { Budget } from './budget.js';
import type { Env } from './env.js';
import type { Bundle } from './newsletter.js';

export interface Context {
  /** The env, with values Get started stored filling the secrets' gaps, D1 and assets metered. */
  env: Env;
  /** The env as Cloudflare gave it, before stored values filled its gaps: where a key came from. */
  secrets: Env;
  bundle: Bundle;
  now: () => Date;
  /** This invocation's call budget: every D1 statement, fetch and provider call counts itself. */
  budget: Budget;
  /** The configured provider, or null while its API key is missing. */
  provider: EmailProvider | null;
  /**
   * The adapter for a named provider, or null while its key is missing or the name is none: for a
   * row whose contact is still at the provider it was synced to.
   */
  adapterFor: (id: string | null) => EmailProvider | null;
  /** An adapter for a provider with a given key, for checking a key before keeping it. */
  adapterWith: (id: 'resend' | 'kit', apiKey: string) => EmailProvider;
  /** Work that finishes after the reply. */
  waitUntil: (promise: Promise<unknown>) => void;
  /** An outside call the Worker makes itself, counted on the budget, such as revoking a grant. */
  fetch: typeof fetch;
}

export interface Parts {
  /** Metered already, so a call made before the context exists, such as resolveEnv, counts. */
  env: Env;
  secrets: Env;
  bundle: Bundle;
  now: () => Date;
  budget: Budget;
  /** The configured provider, unmetered. */
  provider: EmailProvider | null;
  /** The count of the adapters' own fetches, when they were built with a counted fetch. */
  providerCalls?: () => number;
  /** Builds the adapter for a named provider, unmetered. */
  adapter?: (id: 'resend' | 'kit') => EmailProvider | null;
  adapterWith?: (id: 'resend' | 'kit', apiKey: string) => EmailProvider;
  waitUntil?: (promise: Promise<unknown>) => void;
  fetch?: typeof fetch;
}

export function context(parts: Parts): Context {
  const { budget } = parts;
  const meter = (made: EmailProvider | null) => budget.provider(made, parts.providerCalls);
  const provider = meter(parts.provider);
  return {
    env: parts.env,
    secrets: parts.secrets,
    bundle: parts.bundle,
    now: parts.now,
    budget,
    provider,
    adapterFor: (id) => {
      if (id === null) return null;
      if (id === provider?.id) return provider;
      if (id !== 'resend' && id !== 'kit') return null;
      return meter(parts.adapter?.(id) ?? null);
    },
    adapterWith:
      parts.adapterWith ??
      (() => {
        throw new Error('No adapter can be made with a key here.');
      }),
    waitUntil:
      parts.waitUntil ??
      (() => {
        // A dispatcher run waits for its own work.
      }),
    fetch: budget.fetch(parts.fetch ?? fetch),
  };
}
