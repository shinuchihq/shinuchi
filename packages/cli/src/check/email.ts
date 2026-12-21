// The email check (Tooling and release tab, Tests; §10.4, §12.7): every email the build made, the
// public issues in dist/_shell/email/ and the private items in .shell/items/, has at most 90 KB of
// HTML holding the unsubscribe placeholder and the postal address, and a text part that does too.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Build } from './files.js';

export const EMAIL_HTML_LIMIT = 90 * 1024;
const PLACEHOLDER = '%%UNSUBSCRIBE_URL%%';

interface Email {
  name: string;
  html: string;
  text: string;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The emails of a build: public issues by post id, then private items by number. */
function readEmails(build: Build): Email[] {
  const emails: Email[] = [];
  const outboxFile = join(build.dist, '_shell/outbox.json');
  if (existsSync(outboxFile)) {
    const outbox = JSON.parse(readFileSync(outboxFile, 'utf8')) as {
      items?: { postId: string; html: string; text: string }[];
    };
    for (const item of outbox.items ?? []) {
      emails.push({ name: item.html, html: build.read(item.html), text: build.read(item.text) });
    }
  }
  const items = join(build.root, '.shell/items');
  if (existsSync(items)) {
    const numbers = readdirSync(items)
      .map((name) => /^(\d+)\.html$/.exec(name)?.[1])
      .filter((n): n is string => n !== undefined)
      .sort((a, b) => Number(a) - Number(b));
    for (const n of numbers) {
      const text = join(items, `${n}.txt`);
      emails.push({
        name: `.shell/items/${n}.html`,
        html: readFileSync(join(items, `${n}.html`), 'utf8'),
        text: existsSync(text) ? readFileSync(text, 'utf8') : '',
      });
    }
  }
  return emails;
}

export function checkEmails(build: Build): { problems: string[]; skipped?: string } {
  const emails = readEmails(build);
  if (emails.length === 0) return { problems: [], skipped: 'the build made no emails' };
  const problems: string[] = [];
  const address = (build.facts.postalAddress ?? '').trim();
  const lines = address === '' ? [] : address.split(/\r?\n/);
  if (address === '')
    problems.push(
      'site.json has no postalAddress, so the emails carry none; every newsletter must (§12.7)',
    );
  for (const email of emails) {
    const bytes = Buffer.byteLength(email.html);
    if (bytes > EMAIL_HTML_LIMIT)
      problems.push(
        `${email.name} is ${(bytes / 1024).toFixed(1)} KB of HTML, over the budget of 90 KB`,
      );
    if (!email.html.includes(PLACEHOLDER))
      problems.push(`${email.name} has no unsubscribe link (${PLACEHOLDER})`);
    if (lines.some((line) => !email.html.includes(escapeHtml(line))))
      problems.push(`${email.name} doesn't show the postal address`);
    if (email.text.trim() === '') problems.push(`${email.name} has no plain-text part`);
    else {
      if (!email.text.includes(PLACEHOLDER))
        problems.push(`${email.name}'s text part has no unsubscribe link (${PLACEHOLDER})`);
      if (lines.some((line) => !email.text.includes(line)))
        problems.push(`${email.name}'s text part doesn't show the postal address`);
    }
  }
  return { problems };
}
