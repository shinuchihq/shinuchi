// Which posts become email items (Build tab, Machine files; §8.3). Pure, so the prerendered endpoint
// that selects them and the tests share it.
import type { EmbedProvider } from '../content/oembed.js';

export interface OutboxPost {
  id: string;
  live: boolean;
  visibility: 'public' | 'unlisted';
  date: Date;
  updated: Date | null;
  send: boolean;
  test: boolean;
}

export interface OutboxRules {
  now: Date;
  enabled: boolean;
  startedAt: Date | null;
  /** Somewhere for tests to go: the Test address with Resend, the test tag with Kit (CP-0018 A5). */
  testsReady: boolean;
}

interface Selected<P> {
  post: P;
  kind: 'issue' | 'test';
}

export interface OutboxSelection<P> {
  /** Issues of live public posts, for /_shell/outbox.json, newest first. */
  publicIssues: P[];
  /** Unlisted issues, then tests, each newest first, at most 10. */
  private: Selected<P>[];
  /** The private items left out by the limit of 10. */
  skipped: Selected<P>[];
  /** Every live post ever emailed, whose email images every build remakes. */
  emailed: P[];
  /** Posts asking for a test while tests have nowhere to go, named in the build log. */
  untested: P[];
}

/** Whether tests have somewhere to go: Kit sends them to its test tag, Resend to the Test address. */
export function testsReady(newsletter: {
  provider: 'resend' | 'kit';
  testTo: string;
  providerOptions: { kit: { testTagId: string } };
}): boolean {
  return newsletter.provider === 'kit'
    ? newsletter.providerOptions.kit.testTagId.trim() !== ''
    : newsletter.testTo !== '';
}

const PRIVATE_LIMIT = 10;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Newest first by `updated`, then by `date`; a post never updated counts its date. */
function newestFirst<P extends OutboxPost>(a: P, b: P): number {
  const byUpdated = (b.updated ?? b.date).getTime() - (a.updated ?? a.date).getTime();
  return byUpdated !== 0 ? byUpdated : b.date.getTime() - a.date.getTime();
}

export function selectOutbox<P extends OutboxPost>(
  posts: readonly P[],
  rules: OutboxRules,
): OutboxSelection<P> {
  const now = rules.now.getTime();
  const started = rules.startedAt?.getTime() ?? null;
  const emailed = posts.filter(
    (p) => p.live && p.send && started !== null && p.date.getTime() >= started,
  );
  // An issue: the newsletter is on, and the post is live, has email.send on, and is dated within
  // the 7 days before the build and not before newsletter.startedAt.
  const issues = rules.enabled
    ? emailed.filter((p) => p.date.getTime() <= now && p.date.getTime() >= now - WEEK_MS)
    : [];
  const publicIssues = issues
    .filter((p) => p.visibility === 'public')
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  // Tests go out whatever the post's state, and need no newsletter.enabled.
  const asking = posts.filter((p) => p.test);
  const tests = rules.testsReady ? asking : [];
  const candidates: Selected<P>[] = [
    ...issues
      .filter((p) => p.visibility === 'unlisted')
      .sort(newestFirst)
      .map((post) => ({ post, kind: 'issue' as const })),
    ...[...tests].sort(newestFirst).map((post) => ({ post, kind: 'test' as const })),
  ];
  return {
    publicIssues,
    private: candidates.slice(0, PRIVATE_LIMIT),
    skipped: candidates.slice(PRIVATE_LIMIT),
    emailed,
    untested: rules.testsReady ? [] : asking,
  };
}

/** Subject: email.subject, else the title; tests get `[Test] ` in front. */
export function emailSubject(
  front: { title: string; email: { subject?: string | undefined } },
  kind: 'issue' | 'test',
): string {
  const subject = front.email.subject ?? front.title;
  return kind === 'test' ? `[Test] ${subject}` : subject;
}

/** Preheader: email.preheader, else the subtitle, else the description. */
export function emailPreheader(
  front: { subtitle?: string | undefined; email: { preheader?: string | undefined } },
  description: string,
): string {
  return front.email.preheader ?? front.subtitle ?? description;
}

// What /_shell/_private/email.json carries to astro:build:done.

export interface EmailCandidate {
  kind: 'issue' | 'test';
  /** Whether the post is published, so the email may link to its interactive parts (CP-0007). */
  live: boolean;
  /** The ids of its recipes that have a print page, which the email links to (CP-0007). */
  recipes: string[];
  /** The ids of its events that have a calendar file, which the email links to (CP-0007). */
  events?: string[];
  visibility: 'public' | 'unlisted';
  postId: string;
  url: string;
  publishedAt: string;
  subject: string;
  preheader: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  date: string;
  cover: { source: string; alt: string } | null;
  markdown: string;
  /** Each image's source file, relative to the site's root, by the src written in the Markdown. */
  images: Record<string, string>;
  embeds: Record<string, { provider: EmbedProvider; title: string; thumbnail: string | null }>;
}

export interface PrivateEmail {
  /** Only live posts contribute public images, including those outside the outbox window. */
  charts?: import('../markdown/remark-blocks.js').Picture[];
  context: {
    language: string;
    siteTitle: string;
    siteUrl: string;
    postalAddress: string;
    colors: { text: string; muted: string; accent: string; border: string; background: string };
    bodySerif: boolean;
    math: boolean;
    /** Saved places, the site's zone and language, for place and event blocks (CP-0007). */
    site?: import('../markdown/place.js').BlockSite;
  };
  publicItems: EmailCandidate[];
  privateItems: EmailCandidate[];
  /** Private items left out by the limit, named for the build log. */
  skipped: string[];
  /** Posts asking for a test that has nowhere to go, and what to fill in, for the build log. */
  untested: { posts: string[]; fill: string } | null;
  /** The email images of every live post ever emailed: source files and video thumbnails. */
  remake: { sources: string[]; thumbnails: string[] };
}
