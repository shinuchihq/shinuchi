// The provider HTTP client (Worker and newsletter tab, Resend adapter and Kit adapter: Errors). Every
// no-double-send decision rests on its rule: a definite error means the provider did nothing; any
// other failure is an unknown outcome, since it may have acted.
import { describe, expect, it } from 'vitest';
import { createClient } from '../src/http.js';
import { ProviderError } from '../src/types.js';

const client = (respond: () => Promise<Response>, extra: { clock?: () => number } = {}) => {
  const waits: number[] = [];
  const call = createClient({
    base: 'https://api.example.com',
    headers: {},
    gapMs: 100,
    fetch: respond,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    ...extra,
  });
  return { call, waits };
};

const outcome = async (respond: () => Promise<Response>) => {
  const error = await client(respond)
    .call({ method: 'POST', path: '/x' })
    .then(() => null)
    .catch((e: unknown) => e);
  return error instanceof ProviderError
    ? { definite: error.definite, status: error.status ?? null }
    : error;
};

describe('the provider HTTP client', () => {
  it('calls a 2xx whose body breaks off an unknown outcome, since the provider acted', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new TypeError('terminated'));
      },
    });
    expect(await outcome(() => Promise.resolve(new Response(broken, { status: 200 })))).toEqual({
      definite: false,
      status: null,
    });
  });

  it.each([
    [400, true],
    [401, true],
    [404, true],
    [409, true],
    [422, true],
    // Rate-limited: the provider refused the call, so nothing went out.
    [429, true],
    [408, false],
    [500, false],
    [502, false],
    [503, false],
  ])('calls a %i definite: %s', async (status, definite) => {
    expect(
      await outcome(() => Promise.resolve(Response.json({ message: 'no' }, { status }))),
    ).toEqual({ definite, status });
  });

  it('calls a network failure or a timeout an unknown outcome', async () => {
    for (const error of [
      new TypeError('fetch failed'),
      new DOMException('timed out', 'TimeoutError'),
    ])
      expect(await outcome(() => Promise.reject(error))).toEqual({ definite: false, status: null });
  });

  it('keeps calls apart by gapMs, one at a time, and goes on after a failure', async () => {
    let now = 0;
    const order: string[] = [];
    let n = 0;
    const { call, waits } = client(
      () => {
        n += 1;
        order.push(`call ${String(n)}`);
        return Promise.resolve(
          n === 1 ? Response.json({}, { status: 500 }) : Response.json({ ok: true }),
        );
      },
      { clock: () => now },
    );
    const first = call({ method: 'GET', path: '/a' }).catch(() => 'failed');
    const second = call({ method: 'GET', path: '/b' });
    now = 30;
    expect([await first, (await second).body]).toEqual(['failed', { ok: true }]);
    expect(order).toEqual(['call 1', 'call 2']);
    expect(waits).toEqual([100]);
  });

  it.each([
    ['a refusal', () => Promise.resolve(Response.json({ message: 'no' }, { status: 422 }))],
    [
      'a refusal that quotes the address',
      () =>
        Promise.resolve(
          Response.json({ errors: ["o'neil+x@mail.example.com is invalid"] }, { status: 422 }),
        ),
    ],
    [
      'a network error that quotes the URL',
      () =>
        Promise.reject(
          new TypeError('failed: https://api.example.com/c/o%27neil%2Bx%40mail.example.com'),
        ),
    ],
  ])('keeps an address out of the error for %s (§15.1)', async (_what, respond) => {
    const error = await client(respond)
      .call({ method: 'PATCH', path: "/contacts/o'neil%2Bx%40mail.example.com/segments/s1" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    const message = (error as ProviderError).message;
    expect(message).not.toMatch(/neil|mail\.example\.com|%40/);
    expect(message).toContain('PATCH /contacts/[address]/segments/s1: ');
  });
});
