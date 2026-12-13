import type { D1Like, Database } from './types.js';

/** Wraps a Cloudflare D1 binding in the same Database port used by Node. */
export function createD1Database(d1: D1Like): Database {
  return {
    async exec(sql) {
      await d1.exec(sql);
    },
    async all<T>(sql: string, params: unknown[] = []) {
      const statement = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const result = await statement.all<T>();
      return result.results ?? [];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      const statement = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      return (await statement.first<T>()) ?? undefined;
    },
    async run(sql, params = []) {
      const statement = params.length > 0 ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const result = (await statement.run()) as { meta?: { changes?: number } } | undefined;
      return { changes: result?.meta?.changes ?? 0 };
    },
  };
}
