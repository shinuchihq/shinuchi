// Runs an async step over a list with at most `limit` steps in flight. Sharp encodes on libuv's
// thread pool, so awaiting one image at a time leaves every core but one idle: a site with 2,000
// posts spent a minute of a cold build drawing social cards one by one.
import { availableParallelism } from 'node:os';

/** Steps that sharp runs off the main thread, one per core. */
export const IMAGE_CONCURRENCY = Math.max(1, availableParallelism());

/**
 * Calls `step` for every item, `limit` at a time, and resolves once all have finished. The first
 * failure rejects, and no new step starts after it.
 */
export async function eachLimit<T>(
  items: Iterable<T>,
  limit: number,
  step: (item: T) => Promise<void>,
): Promise<void> {
  const iterator = items[Symbol.iterator]();
  let failed = false;
  async function lane(): Promise<void> {
    // Invariant: each item is taken by exactly one lane, since next() runs synchronously.
    for (let next = iterator.next(); !next.done && !failed; next = iterator.next()) {
      try {
        await step(next.value);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, limit) }, lane));
}
