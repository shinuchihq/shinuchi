// The sign-in hand-off page (Writer and CMS tab, Sign-in, step 5; Worker and newsletter tab, headers).
// It runs Sveltia CMS Authenticator's handshake: send authorizing:github to the opener, wait for the
// opener to echo it, then send the result, always to the page's own origin. It sends no
// Cross-Origin-Opener-Policy, so the popup keeps its link to the CMS window (D24).
import { base64, randomBytes } from '../crypto.js';
import { escapeHtml } from '../http.js';

export type HandoffResult = { token: string; refreshToken?: string } | { error: string };

/** JSON that is safe inside a <script> element. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

export function handoffMessage(result: HandoffResult): string {
  return 'error' in result
    ? `authorization:github:error:${JSON.stringify({ provider: 'github', error: result.error })}`
    : `authorization:github:success:${JSON.stringify({
        provider: 'github',
        token: result.token,
        ...(result.refreshToken === undefined ? {} : { refreshToken: result.refreshToken }),
      })}`;
}

export function handoffHtml(result: HandoffResult, nonce: string): string {
  const shown =
    'error' in result
      ? result.error
      : 'Signed in. This window closes by itself; if it stays open, close it and return to the editor.';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Signing in</title>
</head>
<body>
<p id="message">${escapeHtml(shown)}</p>
<script nonce="${nonce}">
(() => {
  const message = ${scriptJson(handoffMessage(result))};
  const origin = location.origin;
  if (!window.opener) {
    document.getElementById('message').textContent =
      'This window lost its link to the editor. Close it and sign in again from the editor.';
    return;
  }
  const listen = (event) => {
    if (event.source !== window.opener || event.origin !== origin || event.data !== 'authorizing:github') return;
    window.removeEventListener('message', listen);
    window.opener.postMessage(message, origin);
  };
  window.addEventListener('message', listen);
  window.opener.postMessage('authorizing:github', origin);
})();
</script>
</body>
</html>
`;
}

export function handoffPage(result: HandoffResult): Promise<Response> {
  const nonce = base64(randomBytes(16));
  return Promise.resolve(
    new Response(handoffHtml(result, nonce), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
      },
    }),
  );
}

/** A plain page for a request that never came from the CMS, such as another provider. */
export function plainPage(text: string, status: number): Response {
  return new Response(
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="robots" content="noindex">\n<title>Sign-in</title>\n</head>\n<body>\n<p>${escapeHtml(text)}</p>\n</body>\n</html>\n`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
