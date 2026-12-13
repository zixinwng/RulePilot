import { describe, expect, it } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

interface RuleView {
  id: string;
  ruleset_id: string;
  type: string;
  match: { mode: string; pattern: string };
  priority: number;
  payload: Record<string, unknown>;
  enabled: boolean;
  starts_at: string | null;
  expires_at: string | null;
  source_cluster_id: string | null;
  source_case_id: string | null;
}

async function createRuleset(ctx: Awaited<ReturnType<typeof createTestContext>>, slug = 'main') {
  const response = await ctx.action('ruleset.create', { slug, name: `${slug} rules` });
  expect(response.status).toBe(201);
  return readData<{
    id: string;
    slug: string;
    next_seq: number;
    active_ruleset_version: string | null;
  }>(response);
}

describe('rule sets and the seven primitives', () => {
  it('creates a stable ruleset id and rejects duplicate slugs', async () => {
    const ctx = await createTestContext();
    const created = await createRuleset(ctx);
    expect(created.id).toBe('rs_main');
    expect(created.next_seq).toBe(1);
    expect(created.active_ruleset_version).toBeNull();

    const duplicate = await ctx.action('ruleset.create', { slug: 'main', name: 'again' });
    expect(duplicate.status).toBe(409);
    expect((await readError(duplicate)).code).toBe('duplicate_ruleset_slug');
    ctx.close();
  });

  it('creates, reads, updates, lists, and deletes a rule', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);

    const created = await ctx.action('rule.create', {
      ruleset_id: ruleset.id,
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      priority: 100,
      payload: { target_query: 'iphone 16 pro' },
      source_cluster_id: 'clu_01',
      source_case_id: 'cas_01',
    });
    expect(created.status).toBe(201);
    const rule = await readData<RuleView>(created);
    expect(rule).toMatchObject({
      ruleset_id: 'rs_main',
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      priority: 100,
      source_cluster_id: 'clu_01',
      source_case_id: 'cas_01',
    });

    const updated = await ctx.action('rule.update', {
      id: rule.id,
      priority: 5,
      payload: { target_query: 'apple iphone' },
    });
    expect(updated.status).toBe(200);
    expect(await readData<RuleView>(updated)).toMatchObject({
      priority: 5,
      payload: { target_query: 'apple iphone' },
    });

    const list = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id }),
    );
    expect(list.items).toHaveLength(1);

    const deleted = await ctx.action('rule.delete', { id: rule.id });
    expect(deleted.status).toBe(200);
    const after = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id }),
    );
    expect(after.items).toHaveLength(0);
    ctx.close();
  });

  it('filters rules by primitive, enabled state, expiry, and provenance', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const now = new Date('2026-12-13T00:00:00.000Z');

    await ctx.action('rule.create', {
      ruleset_id: ruleset.id,
      type: 'boost',
      match: { mode: 'any', pattern: '' },
      payload: { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 2 },
      expires_at: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
      source_cluster_id: 'clu_01',
    });
    await ctx.action('rule.create', {
      ruleset_id: ruleset.id,
      type: 'block',
      match: { mode: 'any', pattern: '' },
      payload: { scope: 'items', values: ['sku_x'] },
      enabled: false,
      expires_at: new Date(now.getTime() - 60 * 1000).toISOString(),
      source_cluster_id: 'clu_02',
    });

    const boosts = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, type: 'boost' }),
    );
    expect(boosts.items.map((item) => item.type)).toEqual(['boost']);

    const disabled = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, enabled: false }),
    );
    expect(disabled.items.map((item) => item.type)).toEqual(['block']);

    const expiring = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, expiration: 'expiring_soon' }),
    );
    expect(expiring.items.map((item) => item.type)).toEqual(['boost']);

    const expired = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, expiration: 'expired' }),
    );
    expect(expired.items.map((item) => item.type)).toEqual(['block']);

    const provenance = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, source_cluster_id: 'clu_01' }),
    );
    expect(provenance.items).toHaveLength(1);
    expect(provenance.items[0]!.source_cluster_id).toBe('clu_01');
    ctx.close();
  });

  it('batch disables rules atomically and audits every rule', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const ids: string[] = [];
    for (const item of ['a', 'b', 'c']) {
      const created = await ctx.action('rule.create', {
        ruleset_id: ruleset.id,
        type: 'block',
        match: { mode: 'any', pattern: '' },
        payload: { scope: 'items', values: [item] },
      });
      ids.push((await readData<RuleView>(created)).id);
    }

    const invalid = await ctx.action('rule.batchDisable', {
      ruleset_id: ruleset.id,
      ids: [...ids, 'rul_missing'],
    });
    expect(invalid.status).toBe(404);
    const stillEnabled = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id, enabled: true }),
    );
    expect(stillEnabled.items).toHaveLength(3);

    const disabled = await ctx.action('rule.batchDisable', { ruleset_id: ruleset.id, ids });
    expect(disabled.status).toBe(200);
    const after = await readData<{ items: RuleView[] }>(
      await ctx.action('rule.list', { ruleset_id: ruleset.id }),
    );
    expect(after.items.every((item) => item.enabled === false)).toBe(true);

    const audit = await readData<{ items: Array<{ action: string; target_id: string }> }>(
      await ctx.action('audit.list', { action: 'rule.batchDisable', limit: 50 }),
    );
    expect(audit.items.map((entry) => entry.target_id).sort()).toEqual([...ids].sort());
    ctx.close();
  });

  it('compiles authoring payloads into the v2.0 contract envelope', async () => {
    const ctx = await createTestContext();
    const ruleset = await createRuleset(ctx);
    const definitions = [
      { type: 'rewrite', priority: 10, payload: { target_query: 'iphone 16 pro' } },
      {
        type: 'synonym',
        priority: 20,
        payload: { direction: 'two_way', terms: ['iphone', '苹果手机'] },
      },
      {
        type: 'fallback',
        priority: 30,
        payload: { min_results: 2, strategy: 'inject_items', item_ids: ['sku_1', 'sku_1'] },
      },
      {
        type: 'boost',
        priority: 40,
        payload: { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 2.5 },
      },
      {
        type: 'boost',
        priority: 50,
        payload: { scope: 'attr', values: ['钛金属'], attr_key: 'color', mode: 'add', weight: 5 },
      },
      {
        type: 'bury',
        priority: 60,
        payload: { scope: 'items', values: ['sku_bad'], mode: 'demote_to_bottom' },
      },
      { type: 'pin', priority: 70, payload: { pins: [{ item_id: 'sku_16p', position: 1 }] } },
      { type: 'block', priority: 80, payload: { scope: 'shops', values: ['shop_bad'] } },
    ];
    for (const definition of definitions) {
      const response = await ctx.action('rule.create', {
        ruleset_id: ruleset.id,
        match: { mode: 'any', pattern: '' },
        ...definition,
      });
      expect(response.status).toBe(201);
    }

    const compiled = await ctx.action('ruleset.compile', {
      ruleset_id: ruleset.id,
      ruleset_version: 'rp-main-v1',
    });
    expect(compiled.status).toBe(200);
    const envelope = await readData<{
      schema_version: string;
      ruleset_id: string;
      ruleset_slug: string;
      ruleset_version: string;
      status: string;
      rules: Array<{
        rule_id: string;
        type: string;
        priority: number;
        payload: Record<string, unknown>;
      }>;
    }>(compiled);
    expect(envelope).toMatchObject({
      schema_version: '2.0',
      ruleset_id: 'rs_main',
      ruleset_slug: 'main',
      ruleset_version: 'rp-main-v1',
      status: 'draft',
    });
    expect(envelope.rules.map((rule) => rule.priority)).toEqual([80, 70, 60, 50, 40, 30, 20, 10]);

    const byType = (type: string) => envelope.rules.find((rule) => rule.type === type)!;
    expect(byType('rewrite').payload).toEqual({ target_query: 'iphone 16 pro' });
    expect(byType('synonym').payload).toEqual({
      direction: 'two_way',
      terms: ['iphone', '苹果手机'],
    });
    expect(byType('fallback').payload).toEqual({
      min_results: 2,
      strategy: 'inject_items',
      fallback_item_ids: ['sku_1'],
    });
    const boosts = envelope.rules.filter((rule) => rule.type === 'boost');
    const multiplyBoost = boosts.find((rule) => rule.payload.mode === 'multiply')!;
    expect(multiplyBoost.payload).toEqual({
      item_ids: [],
      categories: [],
      brands: ['Apple'],
      attr_match: {},
      mode: 'multiply',
      multiplier: 2.5,
    });
    const attrBoost = boosts.find((rule) => rule.payload.mode === 'add')!;
    expect(attrBoost.payload).toEqual({
      item_ids: [],
      categories: [],
      brands: [],
      attr_match: { color: '钛金属' },
      mode: 'add',
      add: 5,
    });
    expect(byType('bury').payload).toEqual({
      item_ids: ['sku_bad'],
      categories: [],
      brands: [],
      attr_match: {},
      mode: 'demote_to_bottom',
    });
    expect(byType('pin').payload).toEqual({ pins: [{ item_id: 'sku_16p', position: 1 }] });
    expect(byType('block').payload).toEqual({
      item_ids: [],
      categories: [],
      shops: ['shop_bad'],
      attr_match: {},
    });
    ctx.close();
  });
});
