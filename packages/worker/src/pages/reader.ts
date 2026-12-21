// The confirm and unsubscribe pages (Worker and newsletter tab, Subscribe, confirm and unsubscribe).
// They link /_shell/cms-preview.css, the site's CSS under a stable name, so they look like the site,
// and carry their own policy, since _headers doesn't apply to the Worker.
import { escapeHtml } from '../http.js';

export interface ReaderPage {
  title: string;
  site: { title: string; url: string; language: string };
  /** Paragraphs of plain text, escaped here. */
  paragraphs?: string[];
  /** One form with hidden fields and a button, posting to the Worker. */
  form?: { action: string; fields: Record<string, string>; button: string; email?: boolean };
  /** A closing link. */
  link?: { href: string; text: string };
  status?: number;
}

export function readerPage(page: ReaderPage): Response {
  const p = page.paragraphs?.map((t) => `<p>${escapeHtml(t)}</p>`).join('\n') ?? '';
  const form = page.form
    ? `<form method="post" action="${escapeHtml(page.form.action)}">
${Object.entries(page.form.fields)
  .map(
    ([name, value]) =>
      `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
  )
  .join('\n')}${
        page.form.email
          ? `\n<p><label for="email">Email address</label><br><input id="email" type="email" name="email" autocomplete="email" required maxlength="254"></p>`
          : ''
      }
<p><button class="shell-button" type="submit">${escapeHtml(page.form.button)}</button></p>
</form>`
    : '';
  const link = page.link
    ? `<p><a href="${escapeHtml(page.link.href)}">${escapeHtml(page.link.text)}</a></p>`
    : '';
  const html = `<!doctype html>
<html lang="${escapeHtml(page.site.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(page.title)} – ${escapeHtml(page.site.title)}</title>
<link rel="stylesheet" href="/_shell/cms-preview.css">
</head>
<body>
<main id="main" class="shell-main">
<div class="shell-column shell-result">
<h1 class="shell-page-title">${escapeHtml(page.title)}</h1>
${p}
${form}
${link}
</div>
</main>
</body>
</html>
`;
  return new Response(html, {
    status: page.status ?? 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  });
}
