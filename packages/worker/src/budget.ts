// The call budget of one invocation (Worker and newsletter tab, Limits; §13.3). It meters the D1
// binding, the static-assets binding, outside fetches and the email provider, so every call counts
// itself as Cloudflare counts it: a statement or a db.batch() once, a fetch once. A step asks
// `allows(n)` with the most it could cost before it starts, and leaves its work to the next run when
// that doesn't fit. The dispatcher stops starting new work at 40 calls or 20 seconds of wall time.
import type { EmailProvider } from '@shinuchi/providers';
import type { Env } from './env.js';

/**
 * The most a piece of work can cost, in calls, where that is more than the calls a step can see.
 * One table, so a change to an adapter changes one number.
 */
export const COST = {
  /** A notice: its read and write, and its email. */
  notice: 3,
  /** A waiting removal: removeContact, then the batch that records the step's outcomes. */
  removal: 2,
  /** upsertContact: Resend creates, then updates and adds to the segment a contact it has. */
  upsert: 3,
  /**
   * getBroadcast by key: up to 5 pages of the list (LOOKUP_PAGES in the providers package), then
   * one stats or state call, and for a Resend draft one send.
   */
  lookupByKey: 7,
  /** getBroadcast by ref: the state call and, for a Resend draft, one send. */
  lookupByRef: 2,
  /**
   * One send: claim, two asset reads, the send (with Kit, its sender read first), then on the
   * worst path the lookup by key, the attention mark and two notices. So an unknown outcome always
   * has room to be looked up.
   */
  send: 1 + 2 + 2 + 7 + 1 + 2 * 3,
  /** A confirmation: the day's counter read and the send (Resend) or Kit's two calls, a batch. */
  confirmation: 3,
} as const;

export class Budget {
  private calls = 0;
  private held = 0;
  private readonly started: number;

  constructor(
    private readonly maxCalls: number,
    private readonly maxMs: number,
    private readonly clock: () => number = Date.now,
  ) {
    this.started = clock();
  }

  /** Whether work costing at most `n` more calls fits; ask before starting it. */
  allows(n = 1): boolean {
    return this.calls + this.held + n <= this.maxCalls && this.clock() - this.started < this.maxMs;
  }

  /** Sets `n` calls aside for work that must run at the end, such as releasing a lock. */
  hold(n: number): void {
    this.held += n;
  }

  /** Calls made so far. */
  get used(): number {
    return this.calls;
  }

  /** Calls still allowed, ignoring the time limit. */
  get remaining(): number {
    return Math.max(0, this.maxCalls - this.calls - this.held);
  }

  /** Counts `n` calls made outside the metered bindings; the meters call it. */
  count(n = 1): void {
    this.calls += n;
  }

  /** A fetch that counts each call. */
  fetch(outside: typeof fetch): typeof fetch {
    return (input, init) => {
      this.count();
      return outside(input, init);
    };
  }

  /** The env with D1 and the static assets counted. */
  env(env: Env): Env {
    // Absent only in tests that never read an asset.
    const assets = (env as Partial<Env>).ASSETS;
    return {
      ...env,
      DB: meterD1(env.DB, () => {
        this.count();
      }),
      ...(assets === undefined
        ? {}
        : {
            ASSETS: {
              ...assets,
              fetch: (input: RequestInfo | URL, init?: RequestInit) => {
                this.count();
                return assets.fetch(input, init);
              },
            },
          }),
    };
  }

  /**
   * The provider with each method call counted. `fetchCalls` is the count of the provider's own
   * fetches when its adapter was built with a counted fetch, so a call costs what it really made;
   * without it, as with a test double, each method call counts once.
   */
  provider(provider: EmailProvider | null, fetchCalls?: () => number): EmailProvider | null {
    if (provider === null) return null;
    return new Proxy(provider, {
      get: (target, name, receiver) => {
        const value: unknown = Reflect.get(target, name, receiver);
        if (typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          const before = fetchCalls?.() ?? 0;
          try {
            return await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          } finally {
            this.count(fetchCalls === undefined ? 1 : Math.max(1, fetchCalls() - before));
          }
        };
      },
    });
  }
}

/**
 * A D1 binding that calls `count` for each statement run and each batch. Statements handed to
 * batch() are unwrapped first, since D1 takes only its own.
 */
function meterD1(db: D1Database, count: () => void): D1Database {
  const native = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const metered = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: (column?: string) => {
        count();
        return column === undefined ? statement.first() : statement.first(column);
      },
      all: () => {
        count();
        return statement.all();
      },
      run: () => {
        count();
        return statement.run();
      },
      raw: (options?: { columnNames?: boolean }) => {
        count();
        return statement.raw(options as { columnNames: true });
      },
    } as unknown as D1PreparedStatement;
    native.set(metered, statement);
    return metered;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => {
      count();
      return db.batch(statements.map((s) => native.get(s) ?? s));
    },
    exec: (sql: string) => {
      count();
      return db.exec(sql);
    },
    withSession: (constraint?: string) => db.withSession(constraint),
  } as unknown as D1Database;
}

export const dispatcherBudget = (clock?: () => number) => new Budget(40, 20_000, clock);

/** A request handler's budget (§13.3): limits.test.ts holds each handler to it. */
export const requestBudget = () => new Budget(10, Number.POSITIVE_INFINITY);

/**
 * An admin request's budget. D27 lets import and sync make 45 calls for 40 rows of one call each.
 * The rest of the Free plan's 50 is room for the worst case: a row may cost COST.upsert, and a row
 * starts only while that still fits, so a request ends at 47 at most.
 */
export const adminBatchBudget = () => new Budget(47, Number.POSITIVE_INFINITY);
