// Connect GitHub's pages (CP-0004; Writer and CMS tab, Connect GitHub). Plain HTML with no script: the
// first page posts the manifest to GitHub with a form, so the policy allows a form to github.com and
// one inline style, by nonce, and nothing else.
import { base64, randomBytes } from '../crypto.js';
import { escapeHtml } from '../http.js';

const STYLE = `
body { margin: 0; font: 1.0625rem/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1c1b1a; background: #fbfaf7; }
main { max-width: 36rem; margin: 0 auto; padding: 3rem 1.25rem; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 1rem; }
ol { padding-left: 1.25rem; }
li + li { margin-top: 0.5rem; }
.button, button { display: inline-block; font: inherit; font-weight: 600; color: #fff; background: #1c1b1a; border: 0; border-radius: 6px; padding: 0.65rem 1.1rem; text-decoration: none; cursor: pointer; }
.note { color: #5e5a55; font-size: 0.9375rem; }
code { font-size: 0.9em; }
@media (prefers-color-scheme: dark) {
  body { color: #ecebe8; background: #151413; }
  .button, button { color: #151413; background: #ecebe8; }
  .note { color: #a8a39c; }
  a:not(.button) { color: #9ec1ff; }
}
`;

/** A Connect GitHub page. `formToGithub` allows the one form that posts to github.com. */
export function setupPage(
  title: string,
  body: string,
  options: { status?: number; formToGithub?: boolean; headers?: Record<string, string> } = {},
): Response {
  const nonce = base64(randomBytes(16));
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
  const policy = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `form-action ${options.formToGithub === true ? 'https://github.com' : "'none'"}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
  return new Response(html, {
    status: options.status ?? 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': policy,
      ...options.headers,
    },
  });
}
