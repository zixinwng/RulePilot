import { describe, expect, it } from 'vitest';
import type { AiProvider } from '../src/ai/provider.js';
import { searchlabSignature } from '../src/signing.js';
import { createTestContext, readData, readError } from './helpers.js';

function providerWith(rules: unknown[]): AiProvider {
  return {
    name: 'workers_ai',
    model: 'stub-model',
    async generateStructured<T>(request: { schema: { parse: (value: unknown) => T } }) {
      return { data: request.schema.parse({ rules }), latencyMs: 2 };
    },
  };
}

const synonymRule = {
  type: 'synonym',
  confidence: 0.9,
  reason: 'iphone16pro 与 苹果16 pro 双向扩展可提升召回。',
  match: { mode: 'exact', pattern: 'iphone16pro' },
  priority: 100,
  payload: { direction: 'two_way', terms: ['iphone16pro', '苹果16 pro'] },
};

async function setup(ctx: Awaited<ReturnType<typeof createTestContext>>) {
  const connector = await readData<{ id: string }>(
    await ctx.action('connector.create', { name: 'Demo', type: 'demo' }),
  );
  return readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main', connector_id: connector.id }),
  );
}

describe('autopilot pipeline', () => {
  it('runs generation, validation, batch preview, adoption, gate and demo experiment', async () => {
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      demo: { enabled: true },
    });
    const ruleset = await setup(ctx);
    const started = await ctx.action('autopilot.start', {
      ruleset_id: ruleset.id,
      source: { type: 'query', query: 'iphone16pro' },
      queries: ['iphone16pro', '苹果16 pro'],
    });
    expect(started.status).toBe(200);
    const startBody = await readData<{
      run: { run_id: string; status: string; steps: Array<{ name: string; status: string }> };
      suggestion: { suggestion_id: string };
      preview: { query_count: number };
    }>(started);
    expect(startBody.run.status).toBe('awaiting_adoption');
    expect(startBody.preview.query_count).toBe(2);
    expect(startBody.suggestion.suggestion_id).toMatch(/^ais_/);

    const continued = await ctx.action('autopilot.continue', {
      run_id: startBody.run.run_id,
      gate_mode: 'fast_llm',
    });
    expect(continued.status).toBe(200);
    const detail = await readData<{
      run: {
        status: string;
        ruleset_version: string;
        experiment_id: string;
        steps: Array<{ name: string; status: string; output_ref: string | null }>;
      };
    }>(continued);
    expect(detail.run.status).toBe('completed');
    expect(detail.run.ruleset_version).toMatch(/^rp-main-v\d+$/);
    expect(detail.run.experiment_id).toMatch(/^exp_demo_\d+$/);
    expect(detail.run.steps.find((step) => step.name === 'gate')?.status).toBe('succeeded');
    expect(detail.run.steps.find((step) => step.name === 'experiment')?.output_ref).toBe(
      detail.run.experiment_id,
    );

    const release = await ctx.db.get<{ status: string; linked_experiment_id: string }>(
      'select status, linked_experiment_id from ruleset_releases where ruleset_version = ?',
      [detail.run.ruleset_version],
    );
    expect(release).toMatchObject({
      status: 'published_experiment',
      linked_experiment_id: detail.run.experiment_id,
    });
    ctx.close();
  });

  it('returns the existing active run for a duplicate start', async () => {
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      demo: { enabled: true },
    });
    const ruleset = await setup(ctx);
    const input = {
      ruleset_id: ruleset.id,
      source: { type: 'query', query: 'iphone16pro' } as const,
      queries: ['iphone16pro'],
    };
    const first = await readData<{ run: { run_id: string } }>(
      await ctx.action('autopilot.start', input),
    );
    const second = await readData<{ run: { run_id: string }; duplicate: boolean }>(
      await ctx.action('autopilot.start', input),
    );
    expect(second.duplicate).toBe(true);
    expect(second.run.run_id).toBe(first.run.run_id);
    ctx.close();
  });

  it('stops at validation_failed on blocking candidate conflicts', async () => {
    const ctx = await createTestContext({
      ai: {
        providerImpl: providerWith([
          synonymRule,
          { ...synonymRule, type: 'rewrite', payload: { target_query: 'apple 16 pro' } },
          { ...synonymRule, type: 'rewrite', payload: { target_query: 'apple phone' } },
        ]),
      },
      demo: { enabled: true },
    });
    const ruleset = await setup(ctx);
    const body = await readData<{ run: { status: string; error: { code: string } } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    expect(body.run.status).toBe('validation_failed');
    expect(body.run.error.code).toBe('conflict_blocking');
    ctx.close();
  });

  it('stops at preview_failed when every preview query fails', async () => {
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      fetchImpl: async () => new Response('boom', { status: 500 }),
    });
    const connector = await readData<{ id: string }>(
      await ctx.action('connector.create', {
        name: 'Broken',
        type: 'rest_json',
        endpoint: 'https://broken.test/search',
        config: { method: 'GET' },
      }),
    );
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', {
        slug: 'main',
        name: 'Main',
        connector_id: connector.id,
      }),
    );
    const body = await readData<{ run: { status: string; error: { code: string } } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro', 'airpods'],
      }),
    );
    expect(body.run.status).toBe('preview_failed');
    expect(body.run.error.code).toBe('upstream_error');
    ctx.close();
  });

  it('marks generation_failed when no LLM is configured', async () => {
    const ctx = await createTestContext();
    const ruleset = await setup(ctx);
    const body = await readData<{ run: { status: string; error: { code: string } } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    expect(body.run.status).toBe('generation_failed');
    expect(body.run.error.code).toBe('ai_not_configured');
    ctx.close();
  });

  it('rejects production targets and lets an operator cancel an awaiting run', async () => {
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      demo: { enabled: true },
    });
    const ruleset = await setup(ctx);
    const production = await ctx.action('autopilot.start', {
      ruleset_id: ruleset.id,
      source: { type: 'query', query: 'iphone16pro' },
      target: 'production',
    });
    expect(production.status).toBe(403);
    expect((await readError(production)).code).toBe('production_publish_requires_human');

    const started = await readData<{ run: { run_id: string; status: string } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    expect(started.run.status).toBe('awaiting_adoption');
    const cancelled = await readData<{ status: string }>(
      await ctx.action('autopilot.cancel', { run_id: started.run.run_id }),
    );
    expect(cancelled.status).toBe('cancelled');
    ctx.close();
  });

  it('resumes from a QueryJudge gate.completed callback and creates the experiment', async () => {
    const QJ_SECRET = 'queryjudge-secret';
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      fetchImpl: async (url) => {
        if (String(url).includes('/gates')) {
          return new Response(JSON.stringify({ gate_run_id: 'gate_async_1', status: 'pending' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      },
    });
    await ctx.action('link.create', {
      type: 'queryjudge',
      name: 'QueryJudge',
      endpoint: 'https://queryjudge.test',
      token: QJ_SECRET,
      config: { gate_project_id: 'proj_01' },
    });
    await ctx.action('link.create', {
      type: 'trafficlab',
      name: 'TrafficLab',
      endpoint: 'https://trafficlab.test',
      token: 'trafficlab-secret',
    });
    const ruleset = await setup(ctx);
    const started = await readData<{ run: { run_id: string } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    const waiting = await readData<{ run: { status: string; gate_run_id: string } }>(
      await ctx.action('autopilot.continue', { run_id: started.run.run_id }),
    );
    expect(waiting.run.status).toBe('waiting_gate');
    expect(waiting.run.gate_run_id).toBe('gate_async_1');

    const payload = JSON.stringify({
      event: 'gate.completed',
      gate_run_id: 'gate_async_1',
      round_id: 'rnd_01',
      status: 'completed',
      mode: 'fast_llm',
      verdict: 'pass',
      metrics: { candidate_ndcg: 0.8, baseline_ndcg: 0.7 },
      failed_checks: [],
      regressed_queries: [],
    });
    const webhook = await ctx.app.request('/v1/webhooks/queryjudge', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': searchlabSignature(QJ_SECRET, payload),
        'x-searchlab-delivery-id': 'qj-gate-1',
      },
      body: payload,
    });
    expect(webhook.status).toBe(200);
    const run = await readData<{ autopilot: { status: string } }>(webhook);
    expect(run.autopilot.status).toBe('completed');
    const row = await ctx.db.get<{ status: string; experiment_id: string }>(
      'select status, experiment_id from autopilot_runs where id = ?',
      [started.run.run_id],
    );
    expect(row?.status).toBe('completed');
    expect(row?.experiment_id).toBe('exp_101');
    ctx.close();
  });

  it('retries a failed experiment without regenerating rules or creating another version', async () => {
    let experimentOk = false;
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      trafficLabExperimentResponse: null,
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.includes('/gates')) {
          return new Response(
            JSON.stringify({ gate_run_id: 'gate_retry_1', verdict: 'pass' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (target.includes('/v1/experiments')) {
          if (!experimentOk) {
            return new Response(JSON.stringify({ error: { code: 'down' } }), { status: 503 });
          }
          return new Response(JSON.stringify({ experiment_id: 'exp_retry_2' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      },
    });
    await ctx.action('link.create', {
      type: 'queryjudge',
      name: 'QueryJudge',
      endpoint: 'https://queryjudge.test',
      token: 'queryjudge-secret',
      config: { gate_project_id: 'proj_01' },
    });
    await ctx.action('link.create', {
      type: 'trafficlab',
      name: 'TrafficLab',
      endpoint: 'https://trafficlab.test',
      token: 'trafficlab-secret',
    });
    const ruleset = await setup(ctx);
    const started = await readData<{ run: { run_id: string } }>(
      await ctx.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    const failed = await readData<{
      run: { status: string; ruleset_version: string; error: { code: string } };
    }>(await ctx.action('autopilot.continue', { run_id: started.run.run_id }));
    expect(failed.run.status).toBe('experiment_failed');
    expect(failed.run.error.code).toBe('upstream_error');
    expect(failed.run.ruleset_version).toBeTruthy();

    experimentOk = true;
    const retried = await readData<{
      run: { status: string; ruleset_version: string; experiment_id: string };
    }>(await ctx.action('autopilot.retry', { run_id: started.run.run_id }));
    expect(retried.run.status).toBe('completed');
    expect(retried.run.ruleset_version).toBe(failed.run.ruleset_version);
    expect(retried.run.experiment_id).toBe('exp_retry_2');
    const versions = await ctx.db.all<{ ruleset_version: string }>(
      'select ruleset_version from ruleset_releases where tenant_id = ?',
      [ctx.tenantId],
    );
    expect(versions).toHaveLength(1);
    ctx.close();
  });

  it('lets a rules:write agent token start a run without allowing production', async () => {
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      demo: { enabled: true },
    });
    const ruleset = await setup(ctx);
    const token = await readData<{ token: string }>(
      await ctx.action('token.create', { name: 'Agent', scopes: ['rules:write'] }),
    );
    const response = await ctx.app.request('/api/actions/autopilot.start', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    });
    expect(response.status).toBe(200);
    expect((await readData<{ run: { status: string } }>(response)).run.status).toBe(
      'awaiting_adoption',
    );
    ctx.close();
  });

  it('isolates runs across tenants', async () => {
    const first = await createTestContext({
      ai: { providerImpl: providerWith([synonymRule]) },
      demo: { enabled: true },
    });
    const ruleset = await setup(first);
    const started = await readData<{ run: { run_id: string } }>(
      await first.action('autopilot.start', {
        ruleset_id: ruleset.id,
        source: { type: 'query', query: 'iphone16pro' },
        queries: ['iphone16pro'],
      }),
    );
    const second = await createTestContext({ slug: 'other', email: 'admin@other.test' });
    const response = await second.action('autopilot.get', { run_id: started.run.run_id });
    expect(response.status).toBe(404);
    first.close();
    second.close();
  });
});
