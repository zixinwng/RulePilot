import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { normalizeQuery } from '../src/query-hash.js';
import { executeRuleset } from '../src/runtime/engine.js';
import type { CompiledBlocklistEnvelope } from '../src/blocklist/delivery.js';
import type { CompiledRule, CompiledRulesetEnvelope } from '../src/rules/compiler.js';
import type { SearchAdapter, SearchItem, SearchRequest } from '../src/connectors/types.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');

function makeItem(partial: Partial<SearchItem> & { item_id: string }): SearchItem {
  return {
    title: `Title ${partial.item_id}`,
    score: 0,
    rank: 0,
    category: '手机',
    brand: 'Generic',
    shop_id: 'shop_default',
    price: 100,
    image_url: `https://img.test/${partial.item_id}.png`,
    attributes: {},
    raw: {},
    ...partial,
  };
}

interface FixtureCase {
  name: string;
  request: { query: string; top_k: number };
  rules?: Array<
    Partial<CompiledRule> & { rule_id: string; type: string; payload: Record<string, unknown> }
  >;
  blocklist?: CompiledBlocklistEnvelope;
  upstream: Record<string, Array<Partial<SearchItem> & { item_id: string }>>;
  resolve?: Record<string, Partial<SearchItem> & { item_id?: string }>;
  expected: {
    policy_blocked: boolean;
    total: number;
    items: Array<{ item_id: string; score: number }>;
    effective_query: string;
    expanded_queries: string[];
    warnings: string[];
    simulated_mode: string;
  };
}

const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures/runtime-golden-vectors.json', import.meta.url), 'utf8'),
) as { now: string; cases: FixtureCase[] };

function fixtureAdapter(fixture: FixtureCase): SearchAdapter {
  const upstream = new Map<string, SearchItem[]>();
  for (const [query, items] of Object.entries(fixture.upstream)) {
    upstream.set(
      normalizeQuery(query),
      items.map((item) => makeItem(item)),
    );
  }
  const resolvable = new Map<string, SearchItem>();
  for (const [id, item] of Object.entries(fixture.resolve ?? {})) {
    resolvable.set(id, makeItem({ ...item, item_id: id } as SearchItem));
  }
  return {
    async search(request: SearchRequest) {
      const rows = upstream.get(normalizeQuery(request.query)) ?? [];
      const items = rows
        .slice(0, request.top_k)
        .map((item, index) => ({ ...item, rank: index + 1 }));
      return { total: rows.length, took_ms: 0, items };
    },
    async resolveItemIds(ids: string[]) {
      return ids
        .map((id) => resolvable.get(id))
        .filter((item): item is SearchItem => Boolean(item))
        .map((item, index) => ({ ...item, rank: index + 1 }));
    },
  };
}

function envelopeFor(fixture: FixtureCase): CompiledRulesetEnvelope {
  const rules = (fixture.rules ?? []).map((rule) => ({
    rule_id: rule.rule_id,
    type: rule.type,
    match: rule.match ?? { mode: 'any', pattern: '' },
    priority: rule.priority ?? 0,
    starts_at: rule.starts_at ?? null,
    expires_at: rule.expires_at ?? null,
    payload: rule.payload,
  })) as CompiledRule[];
  return {
    schema_version: '2.0',
    ruleset_id: 'rs_main',
    ruleset_slug: 'main',
    ruleset_version: 'rp-main-v1',
    status: 'draft',
    compiled_at: NOW.toISOString(),
    rules,
  };
}

function emptyBlocklist(): CompiledBlocklistEnvelope {
  return {
    schema_version: '2.0',
    blocklist_version: 'gb-v0',
    compiled_at: NOW.toISOString(),
    blocked_queries: [],
    blocked_items: [],
    blocked_categories: [],
    blocked_shops: [],
  };
}

describe('runtime golden vectors', () => {
  for (const fixture of fixtures.cases) {
    it(fixture.name, async () => {
      const result = await executeRuleset({
        request: fixture.request,
        adapter: fixtureAdapter(fixture),
        blocklist: fixture.blocklist ?? emptyBlocklist(),
        ruleset: envelopeFor(fixture),
        now: new Date(fixtures.now),
      });
      const expected = fixture.expected;
      expect({
        policy_blocked: result.policy_blocked,
        total: result.total,
        items: result.items.map((item) => ({ item_id: item.item_id, score: item.score })),
        effective_query: result.effective_query,
        expanded_queries: result.expanded_queries,
        warnings: [...new Set(result.warnings.map((warning) => warning.code))].sort(),
        simulated_mode: result.simulated_mode,
      }).toEqual({ ...expected, warnings: [...expected.warnings].sort() });
      expect(result.blocklist_version).toBe(
        (fixture.blocklist ?? emptyBlocklist()).blocklist_version,
      );
      expect(result.ruleset_version).toBe('rp-main-v1');
    });
  }
});

describe('runtime edge behaviour', () => {
  it('does not call the adapter for a blocked query', async () => {
    const search = vi.fn(async () => ({ total: 0, took_ms: 0, items: [] }));
    const result = await executeRuleset({
      request: { query: 'bad word', top_k: 5 },
      adapter: { search },
      blocklist: {
        ...emptyBlocklist(),
        blocklist_version: 'gb-v9',
        blocked_queries: [{ entry_id: 'gbe_1', mode: 'exact', pattern: 'bad word' }],
      },
      ruleset: envelopeFor({
        name: 'x',
        request: { query: 'x', top_k: 1 },
        upstream: {},
        expected: {} as never,
      }),
      now: NOW,
    });
    expect(search).not.toHaveBeenCalled();
    expect(result.policy_blocked).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.blocklist_version).toBe('gb-v9');
  });

  it('over-fetches min(top_k * 2, 100)', async () => {
    const seen: number[] = [];
    const adapter: SearchAdapter = {
      async search(request) {
        seen.push(request.top_k);
        return {
          total: 1,
          took_ms: 0,
          items: [makeItem({ item_id: 'a', score: 1 })],
        };
      },
    };
    const ruleset = envelopeFor({
      name: 'x',
      request: { query: 'x', top_k: 1 },
      upstream: {},
      expected: {} as never,
    });
    await executeRuleset({
      request: { query: 'iphone', top_k: 20 },
      adapter,
      blocklist: emptyBlocklist(),
      ruleset,
      now: NOW,
    });
    await executeRuleset({
      request: { query: 'iphone', top_k: 80 },
      adapter,
      blocklist: emptyBlocklist(),
      ruleset,
      now: NOW,
    });
    expect(seen).toEqual([40, 100]);
  });

  it('produces byte-identical output for repeated execution', async () => {
    const fixture = fixtures.cases.find(
      (entry) => entry.name === 'synonym-two-way-merges-expansions',
    )!;
    const run = () =>
      executeRuleset({
        request: fixture.request,
        adapter: fixtureAdapter(fixture),
        blocklist: emptyBlocklist(),
        ruleset: envelopeFor(fixture),
        now: new Date(fixtures.now),
      });
    expect(JSON.stringify(await run())).toBe(JSON.stringify(await run()));
  });

  it('returns policy_blocked false with an empty blocklist and no rules', async () => {
    const result = await executeRuleset({
      request: { query: 'nothing', top_k: 5 },
      adapter: { search: async () => ({ total: 0, took_ms: 0, items: [] }) },
      blocklist: emptyBlocklist(),
      ruleset: envelopeFor({
        name: 'x',
        request: { query: 'x', top_k: 1 },
        upstream: {},
        expected: {} as never,
      }),
      now: NOW,
    });
    expect(result).toMatchObject({
      policy_blocked: false,
      total: 0,
      items: [],
      effective_query: 'nothing',
      expanded_queries: [],
    });
  });
});

describe('trigger matching and scheduling', () => {
  function fixture(
    query: string,
    topK: number,
    rules: FixtureCase['rules'],
    upstream: FixtureCase['upstream'],
    resolve?: FixtureCase['resolve'],
  ): FixtureCase {
    return {
      name: 'inline',
      request: { query, top_k: topK },
      rules,
      upstream,
      resolve,
      expected: {} as never,
    };
  }

  function run(caseFixture: FixtureCase) {
    return executeRuleset({
      request: caseFixture.request,
      adapter: fixtureAdapter(caseFixture),
      blocklist: emptyBlocklist(),
      ruleset: envelopeFor(caseFixture),
      now: NOW,
    });
  }

  it('matches contains against the NFKC-normalized query', async () => {
    const result = await run(
      fixture(
        'buy iPhone 16',
        3,
        [
          {
            rule_id: 'rul_contains',
            type: 'boost',
            match: { mode: 'contains', pattern: 'iPhone' },
            payload: {
              item_ids: ['a'],
              categories: [],
              brands: [],
              attr_match: {},
              mode: 'add',
              add: 2,
            },
          },
        ],
        { 'buy iPhone 16': [{ item_id: 'a', score: 1 }] },
      ),
    );
    expect(result.items[0]!.score).toBe(3);
  });

  it('matches regex against the normalized query', async () => {
    const result = await run(
      fixture(
        'iphone 16',
        3,
        [
          {
            rule_id: 'rul_regex',
            type: 'boost',
            match: { mode: 'regex', pattern: 'iphone\\s?16' },
            payload: {
              item_ids: ['a'],
              categories: [],
              brands: [],
              attr_match: {},
              mode: 'add',
              add: 1,
            },
          },
        ],
        { 'iphone 16': [{ item_id: 'a', score: 1 }] },
      ),
    );
    expect(result.items[0]!.score).toBe(2);
  });

  it('orders equal priorities by rule_id ascending', async () => {
    const result = await run(
      fixture(
        'phone',
        1,
        [
          {
            rule_id: 'rul_b',
            type: 'boost',
            match: { mode: 'any', pattern: '' },
            payload: {
              item_ids: ['a'],
              categories: [],
              brands: [],
              attr_match: {},
              mode: 'multiply',
              multiplier: 2,
            },
          },
          {
            rule_id: 'rul_a',
            type: 'boost',
            match: { mode: 'any', pattern: '' },
            payload: {
              item_ids: ['a'],
              categories: [],
              brands: [],
              attr_match: {},
              mode: 'add',
              add: 3,
            },
          },
        ],
        { phone: [{ item_id: 'a', score: 1 }] },
      ),
    );
    expect(result.items[0]!.score).toBe(8);
  });

  it('skips rules before starts_at', async () => {
    const result = await run(
      fixture(
        'phone',
        1,
        [
          {
            rule_id: 'rul_future',
            type: 'boost',
            starts_at: '2026-12-13T01:00:00.000Z',
            match: { mode: 'any', pattern: '' },
            payload: {
              item_ids: ['a'],
              categories: [],
              brands: [],
              attr_match: {},
              mode: 'add',
              add: 100,
            },
          },
        ],
        { phone: [{ item_id: 'a', score: 1 }] },
      ),
    );
    expect(result.items[0]!.score).toBe(1);
  });

  it('dedupes fallback injections against existing candidates', async () => {
    const result = await run(
      fixture(
        'phone',
        5,
        [
          {
            rule_id: 'rul_fallback',
            type: 'fallback',
            match: { mode: 'any', pattern: '' },
            payload: {
              min_results: 3,
              strategy: 'inject_items',
              fallback_item_ids: ['a', 'sku_c'],
            },
          },
        ],
        { phone: [{ item_id: 'a', score: 5 }] },
        { sku_c: { title: 'Fallback C', score: 1, category: '手机' } },
      ),
    );
    expect(result.items.map((item) => item.item_id)).toEqual(['a', 'sku_c']);
    expect(result.total).toBe(2);
  });
});
