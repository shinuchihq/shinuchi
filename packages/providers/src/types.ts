// The email provider interface (§12.3; Interfaces tab, Email provider interface). Every adapter
// implements EmailProvider; adding a provider means adding one adapter, never touching the dispatcher.

export interface SiteInfo {
  title: string;
  /** https origin, no trailing slash */
  url: string;
  language: string;
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  postalAddress: string;
  contactEmail: string;
}

export interface Issue {
  /** 'issue:<postId>' or 'test:<postId>:<contentHash>' */
  key: string;
  kind: 'issue' | 'test';
  postId: string;
  url: string;
  subject: string;
  preheader: string;
  /** Contains %%UNSUBSCRIBE_URL%%. */
  html: string;
  text: string;
  contentHash: string;
  site: SiteInfo;
}

export interface Recipient {
  subscriberId: string;
  email: string;
  unsubscribeUrl: string;
}

export interface BatchResult {
  /** Subscriber ids. */
  sent: string[];
  failed: { subscriberId: string; error: string; definite: boolean }[];
}

export type ProviderEventType = 'confirmed' | 'unsubscribed' | 'bounced' | 'complained';

export interface ProviderEvent {
  /** The provider's event or delivery id. */
  id: string;
  type: ProviderEventType;
  /** Trimmed and lower-cased. */
  email: string;
  /** The provider's contact id. */
  ref?: string;
  /** ISO 8601, UTC. */
  at: string;
}

export interface TransactionalMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  idempotencyKey?: string;
}

/**
 * definite: true means the provider refused the request (HTTP 4xx except 408); false means the
 * outcome is unknown (a timeout, a network error, 408 or 5xx), which is never blindly retried.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly definite: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** The secrets an adapter reads. A structural subset of the Worker's Env. */
export interface ProviderEnv {
  RESEND_API_KEY?: string;
  KIT_API_KEY?: string;
  PROVIDER_WEBHOOK_SECRET?: string;
}

export interface UpsertResult {
  ref: string;
  ended?: 'unsubscribed' | 'bounced' | 'complained';
}

export interface EmailProvider {
  readonly id: string;
  readonly capabilities: {
    mode: 'broadcast' | 'per-recipient';
    confirmations: 'shell' | 'provider';
    transactional: boolean;
    contactLimit?: number;
  };
  /**
   * `ended` (CP-0013): the provider already holds the contact as having left, and changed nothing.
   * An adapter that can't tell leaves it out.
   */
  upsertContact(c: { email: string; subscriberId: string }): Promise<UpsertResult>;
  removeContact(ref: string, reason: 'unsubscribed' | 'erased'): Promise<void>;
  sendConfirmation?(to: string, confirmUrl: string, site: SiteInfo): Promise<void>;
  sendTransactional?(m: TransactionalMessage): Promise<void>;
  sendBroadcast?(issue: Issue): Promise<{ ref: string; recipients?: number }>;
  getBroadcast?(ref: string): Promise<{ state: 'queued' | 'sending' | 'sent' | 'failed' }>;
  sendBatch?(issue: Issue, to: Recipient[]): Promise<BatchResult>;
  parseWebhook?(req: Request, env: ProviderEnv): Promise<ProviderEvent[]>;
  listChanges?(since: string, cursor?: string): Promise<{ events: ProviderEvent[]; next?: string }>;
}
