import type BetterSqlite3 from 'better-sqlite3';
import type { Database } from './types.js';

export interface SqliteHandle {
  db: Database;
  raw: BetterSqlite3.Database;
  close: () => void;
}

/** Wraps better-sqlite3 in the async Database port shared with Cloudflare D1. */
export function createSqliteDatabase(raw: BetterSqlite3.Database): SqliteHandle {
  raw.pragma('foreign_keys = ON');
  const db: Database = {
    async exec(sql) {
      raw.exec(sql);
    },
    async all<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql, params = []) {
      const result = raw.prepare(sql).run(...params);
      return { changes: result.changes };
    },
  };
  return { db, raw, close: () => raw.close() };
}
