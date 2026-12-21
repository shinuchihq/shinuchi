import { afterEach, expect, it, vi } from 'vitest';
import { GOES_LIVE, keepUnwritten, markSaved, start } from '../src/cms/browser/status.js';

// The status line on a site with Publish Changes (CP-0019, CP-0020): a save says it is waiting,
// never "Publishing…", and pressing Publish Changes outranks the note a save left (keepUnwritten).
// Until the site is built from live, a save publishes by itself and the editor keeps live at main.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

class FakeMap {
  constructor(readonly values: Record<string, unknown>) {}
  get(key: string) {
    return this.values[key];
  }
  has(key: string) {
    return key in this.values;
  }
  set(key: string, value: unknown) {
    return new FakeMap({ ...this.values, [key]: value });
  }
  delete(key: string) {
    return new FakeMap(Object.fromEntries(Object.entries(this.values).filter(([k]) => k !== key)));
  }
}

it('says a save is waiting for Publish Changes, then that pressing it publishes', async () => {
  vi.useFakeTimers();
  const line = { dataset: {}, textContent: '' };
  let click: ((event: { target: unknown }) => void) | undefined;
  vi.stubGlobal('document', {
    getElementById: () => line,
    addEventListener: (_: string, listener: typeof click) => (click = listener),
    dispatchEvent: () => true,
  });
  class FakeElement {
    textContent = '';
  }
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('localStorage', {
    getItem: () => '{"token":"fixture"}',
    setItem: () => {},
  });
  vi.stubGlobal('fetch', (url: string) => {
    if (url === '/_shell/build.json') {
      return Promise.resolve(
        Response.json({
          builtAt: new Date(Date.now() - 60_000).toISOString(),
          commit: 'aaaaaaaaaaaa',
          branch: 'live',
        }),
      );
    }
    if (url === '/api/health') return Promise.resolve(Response.json({ needsAttention: 0 }));
    if (url.includes('/contents/')) return Promise.resolve(new Response('---\ntitle: A\n---\n'));
    if (url.includes('/compare/')) {
      return Promise.resolve(Response.json({ status: 'identical', ahead_by: 0, commits: [] }));
    }
    return Promise.resolve(new Response(null, { status: 401 }));
  });

  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await vi.advanceTimersByTimeAsync(0);
  await keepUnwritten({ branch: 'main', defaultSend: true })({
    entry: new FakeMap({
      collection: 'posts',
      path: 'src/content/posts/a/index.md',
      newRecord: false,
      data: new FakeMap({ draft: false, email: new FakeMap({ send: true }) }),
    }),
  });
  markSaved();
  expect(line.textContent).toMatch(/^Saved with Send as email off/);

  // Publish Changes, found by its name: the note gives way to the publish.
  const button = Object.assign(new FakeElement(), {
    textContent: 'Publish Changes',
    closest() {
      return button;
    },
  });
  click?.({ target: button });
  expect(line.textContent).toMatch(/^Publishing…/);
});

it('counts a save as waiting at once, without a Publishing… flash', async () => {
  vi.useFakeTimers();
  const line = { dataset: {}, textContent: '' };
  vi.stubGlobal('document', { getElementById: () => line, addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}', setItem: () => {} });
  vi.stubGlobal('fetch', (url: string) => {
    if (url === '/_shell/build.json') {
      return Promise.resolve(
        Response.json({
          builtAt: new Date(Date.now() - 60_000).toISOString(),
          commit: 'aaaaaaaaaaaa',
          branch: 'live',
        }),
      );
    }
    if (url === '/api/health') return Promise.resolve(Response.json({ needsAttention: 0 }));
    if (url.includes('/compare/')) {
      return Promise.resolve(Response.json({ status: 'identical', ahead_by: 0, commits: [] }));
    }
    return Promise.resolve(new Response(null, { status: 401 }));
  });
  start({ repo: 'example/site', branch: 'main', publishChanges: true });
  await vi.advanceTimersByTimeAsync(0);
  markSaved();
  expect(line.textContent).toMatch(/^1 saved change not published yet/);
  markSaved();
  expect(line.textContent).toMatch(/^2 saved changes not published yet/);
});

it('lets a site still built from main publish each save, and keeps live at main', async () => {
  vi.useFakeTimers();
  const line = { dataset: {}, textContent: '', append: vi.fn() };
  vi.stubGlobal('document', {
    getElementById: () => line,
    addEventListener: () => {},
    createElement: () => ({ href: '', textContent: '' }),
  });
  vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}', setItem: () => {} });
  const asked: { url: string; method: string; body: string | undefined }[] = [];
  const full = 'abcdef1234567890abcdef1234567890abcdef12';
  const builtAt = new Date(Date.now() - 60_000).toISOString();
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    asked.push({ url, method: init.method ?? 'GET', body: init.body as string | undefined });
    if (url === '/_shell/build.json') {
      return Promise.resolve(
        Response.json({
          builtAt,
          commit: 'abcdef123456',
          branch: 'main',
        }),
      );
    }
    if (url === '/api/health') return Promise.resolve(Response.json({ needsAttention: 0 }));
    if (url.endsWith('/branches/live')) return Promise.resolve(new Response(null, { status: 404 }));
    if (url.endsWith('/commits/abcdef123456')) return Promise.resolve(Response.json({ sha: full }));
    if (url.includes('/compare/')) {
      return Promise.resolve(Response.json({ status: 'identical', ahead_by: 0, commits: [] }));
    }
    return Promise.resolve(new Response(null, { status: 201 }));
  });
  // The build made from main turns the wait off (finish.ts), but the repository has publish.yml.
  start({ repo: 'example/site', branch: 'main', publishChanges: false, publishWorkflow: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(line.textContent).toMatch(/Site rebuilt 1 minute ago\. /);
  expect(line.textContent.endsWith(GOES_LIVE)).toBe(true);
  expect(line.append).toHaveBeenCalled();
  // live is made where the site is, before the event that moves it is sent.
  const made = asked.findIndex((a) => a.url.endsWith('/git/refs'));
  const dispatched = () => asked.filter((a) => a.url.endsWith('/dispatches'));
  expect(asked[made]?.method).toBe('POST');
  expect(JSON.parse(asked[made]?.body ?? '{}')).toEqual({ ref: 'refs/heads/live', sha: full });
  expect(asked.findIndex((a) => a.url.endsWith('/dispatches'))).toBeGreaterThan(made);
  expect(JSON.parse(dispatched()[0]?.body ?? '{}')).toEqual({ event_type: 'sveltia-cms-publish' });
  // Asked once a session, not on every refresh.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.filter((a) => a.url.endsWith('/branches/live'))).toHaveLength(1);
  expect(dispatched()).toHaveLength(1);
  // A save builds by itself, and moves live up to it too.
  markSaved();
  expect(line.textContent).toMatch(/^Publishing… usually about 2 minutes/);
  await vi.advanceTimersByTimeAsync(0);
  expect(dispatched()).toHaveLength(2);
});

it('sends nothing from an editor left open while the site moved to live (CP-0020)', async () => {
  vi.useFakeTimers();
  const line = { dataset: {}, textContent: '', append: vi.fn() };
  vi.stubGlobal('document', {
    getElementById: () => line,
    addEventListener: () => {},
    createElement: () => ({ href: '', textContent: '' }),
  });
  vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}', setItem: () => {} });
  let branch = 'main';
  const dispatched: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    if (url === '/_shell/build.json') {
      return Promise.resolve(
        Response.json({
          builtAt: new Date(Date.now() - 60_000).toISOString(),
          commit: 'abcdef123456',
          branch,
        }),
      );
    }
    if (url === '/api/health') return Promise.resolve(Response.json({ needsAttention: 0 }));
    if (url.endsWith('/dispatches')) dispatched.push(url);
    if (url.includes('/compare/')) {
      return Promise.resolve(Response.json({ status: 'identical', ahead_by: 0, commits: [] }));
    }
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  start({ repo: 'example/site', branch: 'main', publishChanges: false, publishWorkflow: true });
  await vi.advanceTimersByTimeAsync(0);
  // While the site still builds from main, a save moves live up to it.
  dispatched.length = 0;
  markSaved();
  await vi.advanceTimersByTimeAsync(0);
  expect(dispatched).toHaveLength(1);
  // The writer finishes the switch elsewhere; this editor hasn't refreshed since.
  branch = 'live';
  markSaved();
  await vi.advanceTimersByTimeAsync(0);
  expect(dispatched).toHaveLength(1);
});
