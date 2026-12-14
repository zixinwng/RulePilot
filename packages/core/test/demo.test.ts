import { describe, expect, it, vi } from 'vitest';
import {
  createTestContext,
  postJson,
  readCookie,
  readData,
  readError,
} from './helpers.js';

describe('Cloudflare demo environment', () => {
  it('returns enabled:false outside demo mode', async () => {
    const ctx = await createTestContext();
    const body = await readData<{ enabled: boolean }>(await ctx.request('/api/demo/status'));
    expect(body.enabled).toBe(false);
    const session = await ctx.app.request('/api/demo/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'tenant_admin' }),
    });
    expect(session.status).toBe(404);
    ctx.close();
  });

  it('seeds the demo tenant idempotently with every primitive and no secrets in status', async () => {
    const ctx = await createTestContext({ demo: { enabled: true } });
    const first = await readData<{
      enabled: boolean;
      tenant: { slug: string; name: string };
      accounts: Array<{ role: string; email: string }>;
      features: string[];
      seed_version: string;
      simulated_integrations: string[];
    }>(await ctx.request('/api/demo/status'));
    expect(first.enabled).toBe(true);
    expect(first.tenant.slug).toBe('demo');
    expect(first.accounts.map((account) => account.role).sort()).toEqual([
      'approver',
      'tenant_admin',
    ]);
    expect(first.features).toContain('ai_suggest');
    expect(first.simulated_integrations).toEqual(['caseloop', 'queryjudge', 'trafficlab']);
    const raw = JSON.stringify(first);
    expect(raw).not.toContain('password');
    expect(raw).not.toContain('token');

    const second = await readData<{ enabled: boolean }>(await ctx.request('/api/demo/status'));
    expect(second.enabled).toBe(true);
    const tenants = await ctx.db.all<{ id: string }>(
      "select id from tenants where slug = 'demo'",
    );
    expect(tenants).toHaveLength(1);
    const seed = await ctx.db.all<{ tenant_id: string }>('select tenant_id from demo_seed_state');
    expect(seed).toHaveLength(1);
    const types = await ctx.db.all<{ type: string }>(
      `select distinct type from rules where tenant_id = (select id from tenants where slug = 'demo')`,
    );
    expect(new Set(types.map((row) => row.type))).toEqual(
      new Set(['rewrite', 'synonym', 'fallback', 'boost', 'bury', 'pin', 'block']),
    );
    const blocklist = await ctx.db.get<{ blocklist_version: string }>(
      `select blocklist_version from global_blocklist_releases
        where tenant_id = (select id from tenants where slug = 'demo')`,
    );
    expect(blocklist?.blocklist_version).toBe('gb-v1');
    const versions = await ctx.db.all<{ ruleset_version: string; status: string }>(
      `select ruleset_version, status from ruleset_releases
        where tenant_id = (select id from tenants where slug = 'demo') order by seq`,
    );
    expect(versions.map((row) => [row.ruleset_version, row.status])).toEqual([
      ['rp-main-v1', 'active'],
      ['rp-main-v2', 'published_experiment'],
      ['rp-main-v3', 'draft'],
      ['rp-main-v4', 'pending_approval'],
    ]);
    ctx.close();
  });

  it('creates short sessions for both roles without leaking credentials', async () => {
    const ctx = await createTestContext({ demo: { enabled: true } });
    for (const role of ['tenant_admin', 'approver'] as const) {
      const response = await postJson(ctx.app, '/api/demo/session', { role });
      expect(response.status).toBe(200);
      const body = await readData<{
        role: string;
        user: { email: string };
        redirect_url: string;
        expires_in_seconds: number;
      }>(response);
      expect(body.role).toBe(role);
      expect(body.redirect_url).toBe('/workbench');
      expect(body.expires_in_seconds).toBeLessThanOrEqual(2 * 60 * 60);
      expect(JSON.stringify(body)).not.toContain('password');
      expect(JSON.stringify(body)).not.toContain('rps_');
      expect(readCookie(response)).toMatch(/^rp_session=/);
    }
    const invalid = await postJson(ctx.app, '/api/demo/session', { role: 'viewer' });
    expect(invalid.status).toBe(400);
    ctx.close();
  });

  it('lets the demo approver approve the seeded pending release and keeps other tenants isolated', async () => {
    const ctx = await createTestContext({ demo: { enabled: true } });
    await readData(await ctx.request('/api/demo/status'));
    const session = await postJson(ctx.app, '/api/demo/session', { role: 'approver' });
    const cookie = readCookie(session);
    const approved = await postJson(
      ctx.app,
      '/api/actions/release.approve',
      { ruleset_version: 'rp-main-v4' },
      cookie,
    );
    expect(approved.status).toBe(200);
    expect((await readData<{ approval_status: string }>(approved)).approval_status).toBe(
      'approved',
    );

    const demoRuleset = await ctx.db.get<{ id: string }>(
      "select id from rule_sets where tenant_id = (select id from tenants where slug = 'demo')",
    );
    const other = await createTestContext({ slug: 'other', email: 'admin@other.test' });
    const response = await postJson(
      other.app,
      '/api/actions/ruleset.get',
      { id: demoRuleset!.id },
      other.cookie,
    );
    expect(response.status).toBe(404);
    ctx.close();
    other.close();
  });

  it('blocks destructive configuration changes but keeps safe demo writes', async () => {
    const ctx = await createTestContext({ demo: { enabled: true } });
    await readData(await ctx.request('/api/demo/status'));
    const session = await postJson(ctx.app, '/api/demo/session', { role: 'tenant_admin' });
    const cookie = readCookie(session);
    const action = (name: string, input: unknown) =>
      postJson(ctx.app, `/api/actions/${name}`, input, cookie);

    for (const [name, input] of [
      ['tenant.updateSettings', { require_two_person_approval: false }],
      ['token.create', { name: 'x', scopes: ['delivery:read'] }],
      ['connector.create', { name: 'x', type: 'demo' }],
      ['link.create', { type: 'caseloop', name: 'x', endpoint: 'https://x.test' }],
      ['blocklist.add', { dimension: 'blocked_item', value: 'sku_x', reason: '演示写入' }],
    ] as const) {
      const response = await action(name, input);
      expect(response.status).toBe(403);
      expect((await readError(response)).code).toBe('demo_read_only');
    }

    const rulesets = await readData<{ items: Array<{ id: string }> }>(
      await action('ruleset.list', {}),
    );
    const release = await readData<{ ruleset_version: string }>(
      await action('release.create', { ruleset_id: rulesets.items[0]!.id }),
    );
    expect(release.ruleset_version).toMatch(/^rp-main-v\d+$/);
    const gate = await action('release.submitGate', {
      ruleset_version: release.ruleset_version,
      mode: 'fast_llm',
      queries: [{ query: 'iphone16pro', role: 'target' }],
    });
    expect(gate.status).toBe(200);
    expect((await readData<{ demo_simulated: boolean }>(gate)).demo_simulated).toBe(true);
    ctx.close();
  });

  it('uses deterministic substitutes and never calls external systems', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('outbound network is forbidden in demo mode');
    });
    const ctx = await createTestContext({ demo: { enabled: true }, fetchImpl });
    await readData(await ctx.request('/api/demo/status'));
    const session = await postJson(ctx.app, '/api/demo/session', { role: 'tenant_admin' });
    const cookie = readCookie(session);
    const action = (name: string, input: unknown) =>
      postJson(ctx.app, `/api/actions/${name}`, input, cookie);

    const clusters = await readData<{ items: unknown[]; demo_simulated: boolean }>(
      await action('caseloop.listClusters', {}),
    );
    expect(clusters.demo_simulated).toBe(true);
    expect(clusters.items.length).toBeGreaterThan(0);
    const invalidation = await readData<{ ok: boolean; demo_simulated: boolean }>(
      await action('link.testCacheInvalidation', {}),
    );
    expect(invalidation).toMatchObject({ ok: true, demo_simulated: true });

    const rulesets = await readData<{ items: Array<{ id: string }> }>(
      await action('ruleset.list', {}),
    );
    const release = await readData<{ ruleset_version: string }>(
      await action('release.create', { ruleset_id: rulesets.items[0]!.id }),
    );
    const published = await action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(published.status).toBe(200);
    const body = await readData<{
      linked_experiment_id: string;
      demo_simulated: boolean;
    }>(published);
    expect(body.linked_experiment_id).toMatch(/^exp_demo_\d+$/);
    expect(body.demo_simulated).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();

    const production = await action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'production',
    });
    expect(production.status).toBe(403);
    expect((await readError(production)).code).toBe('demo_read_only');
    ctx.close();
  });
});
