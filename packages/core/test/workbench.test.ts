import { describe, expect, it } from 'vitest';
import { actionWith, createTestContext, loginAs, readData, readError } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

async function setupDemo(ctx: Ctx) {
  const connector = await readData<{ id: string }>(
    await ctx.action('connector.create', { name: 'Demo', type: 'demo' }),
  );
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main', connector_id: connector.id }),
  );
  return { connectorId: connector.id, rulesetId: ruleset.id };
}

interface PreviewResult {
  before_items: Array<{ item_id: string; score: number }>;
  after_items: Array<{ item_id: string; score: number }>;
  diff: {
    promoted: unknown[];
    demoted: unknown[];
    blocked: Array<{ item_id: string }>;
    added: unknown[];
    removed: unknown[];
  };
  conflicts: { blocking: unknown[]; warnings: unknown[] };
  simulated_mode: string;
  query_hash: string;
}

describe('workbench search preview', () => {
  it('lets safety operators run read-only previews for emergency blocklist interventions', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    const cookie = await loginAs(ctx, 'safety@acme.test', 'safety_operator');
    const response = await actionWith(ctx.app, cookie, 'workbench.searchPreview', {
      ruleset_id: rulesetId,
      query: 'iphone',
      top_k: 5,
    });
    expect(response.status).toBe(200);
    const preview = await readData<PreviewResult>(response);
    expect(preview.before_items.length).toBeGreaterThan(0);
    ctx.close();
  });

  it('returns baseline and after lists with a connector_query diff', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    await ctx.action('rule.create', {
      ruleset_id: rulesetId,
      type: 'rewrite',
      match: { mode: 'any', pattern: '' },
      payload: { target_query: 'iphone 16 pro' },
    });

    const response = await ctx.action('workbench.searchPreview', {
      ruleset_id: rulesetId,
      query: 'iphone',
      top_k: 5,
    });
    expect(response.status).toBe(200);
    const preview = await readData<PreviewResult>(response);
    expect(preview.before_items.length).toBeGreaterThan(0);
    expect(preview.after_items.length).toBeGreaterThan(0);
    expect(preview.simulated_mode).toBe('connector_query');
    expect(preview.query_hash).toMatch(/^[0-9a-f]{64}$/);
    for (const key of ['promoted', 'demoted', 'blocked', 'added', 'removed'] as const) {
      expect(Array.isArray(preview.diff[key])).toBe(true);
    }
    expect(preview.diff.promoted.length).toBeGreaterThan(0);
    expect(preview.conflicts.blocking).toHaveLength(0);
    ctx.close();
  });

  it('reports local_rerank for post-search-only rules and marks blocked removals', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    await ctx.action('rule.create', {
      ruleset_id: rulesetId,
      type: 'block',
      match: { mode: 'any', pattern: '' },
      payload: { scope: 'categories', values: ['配件'] },
    });

    const preview = await readData<PreviewResult>(
      await ctx.action('workbench.searchPreview', {
        ruleset_id: rulesetId,
        query: 'iphone',
        top_k: 5,
      }),
    );
    expect(preview.simulated_mode).toBe('local_rerank');
    expect(preview.after_items.every((item) => !item.item_id.startsWith('sku_case'))).toBe(true);
    expect(preview.diff.blocked.map((entry) => entry.item_id)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^sku_case/)]),
    );
    ctx.close();
  });

  it('still returns the diff when the draft has blocking conflicts', async () => {
    const ctx = await createTestContext();
    const { rulesetId } = await setupDemo(ctx);
    for (const target of ['iphone 16', 'apple iphone']) {
      await ctx.action('rule.create', {
        ruleset_id: rulesetId,
        type: 'rewrite',
        match: { mode: 'exact', pattern: 'iphone' },
        payload: { target_query: target },
      });
    }

    const response = await ctx.action('workbench.searchPreview', {
      ruleset_id: rulesetId,
      query: 'iphone',
      top_k: 5,
    });
    expect(response.status).toBe(200);
    const preview = await readData<PreviewResult>(response);
    expect(preview.conflicts.blocking.length).toBeGreaterThan(0);
    expect(preview.before_items.length).toBeGreaterThan(0);
    expect(preview.after_items.length).toBeGreaterThan(0);
    ctx.close();
  });

  it('requires a configured connector', async () => {
    const ctx = await createTestContext();
    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    const response = await ctx.action('workbench.searchPreview', {
      ruleset_id: ruleset.id,
      query: 'iphone',
    });
    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_params');
    ctx.close();
  });
});

describe('workbench item search', () => {
  it('searches by keyword and resolves an exact demo item id', async () => {
    const ctx = await createTestContext();
    const { connectorId } = await setupDemo(ctx);

    const keyword = await readData<{ items: Array<Record<string, unknown>> }>(
      await ctx.action('workbench.itemSearch', {
        connector_id: connectorId,
        query: 'iphone',
        limit: 5,
      }),
    );
    expect(keyword.items.length).toBeGreaterThan(0);
    expect(keyword.items[0]).toMatchObject({
      item_id: expect.any(String),
      title: expect.any(String),
      image_url: expect.any(String),
      category: expect.any(String),
      brand: expect.any(String),
      price: expect.any(Number),
      shop_id: expect.any(String),
    });

    const exact = await readData<{ items: Array<{ item_id: string }> }>(
      await ctx.action('workbench.itemSearch', { connector_id: connectorId, item_id: 'sku_16p' }),
    );
    expect(exact.items.map((item) => item.item_id)).toEqual(['sku_16p']);
    ctx.close();
  });

  it('maps connector failures to a structured upstream error', async () => {
    const ctx = await createTestContext({
      fetchImpl: async () => {
        throw Object.assign(new Error('timed out'), { name: 'AbortError' });
      },
    });
    const connector = await readData<{ id: string }>(
      await ctx.action('connector.create', {
        name: 'Vendor',
        type: 'rest_json',
        endpoint: 'https://vendor.test/search',
      }),
    );
    const response = await ctx.action('workbench.itemSearch', {
      connector_id: connector.id,
      query: 'iphone',
    });
    expect(response.status).toBe(502);
    expect((await readError(response)).code).toBe('upstream_error');
    ctx.close();
  });
});
