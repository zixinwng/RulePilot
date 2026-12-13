import { describe, expect, it, vi } from 'vitest';
import { searchlabSignature } from '../src/signing.js';
import { createTestContext, readData, readError, type TestContext } from './helpers.js';

const TRAFFICLAB = 'https://trafficlab.test';
const CASELOOP = 'https://caseloop.test';
const TL_SECRET = 'trafficlab-secret';
const CL_SECRET = 'caseloop-secret';

async function configureTrafficLab(ctx: TestContext, config: Record<string, unknown> = {}) {
  const response = await ctx.action('link.create', {
    type: 'trafficlab',
    name: 'TrafficLab',
    endpoint: TRAFFICLAB,
    token: TL_SECRET,
    config,
  });
  expect(response.status).toBe(201);
}

async function configureCaseLoop(ctx: TestContext) {
  const response = await ctx.action('link.create', {
    type: 'caseloop',
    name: 'CaseLoop',
    endpoint: CASELOOP,
    token: CL_SECRET,
  });
  expect(response.status).toBe(201);
}

async function setTwoPerson(ctx: TestContext, enabled: boolean) {
  const row = await ctx.db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [ctx.tenantId],
  );
  const settings = JSON.parse(row!.settings_json) as Record<string, unknown>;
  await ctx.db.run('update tenants set settings_json = ? where id = ?', [
    JSON.stringify({ ...settings, require_two_person_approval: enabled }),
    ctx.tenantId,
  ]);
}

async function createRelease(ctx: TestContext) {
  let ruleset = await ctx.db.get<{ id: string }>(
    'select id from rule_sets where tenant_id = ? and slug = ?',
    [ctx.tenantId, 'main'],
  );
  if (!ruleset) {
    ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
  }
  return readData<{ ruleset_version: string }>(
    await ctx.action('release.create', { ruleset_id: ruleset.id }),
  );
}

async function publishProduction(ctx: TestContext, version: string) {
  const response = await ctx.action('release.publish', {
    ruleset_version: version,
    target: 'production',
  });
  expect(response.status).toBe(200);
  return readData<{ status: string }>(response);
}

async function publishExperiment(ctx: TestContext, version: string) {
  const response = await ctx.action('release.publish', {
    ruleset_version: version,
    target: 'trafficlab',
  });
  expect(response.status).toBe(200);
  return readData<{ status: string }>(response);
}

function conclusion(overrides: Record<string, unknown>) {
  return {
    event: 'experiment.concluded',
    experiment_id: 'exp_101',
    experiment_name: 'Synonym v13',
    status: 'concluded',
    decision: 'rollout',
    variant_key: 'treatment_a',
    ruleset_version: 'rp-main-v1',
    reason: 'CTR +3.2%',
    config_version: 4,
    human_confirmed: true,
    concluded_at: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}

async function postTrafficLab(
  ctx: TestContext,
  body: Record<string, unknown>,
  options: { signature?: string; deliveryId?: string; event?: string } = {},
) {
  const raw = JSON.stringify(body);
  return ctx.app.request('/v1/webhooks/trafficlab', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-trafficlab-signature': options.signature ?? searchlabSignature(TL_SECRET, raw),
      'x-trafficlab-delivery-id': options.deliveryId ?? 'tl-delivery-1',
      'x-trafficlab-event': options.event ?? 'experiment.concluded',
    },
    body: raw,
  });
}

describe('TrafficLab conclusion webhook', () => {
  it('promotes a published experiment to active on rollout and supersedes the previous active version', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    await configureTrafficLab(ctx);
    const v1 = await createRelease(ctx);
    await publishProduction(ctx, v1.ruleset_version);
    const v2 = await createRelease(ctx);
    await publishExperiment(ctx, v2.ruleset_version);

    const response = await postTrafficLab(ctx, conclusion({ ruleset_version: v2.ruleset_version }));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { status: string } }).data.status).toBe('active');

    const rows = await ctx.db.all<{ ruleset_version: string; status: string }>(
      'select ruleset_version, status from ruleset_releases order by seq asc',
    );
    expect(rows).toEqual([
      { ruleset_version: v1.ruleset_version, status: 'superseded' },
      { ruleset_version: v2.ruleset_version, status: 'active' },
    ]);
    const pointer = await ctx.db.get<{ active_ruleset_version: string }>(
      "select active_ruleset_version from rule_sets where slug = 'main'",
    );
    expect(pointer?.active_ruleset_version).toBe(v2.ruleset_version);
    ctx.close();
  });

  it('marks a rollback and reactivates the previous stable version', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    await configureTrafficLab(ctx);
    const v1 = await createRelease(ctx);
    await publishProduction(ctx, v1.ruleset_version);
    const v2 = await createRelease(ctx);
    await publishProduction(ctx, v2.ruleset_version);

    const response = await postTrafficLab(
      ctx,
      conclusion({ decision: 'rollback', ruleset_version: v2.ruleset_version }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { status: string } }).data.status).toBe(
      'rolled_back',
    );
    const v1Row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [v1.ruleset_version],
    );
    expect(v1Row?.status).toBe('active');
    const pointer = await ctx.db.get<{ active_ruleset_version: string }>(
      "select active_ruleset_version from rule_sets where slug = 'main'",
    );
    expect(pointer?.active_ruleset_version).toBe(v1.ruleset_version);
    ctx.close();
  });

  it('ignores conclusions without human confirmation', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const release = await createRelease(ctx);
    await publishExperiment(ctx, release.ruleset_version);

    const response = await postTrafficLab(
      ctx,
      conclusion({ ruleset_version: release.ruleset_version, human_confirmed: false }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { ignored: boolean } }).data.ignored).toBe(true);
    const row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.status).toBe('published_experiment');
    ctx.close();
  });

  it('records non-terminal decisions without changing status, even with all_decisions', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx, { all_decisions: true });
    const release = await createRelease(ctx);
    await publishExperiment(ctx, release.ruleset_version);

    const response = await postTrafficLab(
      ctx,
      conclusion({ decision: 'extend', ruleset_version: release.ruleset_version }),
      { deliveryId: 'tl-extend-1' },
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { ignored: boolean } }).data.ignored).toBe(true);
    const row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.status).toBe('published_experiment');
    const audit = await ctx.db.get<{ id: string }>(
      "select id from audit_logs where action = 'webhook.trafficlab_non_terminal'",
    );
    expect(audit).toBeTruthy();
    ctx.close();
  });

  it('ignores unknown ruleset versions with 200 and audits a warning', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const response = await postTrafficLab(ctx, conclusion({ ruleset_version: 'rp-main-v99' }));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { ignored: boolean } }).data.ignored).toBe(true);
    const delivery = await ctx.db.get<{ status: string }>(
      'select status from webhook_deliveries where delivery_id = ?',
      ['tl-delivery-1'],
    );
    expect(delivery?.status).toBe('ignored');
    ctx.close();
  });

  it('rolls back a published experiment and accepts the standard signature headers', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const release = await createRelease(ctx);
    await publishExperiment(ctx, release.ruleset_version);
    const raw = JSON.stringify(
      conclusion({ decision: 'rollback', ruleset_version: release.ruleset_version }),
    );
    const response = await ctx.app.request('/v1/webhooks/trafficlab', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': searchlabSignature(TL_SECRET, raw),
        'x-searchlab-delivery-id': 'tl-standard-1',
        'x-searchlab-event': 'experiment.concluded',
      },
      body: raw,
    });
    expect(response.status).toBe(200);
    const row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.status).toBe('rolled_back');
    const pointer = await ctx.db.get<{ active_ruleset_version: string | null }>(
      "select active_ruleset_version from rule_sets where slug = 'main'",
    );
    expect(pointer?.active_ruleset_version).toBeNull();
    ctx.close();
  });

  it('is idempotent on duplicate delivery ids', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const release = await createRelease(ctx);
    await publishExperiment(ctx, release.ruleset_version);
    const body = conclusion({ ruleset_version: release.ruleset_version });

    expect((await postTrafficLab(ctx, body)).status).toBe(200);
    const duplicate = await postTrafficLab(ctx, body);
    expect(duplicate.status).toBe(200);
    expect(((await duplicate.json()) as { data: { duplicate: boolean } }).data.duplicate).toBe(true);
    const deliveries = await ctx.db.all<{ id: string }>(
      'select id from webhook_deliveries where source = ?',
      ['trafficlab'],
    );
    expect(deliveries).toHaveLength(1);
    ctx.close();
  });

  it('rejects invalid signatures and does not change state', async () => {
    const ctx = await createTestContext();
    await configureTrafficLab(ctx);
    const release = await createRelease(ctx);
    await publishExperiment(ctx, release.ruleset_version);
    const response = await postTrafficLab(
      ctx,
      conclusion({ ruleset_version: release.ruleset_version }),
      { signature: 'sha256=deadbeef' },
    );
    expect(response.status).toBe(401);
    expect((await readError(response)).code).toBe('invalid_signature');
    const row = await ctx.db.get<{ status: string }>(
      'select status from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.status).toBe('published_experiment');
    ctx.close();
  });
});

describe('CaseLoop integration', () => {
  it('proxies cluster listing and detail with pagination defaults', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      const body = String(url).includes('/v1/clusters/clu_01')
        ? { data: { cluster_id: 'clu_01', title: 'Synonym gap', status: 'attributed' } }
        : { data: { items: [{ cluster_id: 'clu_01' }], total: 1, limit: 20, offset: 0 } };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const ctx = await createTestContext({ fetchImpl });
    await configureCaseLoop(ctx);

    const list = await ctx.action('caseloop.listClusters', {});
    expect(list.status).toBe(200);
    expect(await readData<{ items: unknown[]; total: number }>(list)).toMatchObject({
      items: [{ cluster_id: 'clu_01' }],
      total: 1,
    });
    expect(calls[0]).toBe(
      `${CASELOOP}/v1/clusters?status=open%2Cattributed&sort=affected_pv_desc&limit=20&offset=0`,
    );

    const detail = await ctx.action('caseloop.getCluster', { cluster_id: 'clu_01' });
    expect(detail.status).toBe(200);
    expect(await readData<{ cluster_id: string; title: string }>(detail)).toMatchObject({
      cluster_id: 'clu_01',
      title: 'Synonym gap',
    });
    ctx.close();
  });

  it('returns 409 integration_not_configured without a CaseLoop link', async () => {
    const ctx = await createTestContext();
    const list = await ctx.action('caseloop.listClusters', {});
    expect(list.status).toBe(409);
    expect((await readError(list)).code).toBe('integration_not_configured');
    const detail = await ctx.action('caseloop.getCluster', { cluster_id: 'clu_01' });
    expect(detail.status).toBe(409);
    ctx.close();
  });

  it('sends signed ruleset.published notifications with cluster provenance', async () => {
    const outbound: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      outbound.push({
        url: String(url),
        body: String(init?.body ?? ''),
        headers: init?.headers as Record<string, string>,
      });
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const ctx = await createTestContext({ fetchImpl });
    await configureTrafficLab(ctx);
    await configureCaseLoop(ctx);
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    await ctx.action('rule.create', {
      ruleset_id: ruleset.id,
      type: 'pin',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      payload: { pins: [{ item_id: 'sku_1', position: 1 }] },
      source_cluster_id: 'clu_01',
      source_case_id: 'cas_01',
    });
    const release = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );

    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(published.status).toBe(200);

    expect(outbound).toHaveLength(1);
    expect(outbound[0]?.url).toBe(`${CASELOOP}/v1/webhooks/rulepilot`);
    const payload = JSON.parse(outbound[0]!.body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      event: 'ruleset.published',
      ruleset_id: 'rs_main',
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
      cluster_ids: ['clu_01'],
      case_ids: ['cas_01'],
    });
    expect(payload.published_at).toBeTruthy();
    expect(outbound[0]?.headers['x-searchlab-signature']).toBe(
      searchlabSignature(CL_SECRET, outbound[0]!.body),
    );
    expect(outbound[0]?.headers['x-searchlab-delivery-id']).toMatch(/^whd_/);

    const delivery = await ctx.db.get<{ status: string; direction: string }>(
      "select status, direction from webhook_deliveries where source = 'caseloop'",
    );
    expect(delivery).toMatchObject({ status: 'sent', direction: 'outbound' });
    ctx.close();
  });

  it('sends ruleset.rolled_back notifications', async () => {
    const outbound: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      outbound.push(String(init?.body ?? ''));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const ctx = await createTestContext({ fetchImpl });
    await setTwoPerson(ctx, false);
    await configureCaseLoop(ctx);
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    const v1 = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );
    await publishProduction(ctx, v1.ruleset_version);
    const v2 = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );
    await publishProduction(ctx, v2.ruleset_version);
    outbound.length = 0;

    const rolled = await ctx.action('release.rollback', {
      ruleset_id: ruleset.id,
      target_version: v1.ruleset_version,
    });
    expect(rolled.status).toBe(200);
    const payloads = outbound.map((body) => JSON.parse(body) as Record<string, unknown>);
    expect(payloads.some((payload) => payload.event === 'ruleset.rolled_back')).toBe(true);
    ctx.close();
  });

  it('keeps the release committed when the outbound notification fails', async () => {
    const fetchImpl = vi.fn(async () => new Response('boom', { status: 500 }));
    const ctx = await createTestContext({ fetchImpl });
    await configureTrafficLab(ctx);
    await configureCaseLoop(ctx);
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    const release = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );
    const published = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(published.status).toBe(200);
    expect((await readData<{ status: string }>(published)).status).toBe('published_experiment');
    const delivery = await ctx.db.get<{ status: string; last_error: string }>(
      "select status, last_error from webhook_deliveries where source = 'caseloop'",
    );
    expect(delivery?.status).toBe('failed');
    expect(delivery?.last_error).toBeTruthy();
    ctx.close();
  });
});
