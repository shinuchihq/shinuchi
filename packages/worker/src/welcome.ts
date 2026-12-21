// The welcome email (§12.4 step 6; Interfaces tab, newsletter.json: welcome), sent through Resend
// once a subscription is confirmed. The design doesn't say where its Markdown is rendered, and the
// private bundle carries only the settings, so the Worker renders the small part of Markdown a
// welcome note needs: paragraphs, line breaks, links, bold and italics. Anything else shows as text.
// It carries the one-click unsubscribe headers and link, like every email to a subscriber (§12.7).
import { escapeHtml } from './http.js';
import type { SiteInfo, TransactionalMessage } from '@shinuchi/providers';

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

/**
 * Builds each link with `link` and the text around links with `rest`, so emphasis marks in a link's
 * address are never read as emphasis.
 */
function aroundLinks(
  source: string,
  link: (label: string, url: string) => string,
  rest: (text: string) => string,
): string {
  let out = '';
  let last = 0;
  for (const match of source.matchAll(LINK)) {
    out += rest(source.slice(last, match.index)) + link(match[1] ?? '', match[2] ?? '');
    last = match.index + match[0].length;
  }
  return out + rest(source.slice(last));
}

const emphasisHtml = (html: string) =>
  html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_]*)_/g, '$1<em>$2</em>');

const emphasisText = (text: string) =>
  text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1$2')
    .replace(/(^|[^_\w])_([^_\s][^_]*)_/g, '$1$2');

/** One paragraph's inline Markdown as HTML: links to http(s) addresses, bold and italics. */
function inlineHtml(source: string): string {
  return aroundLinks(
    escapeHtml(source.replace(/\s*\n\s*/g, ' ')),
    (label, url) => `<a href="${url}" style="color:#1c1b19;">${emphasisHtml(label)}</a>`,
    emphasisHtml,
  );
}

/** One paragraph's inline Markdown as text: a link is `text (url)`, emphasis marks dropped. */
function inlineText(source: string): string {
  return aroundLinks(
    source.replace(/\s*\n\s*/g, ' '),
    (label, url) => {
      const text = emphasisText(label);
      return text === url ? url : `${text} (${url})`;
    },
    emphasisText,
  );
}

export function welcomeEmail(input: {
  to: string;
  subject: string;
  body: string;
  site: SiteInfo;
  unsubscribeUrl: string;
  idempotencyKey: string;
}): TransactionalMessage {
  const { site } = input;
  const fill = (value: string) => value.split('{site}').join(site.title);
  const subject = fill(input.subject);
  const paragraphs = fill(input.body)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  const why = `You're receiving this because you subscribed to ${site.title} at ${site.url}.`;
  const address = site.postalAddress.trim();
  const e = escapeHtml;
  const html = `<!doctype html>
<html lang="${e(site.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;font-family:${SANS};font-size:17px;line-height:1.6;color:#1c1b19;">
${paragraphs.map((p) => `<tr><td style="padding-bottom:16px;">${inlineHtml(p)}</td></tr>`).join('\n')}
<tr><td style="padding-top:16px;border-top:1px solid #d6d3cc;font-size:13px;color:#5c5852;">${e(why)}<br>
<a href="${e(input.unsubscribeUrl)}" style="color:#5c5852;">Unsubscribe</a>${address === '' ? '' : `<br>\n${address.split(/\r?\n/).map(e).join('<br>\n')}`}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
  const text = [
    ...paragraphs.flatMap((p) => [inlineText(p), '']),
    '--',
    why,
    `Unsubscribe: ${input.unsubscribeUrl}`,
    ...(address === '' ? [] : [address]),
    '',
  ].join('\n');
  return {
    to: input.to,
    subject,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${input.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    idempotencyKey: input.idempotencyKey,
  };
}
