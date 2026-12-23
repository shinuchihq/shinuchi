import { expect, it, vi } from 'vitest';
import { markSaved, start } from '../src/cms/browser/status.js';

it('ignores pre-save comparisons before and after the next poll starts', async () => {
  vi.useFakeTimers();
  try {
    const line = { dataset: {}, textContent: '' };
    vi.stubGlobal('document', {
      getElementById: () => line,
      querySelectorAll: () => [{ disabled: false, textContent: 'Publish Changes' }],
    });
    vi.stubGlobal('localStorage', { getItem: () => '{"token":"fixture"}' });
    const comparisons: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', (path: string) => {
      if (path === '/_shell/build.json') {
        return Promise.resolve(
          Response.json({
            builtAt: new Date(Date.now() - 60_000).toISOString(),
            commit: 'aaaaaaaaaaaa',
            branch: 'main',
          }),
        );
      }
      if (path === '/api/health') return Promise.resolve(Response.json({ needsAttention: 0 }));
      if (path === '/api/admin/stats') return Promise.resolve(new Response(null, { status: 401 }));
      return new Promise<Response>((resolve) => comparisons.push(resolve));
    });
    const identical = () => Response.json({ status: 'identical', ahead_by: 0, commits: [] });

    start({ repo: 'example/site' });
    await vi.advanceTimersByTimeAsync(0);
    expect(comparisons).toHaveLength(1);
    comparisons[0]?.(identical());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(comparisons).toHaveLength(2);
    markSaved();
    comparisons[1]?.(identical());
    await vi.advanceTimersByTimeAsync(0);
    expect(line.textContent).toMatch(/^Publishing/);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(comparisons).toHaveLength(3);
    markSaved();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(comparisons).toHaveLength(4);
    comparisons[3]?.(
      Response.json({
        status: 'ahead',
        ahead_by: 1,
        commits: [{ commit: { message: '[skip ci] Save' } }],
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    comparisons[2]?.(identical());
    await vi.advanceTimersByTimeAsync(0);
    expect(line.textContent).toMatch(/^1 saved change not published yet/);
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
