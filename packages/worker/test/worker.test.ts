// createWorker() at M1 (Worker and newsletter tab, Worker structure; Interfaces tab, Worker API).
import { describe, expect, it } from 'vitest';
import { createWorker, type Env } from '../src/index.js';
import { VERSION } from '../src/version.js';
import { sqliteD1 } from './sqlite-d1.js';

const env = {
  ASSETS: { fetch: () => Promise.resolve(new Response('static file')) },
  DB: sqliteD1(),
} as unknown as Env;
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;
const call = (worker: ReturnType<typeof createWorker>, path: string, init?: RequestInit) => {
  if (worker.fetch === undefined) throw new Error('createWorker() returned no fetch handler');
  return worker.fetch(
    new Request(`https://example.com${path}`, init) as never,
    env,
    ctx,
  ) as Promise<Response>;
};

describe('createWorker', () => {
  const worker = createWorker();

  it('answers /api/health with the Interfaces tab’s shape', async () => {
    const response = await call(worker, '/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      version: VERSION,
      lastDispatchAt: null,
      needsAttention: 0,
    });
  });

  it('accepts the post-deploy ping with 202', async () => {
    const response = await call(worker, '/api/internal/deployed', { method: 'POST' });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('puts the Worker headers on every response', async () => {
    const response = await call(worker, '/api/health');
    expect(response.headers.get('Strict-Transport-Security')).toBe(
      'max-age=63072000; includeSubDomains',
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it('returns 404 Not found for an unknown path, and 405 with Allow for a wrong method', async () => {
    const missing = await call(worker, '/api/nope');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('Not found');
    expect((await call(worker, '/oauth/nope')).status).toBe(404);
    const wrong = await call(worker, '/api/health', { method: 'POST' });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('Allow')).toBe('GET');
  });

  it('hands any other path to the static assets', async () => {
    expect(await (await call(worker, '/about/')).text()).toBe('static file');
  });

  it('mounts fork routes under /api/x/ and module routes under /api/m/<name>/', async () => {
    const hello = () => Promise.resolve(new Response('hi'));
    const forked = createWorker({
      routes: { hello },
      modules: [{ name: 'search', workerRoutes: { 'index/rebuild': hello } }],
    });
    expect(await (await call(forked, '/api/x/hello')).text()).toBe('hi');
    expect(await (await call(forked, '/api/m/search/index/rebuild')).text()).toBe('hi');
    expect(() => createWorker({ routes: { 'Bad Key': hello } })).toThrow(/must match/);
  });

  it('turns an unexpected exception into unavailable, 503', async () => {
    const broken = createWorker({ routes: { boom: () => Promise.reject(new Error('kaput')) } });
    const errors: string[] = [];
    const original = console.error;
    console.error = (line: string) => errors.push(line);
    try {
      const response = await call(broken, '/api/x/boom');
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: { code: 'unavailable', message: 'The service is unavailable. Try again later.' },
      });
      expect(errors[0]).toContain('"message":"kaput"');
    } finally {
      console.error = original;
    }
  });
});
