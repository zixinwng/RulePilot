import { describe, expect, it, vi } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

async function setupDemo(ctx: Awaited<ReturnType<typeof createTestContext>>) {
  const connector = await readData<{ id: string }>(
    await ctx.action('connector.create', { name: 'Demo', type: 'demo' }),
  );
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main', connector_id: connector.id }),
  );
  return { connectorId: connector.id, rulesetId: ruleset.id };
}

describe('workbench.batchPreview', () => {
  it('returns per-query diffs plus an aggregate summary and deduplicates queries', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    await ctx.action('rule.create', {
      ruleset_id: rulesetId,
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      payload: { target_query: '苹果16 pro' },
    });

    const response = await ctx.action('workbench.batchPreview', {
      ruleset_id: rulesetId,
      queries: ['iphone16pro', 'iphone16pro', '蓝牙耳机', 'iphone 16'],
      top_k: 5,
    });
    expect(response.status).toBe(200);
    const body = await readData<{
      query_count: number;
      duplicate_count: number;
      simulated_mode: string;
      summary: {
        improved_queries: number;
        regressed_queries: number;
        unchanged_queries: number;
        zero_result_queries: number;
        avg_latency_ms: number;
      };
      items: Array<{ query: string; diff: Record<string, unknown>; conflicts: unknown }>;
      failures: unknown[];
    }>(response);
    expect(body.query_count).toBe(3);
    expect(body.duplicate_count).toBe(1);
    expect(body.items).toHaveLength(3);
    expect(body.items.map((item) => item.query)).toEqual(['iphone16pro', '蓝牙耳机', 'iphone 16']);
    for (const item of body.items) {
      expect(item.diff).toMatchObject({
        promoted: expect.any(Array),
        demoted: expect.any(Array),
        blocked: expect.any(Array),
        added: expect.any(Array),
        removed: expect.any(Array),
      });
    }
    expect(body.summary.improved_queries + body.summary.regressed_queries + body.summary.unchanged_queries).toBe(3);
    expect(body.summary.avg_latency_ms).toBeGreaterThanOrEqual(0);
    expect(['connector_query', 'local_rerank']).toContain(body.simulated_mode);
    ctx.close();
  });

  it('rejects more than twenty queries and empty lists with a field error', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    const tooMany = await ctx.action('workbench.batchPreview', {
      ruleset_id: rulesetId,
      queries: Array.from({ length: 21 }, (_, index) => `q${index}`),
    });
    expect(tooMany.status).toBe(400);
    expect((await readError(tooMany)).code).toBe('invalid_params');

    const blank = await ctx.action('workbench.batchPreview', {
      ruleset_id: rulesetId,
      queries: ['   '],
    });
    expect(blank.status).toBe(400);
    ctx.close();
  });

  it('keeps successful items and reports failures when one query fails', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('q=bad')) return new Response('boom', { status: 500 });
      return new Response(
        JSON.stringify({
          total: 1,
          items: [
            {
              item_id: 'sku_16p',
              title: 'Apple iPhone 16 Pro',
              score: 3,
              rank: 1,
              category: '手机',
              brand: 'Apple',
              shop_id: 'shop_official',
              price: 7999,
              image_url: 'https://demo.test/16p.png',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const ctx = await createTestContext({ fetchImpl });
    const connector = await readData<{ id: string }>(
      await ctx.action('connector.create', {
        name: 'Vendor',
        type: 'rest_json',
        endpoint: 'https://vendor.test/search',
        config: { method: 'GET' },
      }),
    );
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main', connector_id: connector.id }),
    );
    const body = await readData<{
      items: unknown[];
      failures: Array<{ query: string; error: { code: string } }>;
    }>(
      await ctx.action('workbench.batchPreview', {
        ruleset_id: ruleset.id,
        queries: ['iphone', 'bad', 'airpods'],
      }),
    );
    expect(body.items).toHaveLength(2);
    expect(body.failures).toHaveLength(1);
    expect(body.failures[0]).toMatchObject({ query: 'bad', error: { code: 'upstream_error' } });
    ctx.close();
  });

  it('fails the whole request only when every query fails', async () => {
    const ctx = await createTestContext({
      fetchImpl: async () => new Response('boom', { status: 500 }),
    });
    const connector = await readData<{ id: string }>(
      await ctx.action('connector.create', {
        name: 'Vendor',
        type: 'rest_json',
        endpoint: 'https://vendor.test/search',
        config: { method: 'GET' },
      }),
    );
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main', connector_id: connector.id }),
    );
    const response = await ctx.action('workbench.batchPreview', {
      ruleset_id: ruleset.id,
      queries: ['a', 'b'],
    });
    expect(response.status).toBe(502);
    expect((await readError(response)).code).toBe('upstream_error');
    ctx.close();
  });
});
