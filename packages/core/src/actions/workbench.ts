import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { decryptCredentials } from './connectors.js';
import { getActiveBlocklistEnvelope } from '../blocklist/delivery.js';
import { createAdapter } from '../connectors/index.js';
import type { SearchAdapter, SearchItem } from '../connectors/types.js';
import { normalizeSearchRequest } from '../connectors/types.js';
import { upstreamError } from '../connectors/rest-json.js';
import { invalidParams, isAppError, notFound } from '../errors.js';
import { queryHash } from '../query-hash.js';
import { detectConflicts } from '../rules/conflicts.js';
import { compileRuleset } from '../rules/compiler.js';
import {
  findRuleset,
  listRuleRows,
  safeJson,
  toConflictRule,
  toRuleSource,
} from '../rules/store.js';
import { executeRuleset } from '../runtime/engine.js';

const WORKBENCH_ROLES = ['tenant_admin', 'approver', 'operator', 'safety_operator'] as const;

interface ConnectorRow {
  id: string;
  tenant_id: string;
  name: string;
  type: 'demo' | 'rest_json' | 'elasticsearch' | 'opensearch';
  endpoint: string | null;
  config_json: string;
  credentials_encrypted: string | null;
}

const previewSchema = z.object({
  ruleset_id: z.string().min(1),
  connector_id: z.string().min(1).optional(),
  query: z.string().trim().min(1).max(256),
  top_k: z.number().int().min(1).max(100).optional().default(20),
});

const itemSearchSchema = z.object({
  connector_id: z.string().min(1),
  query: z.string().trim().min(1).max(256).optional(),
  item_id: z.string().trim().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

async function loadAdapter(ctx: ActionContext, connectorId: string): Promise<SearchAdapter> {
  const row = await ctx.db.get<ConnectorRow>(
    'select * from search_connectors where id = ? and tenant_id = ?',
    [connectorId, ctx.tenantId],
  );
  if (!row) throw notFound('Connector not found');
  return createAdapter(
    {
      type: row.type,
      endpoint: row.endpoint,
      config: safeJson(row.config_json),
      credentials: decryptCredentials(ctx.encryption, row),
    },
    { fetchImpl: ctx.fetchImpl },
  );
}

function card(item: SearchItem) {
  return {
    item_id: item.item_id,
    title: item.title,
    image_url: item.image_url,
    category: item.category,
    brand: item.brand,
    price: item.price,
    shop_id: item.shop_id,
  };
}

function buildDiff(before: SearchItem[], after: SearchItem[], blockedIds: string[]) {
  const beforeRank = new Map(before.map((item, index) => [item.item_id, index + 1]));
  const afterRank = new Map(after.map((item, index) => [item.item_id, index + 1]));
  const blocked = new Set(blockedIds);
  const promoted: Array<Record<string, unknown>> = [];
  const demoted: Array<Record<string, unknown>> = [];
  const removed: Array<Record<string, unknown>> = [];
  const blockedEntries: Array<Record<string, unknown>> = [];
  const added: Array<Record<string, unknown>> = [];

  for (const item of before) {
    const beforePosition = beforeRank.get(item.item_id)!;
    const afterPosition = afterRank.get(item.item_id);
    if (afterPosition === undefined) {
      const entry = { item_id: item.item_id, title: item.title, before_rank: beforePosition };
      if (blocked.has(item.item_id)) blockedEntries.push(entry);
      else removed.push(entry);
      continue;
    }
    if (afterPosition < beforePosition) {
      promoted.push({
        item_id: item.item_id,
        title: item.title,
        before_rank: beforePosition,
        after_rank: afterPosition,
        delta: beforePosition - afterPosition,
      });
    } else if (afterPosition > beforePosition) {
      demoted.push({
        item_id: item.item_id,
        title: item.title,
        before_rank: beforePosition,
        after_rank: afterPosition,
        delta: afterPosition - beforePosition,
      });
    }
  }
  for (const item of after) {
    if (beforeRank.has(item.item_id)) continue;
    added.push({
      item_id: item.item_id,
      title: item.title,
      after_rank: afterRank.get(item.item_id)!,
    });
  }
  return { promoted, demoted, blocked: blockedEntries, added, removed };
}

export function registerWorkbenchActions(registry: ActionRegistry): void {
  registry.register({
    name: 'workbench.searchPreview',
    roles: [...WORKBENCH_ROLES],
    scopes: ['rules:write'],
    input: previewSchema,
    async handler(input, ctx) {
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const connectorId = input.connector_id ?? ruleset.connector_id;
      if (!connectorId) {
        throw invalidParams('A search connector is required for preview', {
          fieldErrors: {
            connector_id: ['Configure a connector on the rule set or pass connector_id'],
          },
        });
      }
      const adapter = await loadAdapter(ctx, connectorId);
      const blocklist = await getActiveBlocklistEnvelope(ctx.db, ctx.tenantId, ctx.now);

      const baseline = await adapter.search(
        normalizeSearchRequest({ query: input.query, top_k: input.top_k }),
      );

      const rows = await listRuleRows(ctx.db, ctx.tenantId, ruleset.id);
      const conflicts = detectConflicts(rows.map(toConflictRule), { now: ctx.now, blocklist });
      const envelope = compileRuleset({
        ruleset_id: ruleset.id,
        ruleset_slug: ruleset.slug,
        ruleset_version: ruleset.active_ruleset_version ?? 'draft',
        status: 'draft',
        compiled_at: ctx.now.toISOString(),
        rules: rows.map(toRuleSource),
      });

      const after = await executeRuleset({
        request: { query: input.query, top_k: input.top_k ?? 20 },
        adapter,
        blocklist,
        ruleset: envelope,
        now: ctx.now,
      });

      return {
        ruleset_id: ruleset.id,
        query: input.query,
        query_hash: queryHash(input.query),
        ruleset_version: envelope.ruleset_version,
        blocklist_version: blocklist.blocklist_version,
        simulated_mode: after.simulated_mode,
        policy_blocked: after.policy_blocked,
        effective_query: after.effective_query,
        expanded_queries: after.expanded_queries,
        before_items: baseline.items,
        after_items: after.items,
        diff: buildDiff(baseline.items, after.items, after.blocked_item_ids),
        conflicts: { blocking: conflicts.blocking, warnings: conflicts.warnings },
        warnings: after.warnings,
      };
    },
  });

  registry.register({
    name: 'workbench.itemSearch',
    roles: [...WORKBENCH_ROLES],
    scopes: ['rules:write'],
    input: itemSearchSchema,
    async handler(input, ctx) {
      if (!input.query && !input.item_id) {
        throw invalidParams('query or item_id is required', {
          fieldErrors: { query: ['Provide a keyword or an exact item_id'] },
        });
      }
      const adapter = await loadAdapter(ctx, input.connector_id);
      try {
        if (input.item_id) {
          let items: SearchItem[] = [];
          if (adapter.resolveItemIds) {
            items = await adapter.resolveItemIds([input.item_id]);
          }
          if (items.length === 0) {
            const response = await adapter.search(
              normalizeSearchRequest({ query: input.item_id, top_k: input.limit }),
            );
            items = response.items.filter((item) => item.item_id === input.item_id);
          }
          return { items: items.slice(0, input.limit).map(card) };
        }
        const response = await adapter.search(
          normalizeSearchRequest({ query: input.query, top_k: input.limit }),
        );
        return { items: response.items.slice(0, input.limit).map(card) };
      } catch (error) {
        if (isAppError(error)) throw error;
        throw upstreamError(error);
      }
    },
  });
}
