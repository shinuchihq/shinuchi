export interface TestD1 extends D1Database {
  readonly calls: number;
  query(sql: string, ...params: unknown[]): Record<string, unknown>[];
}
export function sqliteD1(): TestD1;
