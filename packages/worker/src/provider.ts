// Picks the adapter from newsletter.provider (Worker and newsletter tab, Worker structure). A
// provider whose API key or required option is missing is null, so the subscribe form answers
// `unavailable` and the dispatcher holds sends with a notice instead of failing.
import {
  kitProvider,
  resendProvider,
  type EmailProvider,
  type KitProvider,
  type ResendProvider,
} from '@shinuchi/providers';
import { getState } from './db.js';
import { readWebhook } from './webhooks.js';
import type { Env } from './env.js';
import { newsletterSettings, siteInfo, type Bundle } from './newsletter.js';
import { VERSION } from './version.js';

export interface ProviderDeps {
  now: () => Date;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export function kitFor(env: Env, bundle: Bundle, deps: ProviderDeps): KitProvider {
  const kit = newsletterSettings(bundle).providerOptions.kit;
  return kitProvider({
    apiKey: env.KIT_API_KEY ?? '',
    formId: kit.formId,
    testTagId: kit.testTagId,
    webhookSecret: async () => readWebhook(await getState(env.DB, 'kit.webhook')).secret ?? null,
    now: deps.now,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
  });
}

/** Settings' segment, else the one Get started made (CP-0004), else ''. */
export function resendSegment(env: Env, bundle: Bundle): string {
  return newsletterSettings(bundle).providerOptions.resend.segmentId || (env.resendSegmentId ?? '');
}

export function resendFor(env: Env, bundle: Bundle, deps: ProviderDeps): ResendProvider {
  return resendProvider({
    apiKey: env.RESEND_API_KEY ?? '',
    segmentId: resendSegment(env, bundle),
    site: siteInfo(bundle),
    version: VERSION,
    now: deps.now,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
  });
}

/** The configured provider, or null while its key or a required option is missing. */
export function providerFor(env: Env, bundle: Bundle, deps: ProviderDeps): EmailProvider | null {
  const settings = newsletterSettings(bundle);
  if (settings.provider === 'kit') {
    if (!env.KIT_API_KEY || settings.providerOptions.kit.formId === '') return null;
    return kitFor(env, bundle, deps);
  }
  if (!env.RESEND_API_KEY || resendSegment(env, bundle) === '') return null;
  return resendFor(env, bundle, deps);
}
