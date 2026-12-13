import { describe, expect, it, vi } from 'vitest';
import { createAdapter } from '../src/connectors/index.js';
import { AppError } from '../src/errors.js';
import { createTestContext, readData, readError } from './helpers.js';

const baseRequest = {
  query: 'iphone 16 pro',
  top_k: 5,
  offset: 0,
  filters: {},
  boost_clauses: [],
  exclude_item_ids: [],
  user_context: { locale: 'zh-CN', market: 'CN' },
  extra: {},
};

describe('search adapters', () => {
  it('serves a deterministic demo catalog with contract-shaped items', async () => {
    const adapter = createAdapter({ type: 'demo', endpoint: null, config: {}, credentials: null });
    const first = await adapter.search(baseRequest);
    const second = await adapter.search(baseRequest);
    expect(first).toEqual(second);
    expect(first.took_ms).toBe(0);
    expect(first.items.length).toBeGreaterThan(0);
    const item = first.items[0]!;
    expect(item).toMatchObject({
      item_id: expect.any(String),
      title: expect.any(String),
      score: expect.any(Number),
      rank: 1,
      category: expect.any(String),
      brand: expect.any(String),
      shop_id: expect.any(String),
      price: expect.any(Number),
      attributes: expect.any(Object),
    });
    expect(first.items.some((entry) => entry.item_id === 'sku_16p')).toBe(true);
  });

  it('maps vendor REST JSON through configured field paths', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          payload: {
            total: 1,
            elapsed: 17,
            hits: [
              {
                id: 'sku_vendor_1',
                name: 'Apple iPhone 16 Pro',
                rank_score: 8.5,
                cat: '手机',
                make: 'Apple',
                store: 'shop_official',
                amount: 7999,
                thumb: 'https://img.test/1.png',
                attributes: { color: '钛金属' },
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const adapter = createAdapter(
      {
        type: 'rest_json',
        endpoint: 'https://vendor.test/search',
        config: {
          method: 'POST',
          response_path: 'payload',
          items_path: 'hits',
          fields: {
            item_id: 'id',
            title: 'name',
            score: 'rank_score',
            category: 'cat',
            brand: 'make',
            shop_id: 'store',
            price: 'amount',
            image_url: 'thumb',
          },
        },
        credentials: { api_key: 'secret-key' },
      },
      { fetchImpl },
    );
    const response = await adapter.search(baseRequest);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://vendor.test/search');
    expect(JSON.parse(String(init?.body))).toMatchObject({ query: 'iphone 16 pro', top_k: 5 });
    expect(response.total).toBe(1);
    expect(response.took_ms).toBe(17);
    expect(response.items[0]).toMatchObject({
      item_id: 'sku_vendor_1',
      title: 'Apple iPhone 16 Pro',
      score: 8.5,
      rank: 1,
      category: '手机',
      brand: 'Apple',
      shop_id: 'shop_official',
      price: 7999,
      image_url: 'https://img.test/1.png',
      attributes: { color: '钛金属' },
    });
    expect(response.items[0]!.raw).toMatchObject({ id: 'sku_vendor_1' });
  });

  it('constructs Elasticsearch and OpenSearch requests', async () => {
    for (const type of ['elasticsearch', 'opensearch'] as const) {
      const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            took: 9,
            hits: {
              total: { value: 1, relation: 'eq' },
              hits: [{ _id: 'sku_es_1', _score: 3.2, _source: { title: 'ES Item', category: '手机', brand: 'Apple' } }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const adapter = createAdapter(
        {
          type,
          endpoint: 'https://es.test',
          config: { index: 'products', fields: ['title^3', 'brand'] },
          credentials: null,
        },
        { fetchImpl },
      );
      const response = await adapter.search({ ...baseRequest, top_k: 10, offset: 20 });
      const [url, init] = fetchImpl.mock.calls[0]!;
      expect(url).toBe('https://es.test/products/_search');
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        from: 20,
        size: 10,
        query: { multi_match: { query: 'iphone 16 pro', fields: ['title^3', 'brand'] } },
      });
      expect(response.total).toBe(1);
      expect(response.items[0]).toMatchObject({ item_id: 'sku_es_1', score: 3.2, title: 'ES Item' });
    }
  });

  it('rejects invalid endpoints and maps upstream failures to upstream_error', async () => {
    expect(() =>
      createAdapter({ type: 'rest_json', endpoint: 'ftp://bad.test', config: {}, credentials: null }),
    ).toThrow(AppError);

    const adapter = createAdapter(
      { type: 'rest_json', endpoint: 'https://vendor.test/search', config: {}, credentials: null },
      {
        fetchImpl: async () => {
          throw Object.assign(new Error('timed out'), { name: 'AbortError' });
        },
      },
    );
    await expect(adapter.search(baseRequest)).rejects.toMatchObject({
      code: 'upstream_error',
      status: 502,
    });
  });
});

describe('connector actions', () => {
  it('creates, lists, reads, updates, and tests a demo connector', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('connector.create', { name: 'Demo', type: 'demo' });
    expect(created.status).toBe(201);
    const connector = await readData<{ id: string; type: string; has_credentials: boolean }>(created);
    expect(connector.type).toBe('demo');
    expect(connector.has_credentials).toBe(false);

    const listed = await ctx.action('connector.list');
    const list = await readData<{ items: unknown[] }>(listed);
    expect(list.items).toHaveLength(1);

    const tested = await ctx.action('connector.test', { id: connector.id, query: 'iphone' });
    expect(tested.status).toBe(200);
    const testResult = await readData<{ ok: boolean; item_count: number }>(tested);
    expect(testResult.ok).toBe(true);
    expect(testResult.item_count).toBeGreaterThan(0);

    const updated = await ctx.action('connector.update', { id: connector.id, name: 'Demo Renamed' });
    expect(updated.status).toBe(200);
    expect((await readData<{ name: string }>(updated)).name).toBe('Demo Renamed');
    ctx.close();
  });

  it('encrypts credentials, masks reads, and preserves secrets on unrelated updates', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('connector.create', {
      name: 'Vendor',
      type: 'rest_json',
      endpoint: 'https://vendor.test/search',
      credentials: { api_key: 'top-secret' },
      config: { method: 'GET' },
    });
    expect(created.status).toBe(201);
    const connector = await readData<{ id: string; has_credentials: boolean }>(created);
    expect(connector.has_credentials).toBe(true);
    const createdText = JSON.stringify(connector);
    expect(createdText).not.toContain('top-secret');
    expect(createdText).not.toContain('v1:');

    const row = await ctx.db.get<{ credentials_encrypted: string }>(
      'select credentials_encrypted from search_connectors where id = ?',
      [connector.id],
    );
    expect(row?.credentials_encrypted?.startsWith('v1:')).toBe(true);

    const updated = await ctx.action('connector.update', { id: connector.id, config: { method: 'POST' } });
    const updatedConnector = await readData<{ has_credentials: boolean }>(updated);
    expect(updatedConnector.has_credentials).toBe(true);
    const after = await ctx.db.get<{ credentials_encrypted: string }>(
      'select credentials_encrypted from search_connectors where id = ?',
      [connector.id],
    );
    expect(after?.credentials_encrypted).toBe(row?.credentials_encrypted);
    ctx.close();
  });

  it('rejects an invalid endpoint and a missing connector', async () => {
    const ctx = await createTestContext();
    const invalid = await ctx.action('connector.create', {
      name: 'Bad',
      type: 'rest_json',
      endpoint: 'not-a-url',
    });
    expect(invalid.status).toBe(400);
    expect((await readError(invalid)).code).toBe('invalid_params');

    const missing = await ctx.action('connector.get', { id: 'con_missing' });
    expect(missing.status).toBe(404);
    ctx.close();
  });
});
