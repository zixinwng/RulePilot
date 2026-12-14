import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createSqliteDatabase } from '../src/db/sqlite.js';
import { runMigrations } from '../src/db/migrate.js';
import * as schema from '../src/db/schema.js';

describe('database schema and migrations', () => {
  it('defines the Batch 1 Drizzle tables', () => {
    const names = Object.values(schema)
      .filter((value) => value && typeof value === 'object' && Symbol.for('drizzle:Name') in value)
      .map((table) => (table as unknown as { [key: symbol]: string })[Symbol.for('drizzle:Name')]);
    expect(names).toEqual(
      expect.arrayContaining([
        'tenants',
        'users',
        'memberships',
        'sessions',
        'api_tokens',
        'audit_logs',
        'search_connectors',
        'sister_links',
        'ai_suggestions',
        'autopilot_runs',
        'demo_seed_state',
      ]),
    );
  });

  it('creates migrations idempotently for both hosts', async () => {
    const handle = createSqliteDatabase(new Database(':memory:'));
    await runMigrations(handle.db);
    await runMigrations(handle.db);
    const tables = await handle.db.all<{ name: string }>(
      "select name from sqlite_master where type = 'table' order by name",
    );
    const names = tables.map((row) => row.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'api_tokens',
        'audit_logs',
        'memberships',
        'search_connectors',
        'sessions',
        'sister_links',
        'tenants',
        'users',
        'ai_suggestions',
        'autopilot_runs',
        'demo_seed_state',
      ]),
    );
    handle.close();
  });

  it('enforces unique tenant members and one enabled link per type', async () => {
    const handle = createSqliteDatabase(new Database(':memory:'));
    await runMigrations(handle.db);
    const now = '2026-12-13T00:00:00.000Z';
    await handle.db.run(
      "insert into tenants (id, slug, name, settings_json, next_blocklist_seq, created_at) values ('ten_1','acme','Acme','{}',0,?)",
      [now],
    );
    await handle.db.run(
      "insert into users (id, email, password_hash, display_name, created_at) values ('usr_1','a@a.test','x','A',?)",
      [now],
    );
    await handle.db.run(
      "insert into memberships (id, tenant_id, user_id, role, created_at) values ('mem_1','ten_1','usr_1','tenant_admin',?)",
      [now],
    );
    await expect(
      handle.db.run(
        "insert into memberships (id, tenant_id, user_id, role, created_at) values ('mem_2','ten_1','usr_1','viewer',?)",
        [now],
      ),
    ).rejects.toBeTruthy();

    await handle.db.run(
      "insert into sister_links (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled, status, created_at, updated_at) values ('lnk_1','ten_1','trafficlab','TL','https://tl.test',null,'{}',1,'unknown',?,?)",
      [now, now],
    );
    await expect(
      handle.db.run(
        "insert into sister_links (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled, status, created_at, updated_at) values ('lnk_2','ten_1','trafficlab','TL2','https://tl2.test',null,'{}',1,'unknown',?,?)",
        [now, now],
      ),
    ).rejects.toBeTruthy();

    await handle.db.run(
      "insert into sister_links (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled, status, created_at, updated_at) values ('lnk_3','ten_1','trafficlab','TL3','https://tl3.test',null,'{}',0,'unknown',?,?)",
      [now, now],
    );
    handle.close();
  });
});
