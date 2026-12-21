// The browser that shinuchi check's accessibility, page-weight and Lighthouse checks drive (Tooling
// and release tab, Tests). A site's CI uses the Google Chrome that GitHub's Ubuntu runners come
// with, so it downloads nothing; upstream CI and a developer's machine may have Playwright's own.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const NO_CHROME =
  'No Chrome or Chromium was found for the browser checks. Install Google Chrome, or set CHROME_PATH to a Chrome or Chromium program, then check again.';

const revision = (dir: string) => Number(dir.slice(dir.lastIndexOf('-') + 1)) || 0;

/** Playwright's headless shell, newest first, from its browser cache. */
export function headlessShell(): string | null {
  const cache =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === 'darwin'
      ? join(homedir(), 'Library/Caches/ms-playwright')
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright')
        : join(homedir(), '.cache/ms-playwright'));
  if (!existsSync(cache)) return null;
  for (const dir of readdirSync(cache)
    .filter((d) => d.startsWith('chromium_headless_shell-'))
    // By revision number, newest first: as text, 999 would come before 1200.
    .sort((a, b) => revision(b) - revision(a))) {
    for (const sub of readdirSync(join(cache, dir))) {
      const binary = join(
        cache,
        dir,
        sub,
        process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell',
      );
      if (existsSync(binary)) return binary;
    }
  }
  return null;
}

/** Google Chrome where its installer puts it. */
function systemChrome(): string | null {
  const candidates =
    process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : process.platform === 'win32'
        ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
            .filter((dir): dir is string => dir !== undefined)
            .map((dir) => join(dir, 'Google/Chrome/Application/chrome.exe'))
        : ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** CHROME_PATH, else Playwright's Chromium, else its headless shell, else the system's Chrome. */
export function chromePath(): string | null {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH))
    return process.env.CHROME_PATH;
  const full = chromium.executablePath();
  if (existsSync(full)) return full;
  return headlessShell() ?? systemChrome();
}
