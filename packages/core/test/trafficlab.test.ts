import { describe, expect, it, vi } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

const TRAFFICLAB = 'https://trafficlab.test';
const SECRET = 'trafficlab-secret';

async function setup(ctx: Awaited<ReturnType<typeof createTestContext>>) {
  await ctx.action('link.create', {
    type: 'trafficlab',
    name: 'TrafficLab',
    endpoint: TRAFFICLAB,
    token: SECRET,
  });
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
  );
  const release = await readData<{ ruleset_version: string }>(
    await ctx.action('release.create', { ruleset_id: ruleset.id }),
  );
  return release;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('TrafficLab experiment creation', () => {
  it('creates the real experiment before moving the release to published_experiment', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const ctx = await createTestContext({
      trafficLabExperimentResponse: null,
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init });
        return jsonResponse({ experiment_id: 'exp_live_9', status: 'running' });
      },
    });
    const release = await setup(ctx);
    const response = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(response.status).toBe(200);
    const body = await readData<{ linked_experiment_id: string; status: string }>(response);
    expect(body.status).toBe('published_experiment');
    expect(body.linked_experiment_id).toBe('exp_live_9');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${TRAFFICLAB}/v1/experiments`);
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(headers['idempotency-key']).toBe(`${release.ruleset_version}-publish-${release.ruleset_version}`);
    const sent = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({
      ruleset_id: 'rs_main',
      ruleset_version: release.ruleset_version,
      variants: [
        {
          variant_key: 'treatment_a',
          traffic_percentage: 10,
          ruleset_version: release.ruleset_version,
        },
      ],
      metrics: ['ndcg@10', 'zero_result_rate'],
      source_ref: { system: 'rulepilot' },
    });
    ctx.close();
  });

  it('retries a 5xx once idempotently', async () => {
    let calls = 0;
    const keys: string[] = [];
    const ctx = await createTestContext({
      trafficLabExperimentResponse: null,
      fetchImpl: async (_url, init) => {
        calls += 1;
        keys.push(String((init?.headers as Record<string, string>)['idempotency-key']));
        if (calls === 1) return jsonResponse({ error: { code: 'busy' } }, 503);
        return jsonResponse({ experiment_id: 'exp_retry' });
      },
    });
    const release = await setup(ctx);
    const response = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(response.status).toBe(200);
    expect(calls).toBe(2);
    expect(new Set(keys).size).toBe(1);
    ctx.close();
  });

  it('does not trust a success response without experiment_id', async () => {
    const ctx = await createTestContext({ trafficLabExperimentResponse: {} });
    const release = await setup(ctx);
    const response = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(response.status).toBe(502);
    expect((await readError(response)).code).toBe('upstream_error');
    const row = await ctx.db.get<{ status: string; linked_experiment_id: string | null }>(
      'select status, linked_experiment_id from ruleset_releases where ruleset_version = ?',
      [release.ruleset_version],
    );
    expect(row?.status).toBe('draft');
    expect(row?.linked_experiment_id).toBeNull();
    ctx.close();
  });

  it('maps 4xx errors without retrying', async () => {
    let calls = 0;
    const ctx = await createTestContext({
      trafficLabExperimentResponse: null,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: { code: 'experiment_name_taken', message: 'taken' } }, 409);
      },
    });
    const release = await setup(ctx);
    const response = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('experiment_name_taken');
    expect(calls).toBe(1);
    ctx.close();
  });

  it('returns integration_not_configured when no TrafficLab link exists', async () => {
    const ctx = await createTestContext({ trafficLabExperimentResponse: null });
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    const release = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );
    const response = await ctx.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target: 'trafficlab',
    });
    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('integration_not_configured');
    ctx.close();
  });
});
