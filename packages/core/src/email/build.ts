// The email step of astro:build:done (Build tab, Email rendering; Machine files): make the email
// images, render each item's HTML and text, then write /_shell/outbox.json and /_shell/email/ for
// public issues, and return the private items for .shell/private-outbox.js.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Problems } from '../errors.js';
import { emailImageWriter } from '../images/email-images.js';
import type { PrivateItem } from '../machine/files.js';
import {
  absoluteUrl,
  emailBody,
  emailHtml,
  emailPlainText,
  type EmailEmbed,
  type EmailImage,
} from './html.js';
import type { EmailCandidate, PrivateEmail } from './outbox.js';

/** An email over this many bytes of HTML is a build warning and a CI failure (§10.4). */
export const EMAIL_HTML_LIMIT = 90 * 1024;

export interface RenderedEmail {
  key: string;
  kind: 'issue' | 'test';
  postId: string;
  url: string;
  publishedAt: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
  contentHash: string;
}

/** The first 8 hex characters of the SHA-256 of the subject, preheader, HTML and text. */
export function contentHash(parts: {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}): string {
  return createHash('sha256')
    .update([parts.subject, parts.preheader, parts.html, parts.text].join('\n'))
    .digest('hex')
    .slice(0, 8);
}

export async function writeEmails(options: {
  root: string;
  dist: string;
  cacheDir: string;
  builtAt: string;
  email: PrivateEmail;
  charts?: ReadonlyMap<string, string>;
  /** The blocks the site's files add (CP-0008). */
  kinds?: readonly import('../markdown/block-file.js').BlockInfo[];
  /** The email versions modules' components drew, by blockKey. */
  drawn?: ReadonlyMap<string, string>;
  drawKinds?: boolean;
  problems: Problems;
  fetch?: typeof fetch;
}): Promise<{ publicItems: RenderedEmail[]; privateItems: PrivateItem[] }> {
  const { email, dist, problems } = options;
  const { context } = email;
  const images = emailImageWriter({
    root: options.root,
    dist,
    cacheDir: options.cacheDir,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const site = `${context.siteUrl}/`;
  const asEmailImage = (file: { path: string; width: number; height: number } | null) =>
    file === null
      ? null
      : { url: absoluteUrl(file.path, site), width: file.width, height: file.height };

  // Every live post ever emailed keeps its images, so earlier emails never lose them.
  for (const source of email.remake.sources) await images.fromFile(source);
  for (const url of email.remake.thumbnails) await images.fromUrl(url);

  const render = async (item: EmailCandidate): Promise<RenderedEmail> => {
    const bodyImages: Record<string, EmailImage> = {};
    for (const [src, source] of Object.entries(item.images)) {
      const image = asEmailImage(await images.fromFile(source));
      if (image !== null) bodyImages[src] = image;
    }
    const embeds: Record<string, EmailEmbed> = {};
    for (const [url, embed] of Object.entries(item.embeds)) {
      embeds[url] = {
        provider: embed.provider,
        title: embed.title,
        image:
          embed.thumbnail === null ? null : asEmailImage(await images.fromUrl(embed.thumbnail)),
      };
    }
    const cover =
      item.cover === null ? null : asEmailImage(await images.fromFile(item.cover.source));
    const body = await emailBody(item.markdown, {
      postUrl: item.url,
      live: item.live,
      recipes: item.recipes,
      events: item.events ?? [],
      ...(context.site ? { site: context.site } : {}),
      ...(options.kinds ? { kinds: options.kinds } : {}),
      ...(options.drawn ? { drawn: options.drawn } : {}),
      ...(options.drawKinds === true ? { drawKinds: true } : {}),
      now: options.builtAt,
      math: context.math,
      ...(options.charts ? { charts: options.charts } : {}),
      colors: context.colors,
      images: bodyImages,
      embeds,
    });
    const doc = {
      language: context.language,
      subject: item.subject,
      preheader: item.preheader,
      url: item.url,
      siteTitle: context.siteTitle,
      siteUrl: context.siteUrl,
      title: item.title,
      subtitle: item.subtitle,
      authors: item.authors,
      date: item.date,
      cover: cover === null || item.cover === null ? null : { ...cover, alt: item.cover.alt },
      bodyHtml: body.html,
      bodyText: body.text,
      postalAddress: context.postalAddress,
      colors: context.colors,
      bodySerif: context.bodySerif,
    };
    const html = emailHtml(doc);
    const text = emailPlainText(doc);
    const hash = contentHash({ subject: item.subject, preheader: item.preheader, html, text });
    if (Buffer.byteLength(html) > EMAIL_HTML_LIMIT) {
      problems.warn(
        `The email of "${item.title}" is ${String(Math.ceil(Buffer.byteLength(html) / 1024))} KB of HTML, over the 90 KB at which Gmail cuts emails short. Shorten the post or split it in two.`,
      );
    }
    return {
      key: item.kind === 'test' ? `test:${item.postId}:${hash}` : `issue:${item.postId}`,
      kind: item.kind,
      postId: item.postId,
      url: item.url,
      publishedAt: item.publishedAt,
      subject: item.subject,
      preheader: item.preheader,
      html,
      text,
      contentHash: hash,
    };
  };

  const publicItems: RenderedEmail[] = [];
  for (const item of email.publicItems) publicItems.push(await render(item));
  const privateItems: PrivateItem[] = [];
  for (const item of email.privateItems) privateItems.push(await render(item));
  if (email.untested !== null) {
    problems.warn(
      `${email.untested.posts.join(', ')} ${email.untested.posts.length === 1 ? 'asks' : 'ask'} for a test, but no test is sent until the ${email.untested.fill} is filled in.`,
    );
  }
  for (const name of email.skipped) {
    problems.warn(
      `The private outbox holds at most 10 emails, so ${name} was left out. Turn off "Send me a test" on posts you've finished checking.`,
    );
  }

  // The public issues: /_shell/outbox.json and each email's files.
  mkdirSync(join(dist, '_shell/email'), { recursive: true });
  for (const item of publicItems) {
    writeFileSync(join(dist, '_shell/email', `${item.postId}.html`), item.html);
    writeFileSync(join(dist, '_shell/email', `${item.postId}.txt`), item.text);
  }
  const outbox = {
    version: 1,
    builtAt: options.builtAt,
    items: publicItems.map((item) => ({
      key: item.key,
      kind: item.kind,
      postId: item.postId,
      url: item.url,
      publishedAt: item.publishedAt,
      subject: item.subject,
      preheader: item.preheader,
      html: `/_shell/email/${item.postId}.html`,
      text: `/_shell/email/${item.postId}.txt`,
      contentHash: item.contentHash,
    })),
  };
  writeFileSync(join(dist, '_shell/outbox.json'), `${JSON.stringify(outbox)}\n`);
  return { publicItems, privateItems };
}
