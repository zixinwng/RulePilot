import type { CompiledBlocklistEnvelope } from '../blocklist/delivery.js';
import type { SearchAdapter, SearchItem, SearchRequest } from '../connectors/types.js';
import { normalizeQuery } from '../query-hash.js';
import type { CompiledRule, CompiledRulesetEnvelope } from '../rules/compiler.js';
import { inspectRegex } from '../rules/regex-safety.js';

export interface RuntimeWarning {
  code: string;
  rule_id?: string;
  item_id?: string;
  detail?: Record<string, unknown>;
}

export interface RuntimeResult {
  items: SearchItem[];
  total: number;
  policy_blocked: boolean;
  blocklist_version: string;
  ruleset_version: string;
  effective_query: string;
  expanded_queries: string[];
  warnings: RuntimeWarning[];
  simulated_mode: 'connector_query' | 'local_rerank';
  blocked_item_ids: string[];
}

export interface ExecuteRulesetInput {
  request: { query: string; top_k: number };
  ruleset: CompiledRulesetEnvelope;
  blocklist: CompiledBlocklistEnvelope;
  adapter: SearchAdapter;
  now: Date;
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isActive(rule: CompiledRule, nowMs: number): boolean {
  if (rule.starts_at) {
    const start = Date.parse(rule.starts_at);
    if (Number.isFinite(start) && start > nowMs) return false;
  }
  if (rule.expires_at) {
    const expiry = Date.parse(rule.expires_at);
    if (Number.isFinite(expiry) && expiry <= nowMs) return false;
  }
  return true;
}

function matchesRule(
  rule: CompiledRule,
  normalizedQuery: string,
  warnings: RuntimeWarning[],
): boolean {
  switch (rule.match.mode) {
    case 'any':
      return true;
    case 'exact':
      return normalizeQuery(rule.match.pattern) === normalizedQuery;
    case 'contains':
      return normalizedQuery.includes(normalizeQuery(rule.match.pattern));
    case 'regex': {
      const inspection = inspectRegex(rule.match.pattern);
      if (!inspection.safe) {
        warnings.push({
          code: inspection.code,
          rule_id: rule.rule_id,
          detail: { reason: inspection.reason },
        });
        return false;
      }
      try {
        return new RegExp(rule.match.pattern).test(normalizedQuery);
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

function itemMatches(
  item: SearchItem,
  payload: Record<string, unknown>,
  includeShops: boolean,
): boolean {
  const itemIds = asStrings(payload.item_ids);
  if (itemIds.length > 0 && itemIds.includes(item.item_id)) return true;
  const categories = asStrings(payload.categories);
  if (categories.length > 0 && categories.includes(item.category)) return true;
  const brands = asStrings(payload.brands);
  if (brands.length > 0 && brands.includes(item.brand)) return true;
  if (includeShops) {
    const shops = asStrings(payload.shops);
    if (shops.length > 0 && shops.includes(item.shop_id)) return true;
  }
  const attrMatch = asRecord(payload.attr_match);
  for (const key of Object.keys(attrMatch)) {
    const expected = attrMatch[key];
    const actual = item.attributes[key];
    const expectedValues = Array.isArray(expected) ? expected.map(String) : [String(expected)];
    if (expectedValues.includes(String(actual))) return true;
  }
  return false;
}

function isGloballyBlocked(item: SearchItem, blocklist: CompiledBlocklistEnvelope): boolean {
  return (
    blocklist.blocked_items.includes(item.item_id) ||
    blocklist.blocked_categories.includes(item.category) ||
    blocklist.blocked_shops.includes(item.shop_id)
  );
}

function cloneItem(item: SearchItem): SearchItem {
  return { ...item, attributes: { ...item.attributes }, raw: { ...item.raw } };
}

function adapterRequest(query: string, topK: number): SearchRequest {
  return {
    query,
    top_k: topK,
    offset: 0,
    filters: {},
    boost_clauses: [],
    exclude_item_ids: [],
    user_context: {},
    extra: {},
  };
}

export async function executeRuleset(input: ExecuteRulesetInput): Promise<RuntimeResult> {
  const { request, ruleset, blocklist, adapter, now } = input;
  const topK = Math.max(1, Math.trunc(request.top_k));
  const normalized = normalizeQuery(request.query);
  const warnings: RuntimeWarning[] = [];
  const blockedItemIds = new Set<string>();

  const blockedQuery = blocklist.blocked_queries.some((entry) =>
    entry.mode === 'exact'
      ? normalizeQuery(entry.pattern) === normalized
      : normalized.includes(normalizeQuery(entry.pattern)),
  );
  if (blockedQuery) {
    return {
      items: [],
      total: 0,
      policy_blocked: true,
      blocklist_version: blocklist.blocklist_version,
      ruleset_version: ruleset.ruleset_version,
      effective_query: request.query,
      expanded_queries: [],
      warnings,
      simulated_mode: 'local_rerank',
      blocked_item_ids: [],
    };
  }

  const nowMs = now.getTime();
  const matching = ruleset.rules
    .filter((rule) => isActive(rule, nowMs) && matchesRule(rule, normalized, warnings))
    .sort(
      (left, right) => right.priority - left.priority || left.rule_id.localeCompare(right.rule_id),
    );

  const rewrite = matching.find((rule) => rule.type === 'rewrite');
  const effectiveQuery =
    rewrite && typeof rewrite.payload.target_query === 'string'
      ? rewrite.payload.target_query
      : request.query;
  const effectiveNormalized = normalizeQuery(effectiveQuery);

  const expandedQueries: string[] = [];
  const seenExpansion = new Set<string>();
  for (const rule of matching) {
    if (rule.type !== 'synonym') continue;
    const direction = rule.payload.direction === 'one_way' ? 'one_way' : 'two_way';
    const terms = asStrings(rule.payload.terms);
    if (terms.length < 2) continue;
    const normalizedTerms = terms.map((term) => normalizeQuery(term));
    const source = normalizedTerms[0]!;
    const triggered =
      direction === 'one_way'
        ? effectiveNormalized.includes(source)
        : normalizedTerms.some((term) => effectiveNormalized.includes(term));
    if (!triggered) continue;
    terms.forEach((term, index) => {
      if (direction === 'one_way' && index === 0) return;
      if (direction === 'two_way' && normalizedTerms[index] === effectiveNormalized) return;
      const key = normalizeQuery(term);
      if (key === effectiveNormalized || seenExpansion.has(key)) return;
      seenExpansion.add(key);
      expandedQueries.push(term);
    });
  }

  const upstreamLimit = Math.min(topK * 2, 100);
  const order = new Map<string, number>();
  let candidates: SearchItem[] = [];

  const merge = (items: SearchItem[]) => {
    for (const raw of items) {
      const existing = candidates.find((item) => item.item_id === raw.item_id);
      if (existing) {
        if (raw.score > existing.score) existing.score = raw.score;
        continue;
      }
      const item = cloneItem(raw);
      order.set(item.item_id, order.size);
      candidates.push(item);
    }
  };

  const primary = await adapter.search(adapterRequest(effectiveQuery, upstreamLimit));
  merge(primary.items);
  for (const expansion of expandedQueries.slice(0, 3)) {
    const response = await adapter.search(adapterRequest(expansion, upstreamLimit));
    merge(response.items);
  }

  candidates = candidates.filter((item) => {
    if (isGloballyBlocked(item, blocklist)) {
      blockedItemIds.add(item.item_id);
      return false;
    }
    return true;
  });
  const pool = new Map(candidates.map((item) => [item.item_id, item]));
  const globallyBlocked = new Set(blockedItemIds);

  for (const rule of matching) {
    if (rule.type !== 'block') continue;
    candidates = candidates.filter((item) => {
      if (!itemMatches(item, rule.payload, true)) return true;
      blockedItemIds.add(item.item_id);
      return false;
    });
  }

  const resolveMissing = async (ids: string[]): Promise<Map<string, SearchItem>> => {
    const resolved = new Map<string, SearchItem>();
    if (ids.length === 0 || !adapter.resolveItemIds) return resolved;
    const items = await adapter.resolveItemIds(ids);
    for (const item of items) resolved.set(item.item_id, item);
    return resolved;
  };

  for (const rule of matching) {
    if (rule.type !== 'fallback') continue;
    const minResults = typeof rule.payload.min_results === 'number' ? rule.payload.min_results : 1;
    if (candidates.length >= minResults) continue;
    if (
      rule.payload.strategy === 'fallback_query' &&
      typeof rule.payload.fallback_query === 'string'
    ) {
      const response = await adapter.search(
        adapterRequest(rule.payload.fallback_query, upstreamLimit),
      );
      let added = false;
      for (const raw of response.items) {
        if (candidates.some((item) => item.item_id === raw.item_id)) continue;
        if (isGloballyBlocked(raw, blocklist)) {
          blockedItemIds.add(raw.item_id);
          continue;
        }
        const item = cloneItem(raw);
        order.set(item.item_id, order.size);
        candidates.push(item);
        pool.set(item.item_id, item);
        added = true;
      }
      if (added) {
        warnings.push({ code: 'fallback_secondary_recall', rule_id: rule.rule_id });
      }
      continue;
    }
    const fallbackIds = asStrings(rule.payload.fallback_item_ids);
    const missing = fallbackIds.filter(
      (id) => !pool.has(id) && !candidates.some((item) => item.item_id === id),
    );
    const resolved = await resolveMissing(missing);
    for (const id of fallbackIds) {
      if (globallyBlocked.has(id)) continue;
      const existing = candidates.find((item) => item.item_id === id);
      if (existing) continue;
      const item = pool.get(id) ?? resolved.get(id);
      if (!item) {
        warnings.push({ code: 'fallback_item_missing', rule_id: rule.rule_id, item_id: id });
        continue;
      }
      if (isGloballyBlocked(item, blocklist)) {
        blockedItemIds.add(id);
        globallyBlocked.add(id);
        continue;
      }
      const injected = cloneItem(item);
      order.set(injected.item_id, order.size);
      candidates.push(injected);
      pool.set(injected.item_id, injected);
    }
  }

  const demoted = new Set<string>();
  for (const rule of matching) {
    if (rule.type !== 'boost' && rule.type !== 'bury') continue;
    for (const item of candidates) {
      if (!itemMatches(item, rule.payload, false)) continue;
      if (rule.type === 'boost') {
        if (rule.payload.mode === 'multiply' && typeof rule.payload.multiplier === 'number') {
          item.score *= rule.payload.multiplier;
        } else if (rule.payload.mode === 'add' && typeof rule.payload.add === 'number') {
          item.score += rule.payload.add;
        }
      } else if (rule.payload.mode === 'multiply' && typeof rule.payload.multiplier === 'number') {
        item.score *= rule.payload.multiplier;
      } else if (rule.payload.mode === 'demote_to_bottom') {
        demoted.add(item.item_id);
      }
    }
  }

  for (const item of candidates) item.score = round6(item.score);
  candidates.sort((left, right) => {
    const leftDemoted = demoted.has(left.item_id) ? 1 : 0;
    const rightDemoted = demoted.has(right.item_id) ? 1 : 0;
    if (leftDemoted !== rightDemoted) return leftDemoted - rightDemoted;
    if (right.score !== left.score) return right.score - left.score;
    return (order.get(left.item_id) ?? 0) - (order.get(right.item_id) ?? 0);
  });

  const pinPositions = new Map<string, number>();
  for (const rule of matching) {
    if (rule.type !== 'pin') continue;
    const pins = Array.isArray(rule.payload.pins) ? rule.payload.pins : [];
    for (const pinned of pins) {
      if (!pinned || typeof pinned !== 'object') continue;
      const itemId = (pinned as { item_id?: unknown }).item_id;
      const position = (pinned as { position?: unknown }).position;
      if (typeof itemId !== 'string' || typeof position !== 'number') continue;
      const current = pinPositions.get(itemId);
      if (current === undefined || position < current) pinPositions.set(itemId, position);
    }
  }
  if (pinPositions.size > 0) {
    const pins = [...pinPositions.entries()]
      .map(([itemId, position]) => ({ itemId, position }))
      .sort(
        (left, right) => left.position - right.position || left.itemId.localeCompare(right.itemId),
      );
    const missing = pins
      .filter(
        (pin) => !candidates.some((item) => item.item_id === pin.itemId) && !pool.has(pin.itemId),
      )
      .map((pin) => pin.itemId);
    const resolved = await resolveMissing(missing);
    for (const pin of pins) {
      if (globallyBlocked.has(pin.itemId)) {
        warnings.push({
          code: 'pin_globally_blocked',
          item_id: pin.itemId,
          detail: { position: pin.position },
        });
        continue;
      }
      const item =
        candidates.find((entry) => entry.item_id === pin.itemId) ??
        pool.get(pin.itemId) ??
        resolved.get(pin.itemId);
      if (!item) {
        warnings.push({
          code: 'pin_missing',
          item_id: pin.itemId,
          detail: { position: pin.position },
        });
        continue;
      }
      if (isGloballyBlocked(item, blocklist)) {
        blockedItemIds.add(item.item_id);
        warnings.push({
          code: 'pin_globally_blocked',
          item_id: pin.itemId,
          detail: { position: pin.position },
        });
        candidates = candidates.filter((entry) => entry.item_id !== pin.itemId);
        continue;
      }
      const pinned = cloneItem(item);
      pinned.score = round6(pinned.score);
      candidates = candidates.filter((entry) => entry.item_id !== pin.itemId);
      const index = Math.min(Math.max(pin.position - 1, 0), candidates.length);
      candidates.splice(index, 0, pinned);
    }
  }

  const total = candidates.length;
  const items = candidates
    .slice(0, topK)
    .map((item, index) => ({ ...cloneItem(item), rank: index + 1 }));
  return {
    items,
    total,
    policy_blocked: false,
    blocklist_version: blocklist.blocklist_version,
    ruleset_version: ruleset.ruleset_version,
    effective_query: effectiveQuery,
    expanded_queries: expandedQueries,
    warnings,
    simulated_mode:
      effectiveQuery !== request.query || expandedQueries.length > 0
        ? 'connector_query'
        : 'local_rerank',
    blocked_item_ids: [...blockedItemIds],
  };
}
