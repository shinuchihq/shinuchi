// What the subscriber routes share: the newsletter settings from the bundle, the site info adapters
// need, the provider, and the statements every status change carries (Worker and newsletter tab).
import type { SiteInfo } from '@shinuchi/providers';
import type { PrivateOutbox } from './bundle.js';

export interface NewsletterSettings {
  enabled: boolean;
  provider: 'resend' | 'kit';
  fromName: string;
  fromEmail: string;
  replyTo: string;
  defaultSend: boolean;
  testTo: string;
  consentNotice: string;
  welcome: { enabled: boolean; subject: string; body: string };
  startedAt: string | null;
  maxConfirmationsPerDay: number;
  providerOptions: { resend: { segmentId: string }; kit: { formId: string; testTagId: string } };
}

export type Bundle = Pick<PrivateOutbox, 'settings' | 'nextScheduledAt' | 'repo' | 'branch'> &
  Partial<Pick<PrivateOutbox, 'items'>>;

export function newsletterSettings(bundle: Bundle): NewsletterSettings {
  return bundle.settings.newsletter as unknown as NewsletterSettings;
}

/** Whether tests have somewhere to go: Kit sends them to its test tag, Resend to the Test address. */
export function testsReady(n: NewsletterSettings): boolean {
  return n.provider === 'kit' ? n.providerOptions.kit.testTagId.trim() !== '' : n.testTo !== '';
}

export function siteInfo(bundle: Bundle): SiteInfo {
  const { site } = bundle.settings;
  const n = newsletterSettings(bundle);
  return {
    title: site.title,
    url: site.url,
    language: site.language,
    fromName: n.fromName || site.title,
    fromEmail: n.fromEmail,
    ...(n.replyTo ? { replyTo: n.replyTo } : {}),
    postalAddress: site.postalAddress,
    contactEmail: site.contactEmail,
  };
}

export const iso = (date: Date) => date.toISOString();
