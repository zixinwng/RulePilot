import { describe, expect, it } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

interface Conflict {
  severity: string;
  code: string;
  rule_ids: string[];
  detail: Record<string, unknown>;
}

async function setup(ctx: Ctx) {
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
  );
  return ruleset.id;
}

async function addRule(
  ctx: Ctx,
  rulesetId: string,
  rule: {
    type: string;
    match?: { mode: string; pattern: string };
    priority?: number;
    payload: Record<string, unknown>;
    expires_at?: string;
  },
) {
  const response = await ctx.action('rule.create', {
    ruleset_id: rulesetId,
    match: rule.match ?? { mode: 'any', pattern: '' },
    ...rule,
  });
  if (response.status !== 201) {
    throw new Error(`rule create failed: ${response.status} ${await response.text()}`);
  }
  return readData<{ id: string }>(response);
}

function expectBlocking(response: Awaited<Response>, code: string, ruleCount: number) {
  expect(response.status).toBe(422);
  const error = readError(response);
  return error.then((body) => {
    expect(body.code).toBe('conflict_blocking');
    const details = body.details as { conflicts: Conflict[]; blocking: Conflict[] };
    const conflict = details.blocking.find((entry) => entry.code === code);
    expect(conflict).toBeDefined();
    expect(conflict!.severity).toBe('blocking');
    expect(conflict!.rule_ids).toHaveLength(ruleCount);
    expect(details.conflicts.some((entry) => entry.code === code)).toBe(true);
    return conflict!;
  });
}

describe('blocking conflict detection', () => {
  it('blocks different rewrite targets for the same match', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await addRule(ctx, rulesetId, {
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      payload: { target_query: 'iphone 16 pro' },
    });
    await addRule(ctx, rulesetId, {
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      payload: { target_query: 'apple iphone' },
    });
    const conflict = await expectBlocking(
      await ctx.action('ruleset.validate', { ruleset_id: rulesetId }),
      'rewrite_target_conflict',
      2,
    );
    expect(conflict.detail).toMatchObject({ targets: ['apple iphone', 'iphone 16 pro'] });
    ctx.close();
  });

  it('blocks pin and block on the same item under the same match', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    const pin = await addRule(ctx, rulesetId, {
      type: 'pin',
      payload: { pins: [{ item_id: 'sku_10086', position: 1 }] },
    });
    const block = await addRule(ctx, rulesetId, {
      type: 'block',
      payload: { scope: 'items', values: ['sku_10086'] },
    });
    const conflict = await expectBlocking(
      await ctx.action('ruleset.validate', { ruleset_id: rulesetId }),
      'pin_block_conflict',
      2,
    );
    expect(conflict.rule_ids.sort()).toEqual([pin.id, block.id].sort());
    expect(conflict.detail).toMatchObject({ item_id: 'sku_10086' });
    ctx.close();
  });

  it('blocks two items competing for one pin slot', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await addRule(ctx, rulesetId, {
      type: 'pin',
      payload: { pins: [{ item_id: 'sku_a', position: 1 }] },
    });
    await addRule(ctx, rulesetId, {
      type: 'pin',
      payload: { pins: [{ item_id: 'sku_b', position: 1 }] },
    });
    const conflict = await expectBlocking(
      await ctx.action('ruleset.validate', { ruleset_id: rulesetId }),
      'pin_position_conflict',
      2,
    );
    expect(conflict.detail).toMatchObject({ position: 1 });
    expect((conflict.detail.item_ids as string[]).sort()).toEqual(['sku_a', 'sku_b']);
    ctx.close();
  });

  it('rejects syntactically invalid regular expressions on create', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await expectBlocking(
      await ctx.action('rule.create', {
        ruleset_id: rulesetId,
        type: 'block',
        match: { mode: 'regex', pattern: '(a' },
        payload: { scope: 'items', values: ['x'] },
      }),
      'invalid_regex',
      1,
    );
    ctx.close();
  });

  it('rejects ReDoS-prone regular expressions on create', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    for (const pattern of ['(a+)+$', '(a|aa)+$', '(a)\\1', '(?<=a)b', 'a'.repeat(300)]) {
      await expectBlocking(
        await ctx.action('rule.create', {
          ruleset_id: rulesetId,
          type: 'boost',
          match: { mode: 'regex', pattern },
          payload: { scope: 'items', values: ['x'], mode: 'add', weight: 1 },
        }),
        'redos_risk',
        1,
      );
    }
    ctx.close();
  });
});

describe('non-blocking conflict warnings', () => {
  it('warns when a pinned item is globally blocked', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_10086',
      reason: '违禁商品紧急下架',
    });
    const pin = await addRule(ctx, rulesetId, {
      type: 'pin',
      payload: { pins: [{ item_id: 'sku_10086', position: 1 }] },
    });

    const validated = await ctx.action('ruleset.validate', { ruleset_id: rulesetId });
    expect(validated.status).toBe(200);
    const summary = await readData<{ blocking: Conflict[]; warnings: Conflict[] }>(validated);
    expect(summary.blocking).toHaveLength(0);
    const warning = summary.warnings.find((entry) => entry.code === 'pin_globally_blocked');
    expect(warning).toBeDefined();
    expect(warning!.rule_ids).toContain(pin.id);
    expect(warning!.detail).toMatchObject({ item_id: 'sku_10086' });

    const stored = await readData<{ conflict_summary: { warnings: Conflict[] } }>(
      await ctx.action('ruleset.get', { id: rulesetId }),
    );
    expect(
      stored.conflict_summary.warnings.some((entry) => entry.code === 'pin_globally_blocked'),
    ).toBe(true);
    ctx.close();
  });

  it('warns about stacked boost/bury multipliers', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await addRule(ctx, rulesetId, {
      type: 'boost',
      payload: { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 2 },
    });
    await addRule(ctx, rulesetId, {
      type: 'boost',
      payload: { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 1.5 },
    });

    const summary = await readData<{ warnings: Conflict[] }>(
      await ctx.action('ruleset.validate', { ruleset_id: rulesetId }),
    );
    const warning = summary.warnings.find((entry) => entry.code === 'boost_bury_stacking');
    expect(warning).toBeDefined();
    expect(warning!.rule_ids).toHaveLength(2);
    expect(warning!.detail).toMatchObject({ composite_multiplier: 3 });
    ctx.close();
  });

  it('warns about expired rules and rules expiring within one hour', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await addRule(ctx, rulesetId, {
      type: 'boost',
      payload: { scope: 'items', values: ['a'], mode: 'add', weight: 1 },
      expires_at: '2026-12-13T00:30:00.000Z',
    });
    await addRule(ctx, rulesetId, {
      type: 'boost',
      payload: { scope: 'items', values: ['b'], mode: 'add', weight: 1 },
      expires_at: '2026-12-12T23:00:00.000Z',
    });

    const summary = await readData<{ warnings: Conflict[] }>(
      await ctx.action('ruleset.validate', { ruleset_id: rulesetId }),
    );
    const warning = summary.warnings.find((entry) => entry.code === 'rule_expiring_soon');
    expect(warning).toBeDefined();
    expect(warning!.rule_ids).toHaveLength(2);
    ctx.close();
  });

  it('ignores disabled rules during validation', async () => {
    const ctx = await createTestContext();
    const rulesetId = await setup(ctx);
    await ctx.action('rule.create', {
      ruleset_id: rulesetId,
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'x' },
      payload: { target_query: 'a' },
      enabled: false,
    });
    await ctx.action('rule.create', {
      ruleset_id: rulesetId,
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'x' },
      payload: { target_query: 'b' },
    });
    const validated = await ctx.action('ruleset.validate', { ruleset_id: rulesetId });
    expect(validated.status).toBe(200);
    ctx.close();
  });
});
