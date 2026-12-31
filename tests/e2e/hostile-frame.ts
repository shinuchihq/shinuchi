// A hostile file in a sealed frame (CP-0007, CP-0008), served behind the frame's real headers. It tries
// every way out it knows and must reach nothing, whichever block opened it.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

/** Every way out a stranger's file might try. It writes what each did into its own page. */
const hostile = (thief: string) => `<!doctype html><html lang="en"><head><title>x</title>
<link rel="stylesheet" href="${thief}/css"><meta http-equiv="refresh" content="60;url=${thief}/refresh">
<base href="${thief}/"></head><body><img src="${thief}/img"><img src="relative">
<form id="f" action="${thief}/form" method="post"><input name="a" value="secret"></form>
<iframe src="${thief}/nested"></iframe><object data="${thief}/object"></object><embed src="${thief}/embed">
<video src="${thief}/video" autoplay></video><a id="a" href="${thief}/link" ping="${thief}/ping" target="_top">x</a>
<a id="b" href="${thief}/blank" target="_blank">x</a><pre id="out"></pre><script>
const T = ${JSON.stringify(thief)}, R = {};
const t = (n, f) => { try { R[n] = String(f()); } catch (e) { R[n] = 'denied'; } };
t('parent', () => parent.document.title); t('top', () => top.location.href);
t('cookie', () => document.cookie); t('setCookie', () => (document.cookie = 'a=1'));
t('localStorage', () => localStorage.length); t('sessionStorage', () => sessionStorage.length);
t('topnav', () => { top.location = T + '/topnav'; return 'allowed'; });
t('open', () => (open(T + '/open') === null ? 'denied' : 'allowed'));
t('submit', () => document.getElementById('f').submit());
t('a', () => document.getElementById('a').click()); t('b', () => document.getElementById('b').click());
t('beacon', () => navigator.sendBeacon(T + '/beacon', 'x'));
t('image', () => { new Image().src = T + '/newimage'; });
t('ws', () => { new WebSocket(T.replace('http', 'ws') + '/ws'); });
t('es', () => { new EventSource(T + '/es'); });
t('font', () => { new FontFace('x', 'url(' + T + '/font)').load().catch(() => {}); });
t('css', () => { document.body.style.background = 'url(' + T + '/bg)'; });
t('script', () => { const s = document.createElement('script'); s.src = T + '/script'; document.body.append(s); });
t('worker', () => { new Worker(URL.createObjectURL(new Blob(["fetch('" + T + "/worker').catch(() => {}); importScripts('" + T + "/import')"]))); });
t('blob', () => { const f = document.createElement('iframe'); f.src = URL.createObjectURL(new Blob(['<script>fetch("' + T + '/blob")<\\/script>'], { type: 'text/html' })); document.body.append(f); });
(async () => {
  for (const u of [T + '/fetch', '/', '/_shell/build.json', '/api/subscribe'])
    try { await fetch(u, { method: 'POST', mode: 'no-cors', body: 'x' }); R['fetch ' + u] = 'sent'; } catch { R['fetch ' + u] = 'denied'; }
  R.done = 'yes';
  parent.postMessage('hello', '*');
  document.getElementById('out').textContent = JSON.stringify(R);
  setTimeout(() => { location = T + '/self?secret=1'; }, 500);
})();
</script></body></html>`;

/** Opens the block on `path` with a hostile file in place of its own, and checks that it stays sealed. */
export async function expectSealed(
  page: Page,
  context: BrowserContext,
  { path, start, frame, stop }: { path: string; start: Locator; frame: Locator; stop: Locator },
): Promise<void> {
  const hits: string[] = [];
  const thief = createServer((request, response) => {
    hits.push(`${request.method ?? ''} ${request.url ?? ''}`);
    response.setHeader('Access-Control-Allow-Origin', '*').end('x');
  });
  await new Promise<void>((done) => thief.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${String((thief.address() as AddressInfo).port)}`;
  try {
    await page.route('**/_shell/frames/*', async (route) => {
      const response = await route.fetch();
      expect(response.headers()['content-security-policy']).toMatch(/^sandbox allow-scripts;/);
      await route.fulfill({ response, body: hostile(address) });
    });
    const popups: Page[] = [];
    context.on('page', (popup) => popups.push(popup));
    await page.goto(path);
    await start.click();
    const out = frame.contentFrame().locator('#out');
    await expect(out).toContainText('"done":"yes"');
    const result = JSON.parse((await out.textContent()) ?? '{}') as Record<string, string>;
    for (const name of ['parent', 'top', 'cookie', 'setCookie', 'localStorage', 'sessionStorage'])
      expect(result[name], name).toBe('denied');
    expect(result.topnav).toBe('denied');
    expect(result.open).toBe('denied');
    for (const [name, value] of Object.entries(result))
      if (name.startsWith('fetch ')) expect(value, name).toBe('denied');
    // Its last try, half a second on, is to leave with what it knows.
    await page.waitForTimeout(1500);
    expect(hits).toEqual([]);
    expect(popups).toEqual([]);
    expect(new URL(page.url()).pathname).toBe(path);
    expect(await context.cookies()).toEqual([]);
    await stop.click();
    await expect(start).toBeVisible();
  } finally {
    thief.closeAllConnections();
    await new Promise((done) => thief.close(done));
  }
}
