// The Worker's private data (Interfaces tab, .shell/private-outbox.js): settings, the repository,
// the next scheduled post and the private items, bundled in at deploy and never served (§8.3).
// Wrangler's alias points @shinuchi/private-outbox at the site's .shell/private-outbox.js.
import outbox from '@shinuchi/private-outbox';

export interface PrivateItem {
  key: string;
  kind: 'test' | 'issue';
  postId: string;
  url: string;
  /** The post's date in UTC. */
  publishedAt: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
  contentHash: string;
}

export interface PrivateOutbox {
  version: 1;
  builtAt: string;
  nextScheduledAt: string | null;
  repo: string | null;
  /** The branch the build came from, where a rebuild commit goes (CP-0004); null when unknown. */
  branch?: string | null;
  settings: {
    site: {
      title: string;
      url: string;
      language: string;
      postalAddress: string;
      contactEmail: string;
    };
    newsletter: Record<string, unknown>;
    consentNoticeVersion: string | null;
    modules: string[];
  };
  items: PrivateItem[];
}

export const bundle = outbox as PrivateOutbox;
