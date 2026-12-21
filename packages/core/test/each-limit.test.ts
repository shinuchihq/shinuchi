// The bounded pool that card drawing and /media/ variants run through: every item once, never more
// than the limit in flight, and the first failure stops new work.
import { describe, expect, it } from 'vitest';
import { eachLimit } from '../src/images/each-limit.js';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe('eachLimit', () => {
  it('runs every item once and never more than the limit at a time', async () => {
    const seen: number[] = [];
    let inFlight = 0;
    let most = 0;
    await eachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await tick();
      seen.push(n);
      inFlight -= 1;
    });
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(most).toBe(3);
  });

  it('finishes at once on an empty list, and treats a limit under 1 as 1', async () => {
    await expect(eachLimit([], 4, () => Promise.reject(new Error('never')))).resolves.toBe(
      undefined,
    );
    const order: number[] = [];
    await eachLimit([1, 2], 0, async (n) => {
      order.push(n);
      await tick();
    });
    expect(order).toEqual([1, 2]);
  });

  it('rejects with the first failure and starts nothing after it', async () => {
    const started: number[] = [];
    await expect(
      eachLimit([1, 2, 3, 4], 1, async (n) => {
        started.push(n);
        await tick();
        if (n === 2) throw new Error('broken image');
      }),
    ).rejects.toThrow('broken image');
    expect(started).toEqual([1, 2]);
  });
});
