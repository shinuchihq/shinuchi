// The static server the browser checks read dist/ through (Tooling and release tab, Tests): it serves
// only what is inside dist/, and a request it can't decode is a 404, not a crash.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { headlessShell } from '../src/check/chrome.js';
import { serveDist } from '../src/check/serve.js';

describe('the browser checks’ server', () => {
  it('keeps to dist/, and answers a broken escape with the 404 page', async () => {
    const root = mkdtempSync(join(tmpdir(), 'shinuchi-serve-'));
    const dist = join(root, 'dist');
    mkdirSync(dist);
    mkdirSync(join(root, 'dist-old'));
    writeFileSync(join(dist, 'index.html'), 'home');
    writeFileSync(join(dist, '404.html'), 'not found');
    writeFileSync(join(root, 'dist-old/secret.json'), 'secret');
    const server = await serveDist(dist);
    try {
      const get = async (path: string) => {
        const response = await fetch(`${server.url}${path}`);
        return [response.status, await response.text()];
      };
      expect(await get('/')).toEqual([200, 'home']);
      expect(await get('/..%2Fdist-old/secret.json')).toEqual([404, 'not found']);
      expect(await get('/notes/100%zz/')).toEqual([404, 'not found']);
    } finally {
      await server.close();
    }
  });

  it('answers a missing file with a plain 404 when the build has no 404 page', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'shinuchi-serve-'));
    writeFileSync(join(dist, 'index.html'), 'home');
    const server = await serveDist(dist);
    try {
      const missing = await fetch(`${server.url}/favicon.ico`);
      expect([missing.status, await missing.text()]).toEqual([404, 'Not found']);
      expect((await fetch(server.url)).status).toBe(200);
    } finally {
      await server.close();
    }
  });
});

describe('the browser', () => {
  it('picks the newest Playwright headless shell by revision number', () => {
    const cache = mkdtempSync(join(tmpdir(), 'shinuchi-pw-'));
    const binary =
      process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
    for (const revision of ['999', '1200']) {
      const dir = join(cache, `chromium_headless_shell-${revision}`, 'chrome-linux');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, binary), '');
    }
    const before = process.env.PLAYWRIGHT_BROWSERS_PATH;
    process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
    try {
      expect(headlessShell()).toBe(
        join(cache, 'chromium_headless_shell-1200', 'chrome-linux', binary),
      );
    } finally {
      if (before === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
      else process.env.PLAYWRIGHT_BROWSERS_PATH = before;
    }
  });
});
