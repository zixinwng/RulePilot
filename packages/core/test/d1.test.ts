import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createD1Database } from '../src/db/d1.js';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import type { D1Like } from '../src/db/types.js';
import { TEST_KEY } from './helpers.js';

function createFakeD1(raw: Database.Database): D1Like {
  const make = (sql: string, params: unknown[] = []) => ({
    bind(...values: unknown[]) {
      return make(sql, values);
    },
    async all<T>() {
      return { results: raw.prepare(sql).all(...params) as T[] };
    },
    async first<T>() {
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async run() {
      const result = raw.prepare(sql).run(...params);
      return { meta: { changes: result.changes } };
    },
  });
  return {
    prepare: (sql) => make(sql),
    async exec(sql) {
      raw.exec(sql);
    },
  };
}

describe('Cloudflare D1 database port', () => {
  it('runs the same migrations and auth flow as the Node host', async () => {
    const raw = new Database(':memory:');
    const db = createD1Database(createFakeD1(raw));
    await runMigrations(db);
    const app = createApp({ db, encryptionKey: TEST_KEY });
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenant_name: 'Workers',
        tenant_slug: 'workers',
        email: 'admin@workers.test',
        password: 'correct-horse-battery',
      }),
    });
    expect(setup.status).toBe(201);
    const me = await app.request('/api/auth/me', {
      headers: { cookie: (setup.headers.get('set-cookie') ?? '').split(';')[0] ?? '' },
    });
    expect(me.status).toBe(200);
    raw.close();
  });
});
