import type { Database } from '../db/types.js';

export const BLOCKLIST_DIMENSIONS = [
  'blocked_query',
  'blocked_item',
  'blocked_shop',
  'blocked_category',
] as const;
export type BlocklistDimension = (typeof BLOCKLIST_DIMENSIONS)[number];

export interface BlocklistEntrySnapshot {
  id: string;
  dimension: BlocklistDimension;
  value: string;
  match_mode: 'exact' | 'contains';
  reason: string;
  created_by: string;
  created_at: string;
}

export interface CompiledBlocklistEnvelope {
  schema_version: '2.0';
  blocklist_version: string;
  compiled_at: string;
  blocked_queries: Array<{ entry_id: string; mode: 'exact' | 'contains'; pattern: string }>;
  blocked_items: string[];
  blocked_categories: string[];
  blocked_shops: string[];
}

/** Maps an internal entry snapshot to the frozen CONTRACTS §3.5.B.5 envelope. */
export function compileBlocklistEnvelope(input: {
  blocklist_version: string;
  compiled_at: string;
  entries: BlocklistEntrySnapshot[];
}): CompiledBlocklistEnvelope {
  const sorted = [...input.entries].sort(
    (left, right) =>
      left.dimension.localeCompare(right.dimension) || left.value.localeCompare(right.value),
  );
  return {
    schema_version: '2.0',
    blocklist_version: input.blocklist_version,
    compiled_at: input.compiled_at,
    blocked_queries: sorted
      .filter((entry) => entry.dimension === 'blocked_query')
      .map((entry) => ({ entry_id: entry.id, mode: entry.match_mode, pattern: entry.value })),
    blocked_items: sorted
      .filter((entry) => entry.dimension === 'blocked_item')
      .map((entry) => entry.value),
    blocked_categories: sorted
      .filter((entry) => entry.dimension === 'blocked_category')
      .map((entry) => entry.value),
    blocked_shops: sorted
      .filter((entry) => entry.dimension === 'blocked_shop')
      .map((entry) => entry.value),
  };
}

export function emptyBlocklistEnvelope(compiledAt: string): CompiledBlocklistEnvelope {
  return compileBlocklistEnvelope({
    blocklist_version: 'gb-v0',
    compiled_at: compiledAt,
    entries: [],
  });
}

interface ReleaseRow {
  blocklist_version: string;
  compiled_payload_json: string;
  created_at: string;
}

/** Reads the tenant's active immutable blocklist snapshot for Delivery and sandbox use. */
export async function getActiveBlocklistEnvelope(
  db: Database,
  tenantId: string,
  now: Date,
): Promise<CompiledBlocklistEnvelope> {
  const tenant = await db.get<{ active_blocklist_version: string | null }>(
    'select active_blocklist_version from tenants where id = ?',
    [tenantId],
  );
  const version = tenant?.active_blocklist_version;
  if (!version) return emptyBlocklistEnvelope(now.toISOString());
  const release = await db.get<ReleaseRow>(
    'select blocklist_version, compiled_payload_json, created_at from global_blocklist_releases where tenant_id = ? and blocklist_version = ?',
    [tenantId, version],
  );
  if (!release) return emptyBlocklistEnvelope(now.toISOString());
  let entries: BlocklistEntrySnapshot[] = [];
  try {
    const parsed = JSON.parse(release.compiled_payload_json) as {
      entries?: BlocklistEntrySnapshot[];
    };
    entries = parsed.entries ?? [];
  } catch {
    entries = [];
  }
  return compileBlocklistEnvelope({
    blocklist_version: release.blocklist_version,
    compiled_at: release.created_at,
    entries,
  });
}
