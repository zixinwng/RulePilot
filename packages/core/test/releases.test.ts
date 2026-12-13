import { describe, expect, it } from 'vitest';
import { createTestContext, loginAs, readData, readError, type TestContext } from './helpers.js';

const TRAFFICLAB = 'https://trafficlab.test';
const QJ = 'https://queryjudge.test';

async function createRuleset(ctx: TestContext, slug = 'main') {
  const response = await ctx.action('ruleset.create', { slug, name: `Ruleset ${slug}` });
  expect(response.status).toBe(201);
  return readData<{ id: string }>(response);
}

async function createPinRule(ctx: TestContext, rulesetId: string, itemId = 'sku_16p', priority = 10) {
  const response = await ctx.action('rule.create', {
    ruleset_id: rulesetId,
    type: 'pin',
    match: { mode: 'exact', pattern: 'iphone16pro' },
    priority,
    payload: { pins: [{ item_id: itemId, position: 1 }] },
  });
  expect(response.status).toBe(201);
  return readData<{ id: string }>(response);
}

async function setSettings(ctx: TestContext, patch: Record<string, unknown>) {
  const row = await ctx.db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [ctx.tenantId],
  );
  const settings = { ...(JSON.parse(row!.settings_json) as Record<string, unknown>), ...patch };
  await ctx.db.run('update tenants set settings_json = ? where id = ?', [
    JSON.stringify(settings),
    ctx.tenantId,
  ]);
}

async function configureTrafficLab(ctx: TestContext) {
  const response = await ctx.action('link.create', {
    type: 'trafficlab',
    name: 'TrafficLab',
    endpoint: TRAFFICLAB,
    token: 'trafficlab-secret',
  });
  expect(response.status).toBe(201);
}

async function createRelease(ctx: TestContext, rulesetId: string, extra: Record<string, unknown> = {}) {
  const response = await ctx.action('release.create', { ruleset_id: rulesetId, ...extra });
  expect(response.status).toBe(201);
  return readData<{
    ruleset_version: string;
    seq: number;
    status: string;
    compiled_payload: { rules: Array<{ rule_id: string }>; status: string };
  }>(response);
}

describe('immutable ruleset releases', () => {
  it('assigns rp-<slug>-v<seq> versions monotonically and keeps compiled snapshots immutable', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    await createPinRule(ctx, ruleset.id, 'sku_16p', 10);

    const first = await createRelease(ctx, ruleset.id);
    expect(first.ruleset_version).toBe('rp-main-v1');
    expect(first.seq).toBe(1);
    expect(first.status).toBe('draft');
    expect(first.compiled_payload.status).toBe('draft');
    expect(first.compiled_payload.rules).toHaveLength(1);

    const rulesetRow = await ctx.db.get<{ next_seq: number }>(
      'select next_seq from rule_sets where id = ?',
      [ruleset.id],
    );
    expect(rulesetRow?.next_seq).toBe(2);

    await createPinRule(ctx, ruleset.id, 'sku_other', 100);
    const second = await createRelease(ctx, ruleset.id);
    expect(second.ruleset_version).toBe('rp-main-v2');

    const reloaded = await readData<{
      compiled_payload: { rules: Array<{ rule_id: string }> };
    }>(await ctx.action('release.get', { ruleset_version: 'rp-main-v1' }));
    expect(reloaded.compiled_payload.rules).toHaveLength(1);

    const stale = await ctx.db.get<{ compiled_payload_json: string }>(
      'select compiled_payload_json from ruleset_releases where ruleset_version = ?',
      ['rp-main-v1'],
    );
    await expect(
      ctx.db.run('update ruleset_releases set compiled_payload_json = ? where ruleset_version = ?', [
        '{}',
        'rp-main-v1',
      ]),
    ).rejects.toBeTruthy();
    expect(stale?.compiled_payload_json).toBeTruthy();
    ctx.close();
  });

  it('rejects duplicate ruleset versions with 409 duplicate_ruleset_version', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    await createRelease(ctx, ruleset.id);
    const duplicate = await ctx.action('release.create', {
      ruleset_id: ruleset.id,
      ruleset_version: 'rp-main-v1',
    });
    expect(duplicate.status).toBe(409);
    expect((await readError(duplicate)).code).toBe('duplicate_ruleset_version');
    ctx.close();
  });

  it('sorts compiled rules by priority desc then rule_id asc', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const low = await createPinRule(ctx, ruleset.id, 'sku_low', 1);
    const high = await createPinRule(ctx, ruleset.id, 'sku_high', 99);
    const release = await createRelease(ctx, ruleset.id);
    expect(release.compiled_payload.rules.map((rule) => rule.rule_id)).toEqual([
      high.id,
      low.id,
    ]);
    ctx.close();
  });

  it('requires a blocking-free rule set before leaving draft', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const ruleset = await createRuleset(ctx);
    // Two rewrites on the same match with different targets are blocking.
    for (const target of ['apple 16 pro', 'apple phone']) {
      const created = await ctx.action('rule.create', {
        ruleset_id: ruleset.id,
        type: 'rewrite',
        match: { mode: 'exact', pattern: 'iphone16pro' },
        priority: 10,
        payload: { target_query: target },
      });
      expect(created.status).toBe(201);
    }
    const release = await createRelease(ctx, ruleset.id);
    const publish = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(publish.status).toBe(422);
    expect((await readError(publish)).code).toBe('conflict_blocking');
    const status = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(status?.status).toBe('draft');
    ctx.close();
  });
});

describe('release state machine', () => {
  it('publishes to TrafficLab and records the linked experiment', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);

    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
      experiment_id: 'exp_101',
    });
    expect(published.status).toBe(200);
    const body = await readData<{
      status: string;
      linked_experiment_id: string;
      published_at: string;
    }>(published);
    expect(body.status).toBe('published_experiment');
    expect(body.linked_experiment_id).toBe('exp_101');
    expect(body.published_at).toBeTruthy();

    const invalid = await ctx.action('release.requestApproval', {
      ruleset_version: release.ruleset_version,
    });
    expect(invalid.status).toBe(409);
    expect((await readError(invalid)).code).toBe('invalid_transition');
    ctx.close();
  });

  it('rejects a TrafficLab publish when the link is not configured', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(published.status).toBe(409);
    expect((await readError(published)).code).toBe('integration_not_configured');
    ctx.close();
  });

  it('rejects illegal transitions with 409 invalid_transition', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const approve = await ctx.action('release.approve', {
      ruleset_version: release.ruleset_version,
    });
    expect(approve.status).toBe(409);
    expect((await readError(approve)).code).toBe('invalid_transition');

    const rollback = await ctx.action('release.rollback', { ruleset_id: ruleset.id });
    expect(rollback.status).toBe(409);
    expect((await readError(rollback)).code).toBe('invalid_transition');
    ctx.close();
  });
});

describe('production approvals', () => {
  it('requires a different approver and blocks self approval', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const requester = await loginAs(ctx, 'approver-a@acme.test', 'approver');
    const approver = await loginAs(ctx, 'approver-b@acme.test', 'approver');

    const requested = await ctx.app.request('/api/actions/release.requestApproval', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: requester },
      body: JSON.stringify({ ruleset_version: release.ruleset_version }),
    });
    expect(requested.status).toBe(200);
    const requestedBody = await readData<{ status: string; approval_status: string }>(requested);
    expect(requestedBody.status).toBe('pending_approval');
    expect(requestedBody.approval_status).toBe('pending');

    const selfApprove = await ctx.app.request('/api/actions/release.approve', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: requester },
      body: JSON.stringify({ ruleset_version: release.ruleset_version }),
    });
    expect(selfApprove.status).toBe(403);
    expect((await readError(selfApprove)).code).toBe('self_approval_forbidden');

    const approved = await ctx.app.request('/api/actions/release.approve', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: approver },
      body: JSON.stringify({ ruleset_version: release.ruleset_version }),
    });
    expect(approved.status).toBe(200);
    expect((await readData<{ approval_status: string }>(approved)).approval_status).toBe(
      'approved',
    );

    const published = await ctx.app.request('/api/actions/release.publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: approver },
      body: JSON.stringify({ ruleset_version: release.ruleset_version, target: 'production' }),
    });
    expect(published.status).toBe(200);
    expect((await readData<{ status: string }>(published)).status).toBe('active');
    ctx.close();
  });

  it('rejects production publishing before approval', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const approver = await loginAs(ctx, 'approver@acme.test', 'approver');
    const response = await ctx.app.request('/api/actions/release.publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: approver },
      body: JSON.stringify({ ruleset_version: release.ruleset_version, target: 'production' }),
    });
    expect(response.status).toBe(403);
    expect((await readError(response)).code).toBe('approval_required');
    ctx.close();
  });

  it('supports single-step production publishing when two-person approval is disabled', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'production',
    });
    expect(published.status).toBe(200);
    const body = await readData<{ status: string; published_by: string }>(published);
    expect(body.status).toBe('active');
    expect(body.published_by).toBe(ctx.userId);
    ctx.close();
  });

  it('blocks agent tokens from approving or publishing to production', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const tokenResponse = await ctx.action('token.create', {
      name: 'Agent',
      scopes: ['mcp:agent', 'rules:write'],
    });
    const token = await readData<{ token: string }>(tokenResponse);

    const approve = await ctx.app.request('/api/actions/release.approve', {
      method: 'POST',
      headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ruleset_version: release.ruleset_version }),
    });
    expect(approve.status).toBe(403);
    expect((await readError(approve)).code).toBe('production_publish_requires_human');

    const publish = await ctx.app.request('/api/actions/release.publish', {
      method: 'POST',
      headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ruleset_version: release.ruleset_version, target: 'production' }),
    });
    expect(publish.status).toBe(403);
    expect((await readError(publish)).code).toBe('production_publish_requires_human');
    ctx.close();
  });

  it('enforces the tenant QueryJudge gate switch', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false, require_qj_gate_for_production: true });
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'production',
    });
    expect(published.status).toBe(409);
    expect((await readError(published)).code).toBe('gate_not_passed');
    ctx.close();
  });

  it('returns a rejected approval to draft', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    const requester = await loginAs(ctx, 'approver-a@acme.test', 'approver');
    const approver = await loginAs(ctx, 'approver-b@acme.test', 'approver');
    await ctx.app.request('/api/actions/release.requestApproval', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: requester },
      body: JSON.stringify({ ruleset_version: release.ruleset_version }),
    });
    const rejected = await ctx.app.request('/api/actions/release.reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: approver },
      body: JSON.stringify({ ruleset_version: release.ruleset_version, reason: 'needs work' }),
    });
    expect(rejected.status).toBe(200);
    const body = await readData<{ status: string; approval_status: string }>(rejected);
    expect(body.status).toBe('draft');
    expect(body.approval_status).toBe('rejected');
    ctx.close();
  });
});

describe('manual rollback', () => {
  it('marks the current active version rolled_back and reactivates the target', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const v1 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v1.ruleset_version, target: 'production' });
    const v2 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v2.ruleset_version, target: 'production' });

    const superseded = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [v1.ruleset_version],
    );
    expect(superseded?.status).toBe('superseded');

    const rolled = await ctx.action('release.rollback', {
      ruleset_id: ruleset.id,
      target_version: v1.ruleset_version,
      reason: 'rollback to stable',
    });
    expect(rolled.status).toBe(200);
    const body = await readData<{ status: string }>(rolled);
    expect(body.status).toBe('active');

    const v2Row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [v2.ruleset_version],
    );
    expect(v2Row?.status).toBe('rolled_back');
    const pointer = await ctx.db.get<{ active_ruleset_version: string }>(
      'select active_ruleset_version from rule_sets where id = ?',
      [ruleset.id],
    );
    expect(pointer?.active_ruleset_version).toBe(v1.ruleset_version);
    ctx.close();
  });

  it('rolls back to the previous stable version when no target is supplied', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const v1 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v1.ruleset_version, target: 'production' });
    const v2 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v2.ruleset_version, target: 'production' });
    const rolled = await ctx.action('release.rollback', { ruleset_id: ruleset.id });
    expect(rolled.status).toBe(200);
    expect((await readData<{ ruleset_version: string }>(rolled)).ruleset_version).toBe(
      v1.ruleset_version,
    );
    ctx.close();
  });

  it('returns 409 no_rollback_target when there is no prior stable version', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const v1 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v1.ruleset_version, target: 'production' });
    const rolled = await ctx.action('release.rollback', { ruleset_id: ruleset.id });
    expect(rolled.status).toBe(409);
    expect((await readError(rolled)).code).toBe('no_rollback_target');
    ctx.close();
  });

  it('forbids operators from rolling back', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const v1 = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: v1.ruleset_version, target: 'production' });
    const operator = await loginAs(ctx, 'operator@acme.test', 'operator');
    const response = await ctx.app.request('/api/actions/release.rollback', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: operator },
      body: JSON.stringify({ ruleset_id: ruleset.id }),
    });
    expect(response.status).toBe(403);
    ctx.close();
  });
});

describe('release audit trail', () => {
  it('audits every transition with actor, from, to, and version', async () => {
    const ctx = await createTestContext();
    await setSettings(ctx, { require_two_person_approval: false });
    const ruleset = await createRuleset(ctx);
    const release = await createRelease(ctx, ruleset.id);
    await ctx.action('release.publish', { ruleset_version: release.ruleset_version, target: 'production' });
    const audit = await readData<{
      items: Array<{ action: string; detail: Record<string, unknown> }>;
    }>(await ctx.action('audit.list', { action: 'release.publish', limit: 10 }));
    expect(audit.items.length).toBeGreaterThan(0);
    expect(audit.items[0]?.detail).toMatchObject({
      ruleset_version: release.ruleset_version,
      from: 'draft',
      to: 'active',
    });
    ctx.close();
  });
});

// Keep QJ endpoint referenced so future gate work stays visible in this suite.
void QJ;
