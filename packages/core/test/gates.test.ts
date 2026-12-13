import { describe, expect, it, vi } from 'vitest';
import { searchlabSignature } from '../src/signing.js';
import { createTestContext, readData, readError, type TestContext } from './helpers.js';

const QJ = 'https://queryjudge.test';
const SECRET = 'queryjudge-secret';

async function configureQueryJudge(ctx: TestContext) {
  const response = await ctx.action('link.create', {
    type: 'queryjudge',
    name: 'QueryJudge',
    endpoint: QJ,
    token: SECRET,
    config: { gate_project_id: 'proj_01' },
  });
  expect(response.status).toBe(201);
}

async function createRelease(ctx: TestContext) {
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
  );
  const release = await readData<{ ruleset_version: string }>(
    await ctx.action('release.create', { ruleset_id: ruleset.id }),
  );
  return release;
}

function gateResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function submitGate(ctx: TestContext, rulesetVersion: string, mode = 'fast_llm') {
  return ctx.action('release.submitGate', {
    ruleset_version: rulesetVersion,
    mode,
    baseline_round_id: 'rnd_base_01',
    queries: [
      {
        query: 'iphone16pro',
        role: 'target',
        baseline_items: [
          { rank: 1, item_id: 'sku_991', title: '手机壳', category: '配件', price: 29 },
        ],
        candidate_items: [
          { rank: 1, item_id: 'sku_16p', title: 'Apple iPhone 16 Pro 256G', category: '手机', price: 7999 },
        ],
      },
    ],
  });
}

describe('QueryJudge gate submission', () => {
  it('maps the frozen contract request and stores gate_run_id', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return gateResponse({ gate_run_id: 'gate_01', status: 'pending', mode: 'fast_llm' });
    });
    const ctx = await createTestContext({ fetchImpl });
    await configureQueryJudge(ctx);
    const release = await createRelease(ctx);

    const response = await submitGate(ctx, release.ruleset_version);
    expect(response.status).toBe(200);
    const body = await readData<{
      gate_run_id: string;
      gate_mode: string;
      gate_verdict: string | null;
      idempotency_key: string;
    }>(response);
    expect(body.gate_run_id).toBe('gate_01');
    expect(body.gate_mode).toBe('fast_llm');
    expect(body.gate_verdict).toBeNull();
    expect(body.idempotency_key).toMatch(/^rp-main-v1-gate-\d+$/);

    expect(calls[0]?.url).toBe(`${QJ}/v1/projects/proj_01/gates`);
    const sent = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({
      mode: 'fast_llm',
      baseline_round_id: 'rnd_base_01',
      source_ref: {
        system: 'rulepilot',
        ruleset_id: 'rs_main',
        ruleset_version: release.ruleset_version,
      },
      thresholds: {
        max_ndcg_drop: 0.01,
        max_single_query_drop: 0.15,
        max_zero_result_rate_increase: 0.005,
        min_improved_target_queries_ratio: 0.5,
      },
    });
    expect(String(sent.callback_url)).toContain('/v1/webhooks/queryjudge');
    const queries = sent.queries as Array<Record<string, unknown>>;
    expect(queries[0]).toMatchObject({
      query: 'iphone16pro',
      role: 'target',
      baseline_items: [{ rank: 1, product_id: 'sku_991', title: '手机壳', category: '配件', price: 29 }],
      candidate_items: [{ rank: 1, product_id: 'sku_16p' }],
    });
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe(
      `Bearer ${SECRET}`,
    );

    const row = await ctx.db.get<{ gate_run_id: string; gate_mode: string }>(
      'select gate_run_id, gate_mode from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row).toMatchObject({ gate_run_id: 'gate_01', gate_mode: 'fast_llm' });
    ctx.close();
  });

  it('submits hybrid_async gates with the contract mode', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return gateResponse({ gate_run_id: 'gate_hybrid', status: 'pending', mode: 'hybrid_async' });
    });
    const ctx = await createTestContext({ fetchImpl });
    await configureQueryJudge(ctx);
    const release = await createRelease(ctx);
    const response = await submitGate(ctx, release.ruleset_version, 'hybrid_async');
    expect(response.status).toBe(200);
    expect(bodies[0]?.mode).toBe('hybrid_async');
    expect((await readData<{ gate_mode: string }>(response)).gate_mode).toBe('hybrid_async');
    ctx.close();
  });

  it('returns 409 integration_not_configured without a QueryJudge link', async () => {
    const ctx = await createTestContext();
    const release = await createRelease(ctx);
    const response = await submitGate(ctx, release.ruleset_version);
    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('integration_not_configured');
    ctx.close();
  });

  it('surfaces llm_calibration_required as 409', async () => {
    const fetchImpl = vi.fn(async () =>
      gateResponse(
        { error: { code: 'llm_calibration_required', message: 'calibrate a model first' } },
        409,
      ),
    );
    const ctx = await createTestContext({ fetchImpl });
    await configureQueryJudge(ctx);
    const release = await createRelease(ctx);
    const response = await submitGate(ctx, release.ruleset_version);
    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('llm_calibration_required');
    ctx.close();
  });

  it('refreshes a gate from QueryJudge when the callback was missed', async () => {
    const fetchImpl = vi.fn(async () =>
      gateResponse({ gate_run_id: 'gate_01', status: 'pending', mode: 'fast_llm' }),
    );
    const ctx = await createTestContext({ fetchImpl });
    await configureQueryJudge(ctx);
    const release = await createRelease(ctx);
    await submitGate(ctx, release.ruleset_version);

    fetchImpl.mockImplementation(async () =>
      gateResponse({
        gate_run_id: 'gate_01',
        round_id: 'rnd_gate_01',
        status: 'completed',
        mode: 'fast_llm',
        verdict: 'pass',
        metrics: { candidate_ndcg: 0.758, baseline_ndcg: 0.712 },
        failed_checks: [],
        regressed_queries: [],
      }),
    );
    const refreshed = await ctx.action('release.refreshGate', {
      ruleset_version: release.ruleset_version,
    });
    expect(refreshed.status).toBe(200);
    const body = await readData<{ gate_verdict: string; gate_result: { metrics: unknown } }>(
      refreshed,
    );
    expect(body.gate_verdict).toBe('pass');
    expect(body.gate_result.metrics).toMatchObject({ candidate_ndcg: 0.758 });
    ctx.close();
  });
});

describe('QueryJudge gate completion webhook', () => {
  it('accepts standard and compatible headers, updates the release, and ignores duplicates', async () => {
    const fetchImpl = vi.fn(async () =>
      gateResponse({ gate_run_id: 'gate_01', status: 'pending', mode: 'fast_llm' }),
    );
    const ctx = await createTestContext({ fetchImpl });
    await configureQueryJudge(ctx);
    const release = await createRelease(ctx);
    await submitGate(ctx, release.ruleset_version);

    const payload = JSON.stringify({
      event: 'gate.completed',
      gate_run_id: 'gate_01',
      round_id: 'rnd_gate_01',
      status: 'completed',
      mode: 'fast_llm',
      verdict: 'pass',
      source_ref: {
        system: 'rulepilot',
        ruleset_id: 'rs_main',
        ruleset_version: release.ruleset_version,
      },
      metrics: { k: 10, candidate_ndcg: 0.758, baseline_ndcg: 0.712 },
      failed_checks: [],
      regressed_queries: [],
      completed_at: '2026-12-13T06:05:00.000Z',
    });

    const deliveryId = 'qj-delivery-1';
    const response = await ctx.app.request('/v1/webhooks/queryjudge', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-qj-signature': searchlabSignature(SECRET, payload),
        'x-qj-delivery-id': deliveryId,
      },
      body: payload,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { duplicate?: boolean } };
    expect(body.data.duplicate).toBeUndefined();

    const row = await ctx.db.get<{ gate_verdict: string; gate_result_json: string }>(
      'select gate_verdict, gate_result_json from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.gate_verdict).toBe('pass');
    expect(JSON.parse(row!.gate_result_json).metrics).toMatchObject({ candidate_ndcg: 0.758 });

    const duplicate = await ctx.app.request('/v1/webhooks/queryjudge', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': searchlabSignature(SECRET, payload),
        'x-searchlab-delivery-id': deliveryId,
      },
      body: payload,
    });
    expect(duplicate.status).toBe(200);
    expect(((await duplicate.json()) as { data: { duplicate: boolean } }).data.duplicate).toBe(true);

    const deliveries = await ctx.db.all<{ delivery_id: string; status: string }>(
      'select delivery_id, status from webhook_deliveries where source = ?',
      ['queryjudge'],
    );
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.status).toBe('processed');
    ctx.close();
  });

  it('rejects invalid signatures with 401 invalid_signature', async () => {
    const ctx = await createTestContext();
    await configureQueryJudge(ctx);
    const payload = JSON.stringify({ event: 'gate.completed', gate_run_id: 'gate_01' });
    const response = await ctx.app.request('/v1/webhooks/queryjudge', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': 'sha256=deadbeef',
        'x-searchlab-delivery-id': 'qj-bad',
      },
      body: payload,
    });
    expect(response.status).toBe(401);
    expect((await readError(response)).code).toBe('invalid_signature');
    ctx.close();
  });
});
