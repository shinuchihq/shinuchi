// A D1-shaped wrapper over Node's built-in SQLite, so the Worker's SQL runs for real in tests. D1 is
// SQLite, so ON CONFLICT, RETURNING and partial indexes behave as they will in production.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const migrations = new URL('../migrations/', import.meta.url).pathname;

/** A fresh in-memory database with every migration applied. */
export function sqliteD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(join(migrations, file), 'utf8'));
  }
  let calls = 0;

  const statement = (sql, params = []) => ({
    sql,
    params,
    bind: (...values) => {
      // D1's limit, which Node's SQLite doesn't have
      // (developers.cloudflare.com/d1/platform/limits/).
      if (values.length > 100) throw new Error('D1 allows 100 bound parameters a query');
      return statement(sql, values);
    },
    first: (column) => {
      calls += 1;
      const row = db.prepare(sql).get(...params) ?? null;
      return Promise.resolve(row !== null && column !== undefined ? row[column] : row);
    },
    all: () => {
      calls += 1;
      return Promise.resolve({ results: db.prepare(sql).all(...params), success: true, meta: {} });
    },
    run: () => {
      calls += 1;
      const info = db.prepare(sql).run(...params);
      return Promise.resolve({
        success: true,
        meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
      });
    },
    raw: () =>
      Promise.resolve(
        db
          .prepare(sql)
          .all(...params)
          .map((row) => Object.values(row)),
      ),
  });

  return {
    prepare: (sql) => statement(sql),
    batch: (statements) => {
      calls += 1;
      db.exec('BEGIN');
      try {
        const results = statements.map((s) => {
          const prepared = db.prepare(s.sql);
          if (/\bRETURNING\b|^\s*SELECT\b/i.test(s.sql)) {
            return { results: prepared.all(...s.params), success: true, meta: {} };
          }
          const info = prepared.run(...s.params);
          return { results: [], success: true, meta: { changes: Number(info.changes) } };
        });
        db.exec('COMMIT');
        return Promise.resolve(results);
      } catch (error) {
        db.exec('ROLLBACK');
        return Promise.reject(error);
      }
    },
    exec: (sql) => {
      db.exec(sql);
      return Promise.resolve({ count: 0, duration: 0 });
    },
    /** Test helper: every D1 call made so far, a batch counting once. */
    get calls() {
      return calls;
    },
    /** Test helper: run SQL directly. */
    query: (sql, ...params) => db.prepare(sql).all(...params),
  };
}
