import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getActiveBlocklistEnvelope } from '../src/blocklist/delivery.js';
import { createTestContext, loginAs, readData, readError } from './helpers.js';

describe('emergency global blocklist', () => {
  it('appends gb-v<seq> versions for each change and keeps history immutable', async () => {
    const ctx = await createTestContext();
    const first = await ctx.action('blocklist.add', {
      dimension: 'blocked_query',
      value: '违禁测试词',
      match_mode: 'contains',
      reason: '敏感词紧急拦截',
    });
    expect(first.status).toBe(200);
    const firstBody = await readData<{
      entry: { id: string };
      blocklist_version: string;
      previous_version: string;
    }>(first);
    expect(firstBody.blocklist_version).toBe('gb-v1');
    expect(firstBody.previous_version).toBe('gb-v0');

    const second = await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_bad_1',
      reason: '违禁商品紧急下架',
    });
    const secondBody = await readData<{ blocklist_version: string }>(second);
    expect(secondBody.blocklist_version).toBe('gb-v2');

    const v1 = await ctx.db.get<{ compiled_payload_json: string }>(
      'select compiled_payload_json from global_blocklist_releases where blocklist_version = ?',
      ['gb-v1'],
    );
    const v1Entries = (JSON.parse(v1!.compiled_payload_json) as { entries: unknown[] }).entries;
    expect(v1Entries).toHaveLength(1);

    const removed = await ctx.action('blocklist.remove', {
      id: firstBody.entry.id,
      reason: '误拦截解除',
    });
    const removedBody = await readData<{ blocklist_version: string }>(removed);
    expect(removedBody.blocklist_version).toBe('gb-v3');

    const listed = await readData<{ blocklist_version: string; items: Array<{ value: string }> }>(
      await ctx.action('blocklist.list'),
    );
    expect(listed.blocklist_version).toBe('gb-v3');
    expect(listed.items.map((entry) => entry.value)).toEqual(['sku_bad_1']);
    ctx.close();
  });

  it('supports all four dimensions and emits the contract delivery envelope', async () => {
    const ctx = await createTestContext();
    await ctx.action('blocklist.add', {
      dimension: 'blocked_query',
      value: '违禁测试词',
      match_mode: 'contains',
      reason: '敏感词紧急拦截',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_bad_1',
      reason: '商品紧急下架',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_category',
      value: '违禁类目',
      reason: '类目紧急下架',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_shop',
      value: 'shop_bad_1',
      reason: '店铺紧急下架',
    });

    const envelope = await getActiveBlocklistEnvelope(
      ctx.db,
      ctx.tenantId,
      new Date('2026-12-13T01:00:00.000Z'),
    );
    expect(envelope).toMatchObject({
      schema_version: '2.0',
      blocklist_version: 'gb-v4',
      blocked_items: ['sku_bad_1'],
      blocked_categories: ['违禁类目'],
      blocked_shops: ['shop_bad_1'],
    });
    expect(envelope.blocked_queries).toHaveLength(1);
    expect(envelope.blocked_queries[0]).toMatchObject({ mode: 'contains', pattern: '违禁测试词' });
    expect(envelope.blocked_queries[0]!.entry_id).toMatch(/^gbe_/);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('reason');
    expect(serialized).not.toContain('created_by');
    ctx.close();
  });

  it('returns the gb-v0 empty envelope when no change has been published', async () => {
    const ctx = await createTestContext();
    const envelope = await getActiveBlocklistEnvelope(
      ctx.db,
      ctx.tenantId,
      new Date('2026-12-13T00:00:00.000Z'),
    );
    expect(envelope).toEqual({
      schema_version: '2.0',
      blocklist_version: 'gb-v0',
      compiled_at: '2026-12-13T00:00:00.000Z',
      blocked_queries: [],
      blocked_items: [],
      blocked_categories: [],
      blocked_shops: [],
    });
    ctx.close();
  });

  it('restricts emergency changes to admins and safety operators with a mandatory reason', async () => {
    const ctx = await createTestContext();
    const operator = await loginAs(ctx, 'operator@acme.test', 'operator');
    const operatorResponse = await ctx.app.request('/api/actions/blocklist.add', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: operator },
      body: JSON.stringify({
        dimension: 'blocked_item',
        value: 'sku_x',
        reason: 'operator attempt',
      }),
    });
    expect(operatorResponse.status).toBe(403);

    const safety = await loginAs(ctx, 'safety@acme.test', 'safety_operator');
    const safetyResponse = await ctx.app.request('/api/actions/blocklist.add', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: safety },
      body: JSON.stringify({
        dimension: 'blocked_item',
        value: 'sku_y',
        reason: 'safety operator',
      }),
    });
    expect(safetyResponse.status).toBe(200);

    const shortReason = await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_z',
      reason: '  x ',
    });
    expect(shortReason.status).toBe(400);
    expect((await readError(shortReason)).code).toBe('invalid_params');

    const audit = await readData<{
      items: Array<{ action: string; detail: Record<string, unknown> }>;
    }>(await ctx.action('audit.list', { limit: 50 }));
    const entry = audit.items.find((item) => item.action === 'blocklist.add');
    expect(entry).toBeDefined();
    expect(entry!.detail).toMatchObject({
      previous_version: 'gb-v0',
      new_version: 'gb-v1',
      reason: 'safety operator',
    });
    ctx.close();
  });

  it('publishes multiple emergency changes atomically without TrafficLab or approval', async () => {
    const ctx = await createTestContext();
    const published = await ctx.action('blocklist.publishEmergency', {
      reason: '批量紧急风控',
      changes: [
        { action: 'add', dimension: 'blocked_item', value: 'sku_a' },
        { action: 'add', dimension: 'blocked_shop', value: 'shop_a' },
      ],
    });
    expect(published.status).toBe(200);
    const body = await readData<{
      blocklist_version: string;
      entries: Array<{ value: string }>;
      cache_invalidation: { status: string };
    }>(published);
    expect(body.blocklist_version).toBe('gb-v1');
    expect(body.entries.map((entry) => entry.value).sort()).toEqual(['shop_a', 'sku_a']);
    expect(body.cache_invalidation.status).toBe('skipped');

    const invalid = await ctx.action('blocklist.publishEmergency', {
      reason: '批量紧急风控',
      changes: [
        { action: 'add', dimension: 'blocked_item', value: 'sku_b' },
        { action: 'add', dimension: 'blocked_category', value: '' },
      ],
    });
    expect(invalid.status).toBe(400);
    const listed = await readData<{ blocklist_version: string; items: unknown[] }>(
      await ctx.action('blocklist.list'),
    );
    expect(listed.blocklist_version).toBe('gb-v1');
    expect(listed.items).toHaveLength(2);
    ctx.close();
  });

  it('restores a historical snapshot as a new immutable version', async () => {
    const ctx = await createTestContext();
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_a',
      reason: 'first release',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_b',
      reason: 'second release',
    });

    const rolled = await ctx.action('blocklist.rollback', {
      blocklist_version: 'gb-v1',
      reason: '回滚到首版',
    });
    expect(rolled.status).toBe(200);
    const body = await readData<{
      blocklist_version: string;
      source_version: string;
      entries: Array<{ value: string }>;
    }>(rolled);
    expect(body.blocklist_version).toBe('gb-v3');
    expect(body.source_version).toBe('gb-v1');
    expect(body.entries.map((entry) => entry.value)).toEqual(['sku_a']);

    const v1 = await ctx.db.get<{ compiled_payload_json: string }>(
      'select compiled_payload_json from global_blocklist_releases where blocklist_version = ?',
      ['gb-v1'],
    );
    expect((JSON.parse(v1!.compiled_payload_json) as { entries: unknown[] }).entries).toHaveLength(
      1,
    );

    const versions = await readData<{
      items: Array<{ blocklist_version: string; reason: string }>;
    }>(await ctx.action('blocklist.versions'));
    expect(versions.items.map((item) => item.blocklist_version)).toEqual([
      'gb-v3',
      'gb-v2',
      'gb-v1',
    ]);
    ctx.close();
  });

  it('keeps blocklist versions independent from ruleset versions', async () => {
    const ctx = await createTestContext();
    const ruleset = await readData<{ id: string; active_ruleset_version: string | null }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_a',
      reason: 'independent',
    });
    const after = await readData<{ active_ruleset_version: string | null }>(
      await ctx.action('ruleset.get', { id: ruleset.id }),
    );
    expect(after.active_ruleset_version).toBeNull();
    const listed = await readData<{ blocklist_version: string }>(
      await ctx.action('blocklist.list'),
    );
    expect(listed.blocklist_version).toBe('gb-v1');
    ctx.close();
  });
});

describe('SearchGateway cache invalidation', () => {
  it('sends a signed invalidation with a delivery id', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('{}', { status: 200 }),
    );
    const ctx = await createTestContext({ fetchImpl });
    await ctx.action('link.create', {
      type: 'searchgateway',
      name: 'GW',
      endpoint: 'https://gw.test',
      token: 'gw-secret',
    });

    const published = await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_a',
      reason: 'gateway invalidation',
    });
    expect(published.status).toBe(200);
    const body = await readData<{ cache_invalidation: { status: string; delivery_id: string } }>(
      published,
    );
    expect(body.cache_invalidation.status).toBe('sent');
    expect(body.cache_invalidation.delivery_id).toMatch(/^whd_/);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://gw.test/internal/cache/invalidate');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-searchlab-delivery-id']).toBe(body.cache_invalidation.delivery_id);
    const bodyText = String(init?.body);
    const expected = createHmac('sha256', 'gw-secret').update(bodyText).digest('hex');
    expect(headers['x-searchlab-signature']).toBe(`sha256=${expected}`);
    expect(JSON.parse(bodyText)).toMatchObject({ blocklist_version: 'gb-v1' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    ctx.close();
  });

  it('does not roll back the publish when invalidation fails and audits the failure', async () => {
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'AbortError' });
    });
    const ctx = await createTestContext({ fetchImpl });
    await ctx.action('link.create', {
      type: 'searchgateway',
      name: 'GW',
      endpoint: 'https://gw.test',
      token: 'gw-secret',
    });
    const published = await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_a',
      reason: 'failure tolerated',
    });
    expect(published.status).toBe(200);
    const body = await readData<{
      blocklist_version: string;
      cache_invalidation: { status: string };
    }>(published);
    expect(body.blocklist_version).toBe('gb-v1');
    expect(body.cache_invalidation.status).toBe('failed');

    const audit = await readData<{ items: Array<{ action: string }> }>(
      await ctx.action('audit.list', { action: 'blocklist.cache_invalidation_failed', limit: 10 }),
    );
    expect(audit.items).toHaveLength(1);
    ctx.close();
  });

  it('skips invalidation when no SearchGateway link is configured', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    const ctx = await createTestContext({ fetchImpl });
    const published = await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_a',
      reason: 'no gateway configured',
    });
    expect(published.status).toBe(200);
    expect(
      (await readData<{ cache_invalidation: { status: string } }>(published)).cache_invalidation
        .status,
    ).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
    ctx.close();
  });
});
