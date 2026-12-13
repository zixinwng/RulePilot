import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { appendAudit } from './audit.js';
import {
  BLOCKLIST_DIMENSIONS,
  type BlocklistDimension,
  type BlocklistEntrySnapshot,
} from '../blocklist/delivery.js';
import type { Database } from '../db/types.js';
import { AppError, invalidParams, notFound } from '../errors.js';
import { randomId } from '../ids.js';
import { searchlabSignature } from '../signing.js';

interface EntryRow {
  id: string;
  tenant_id: string;
  dimension: BlocklistDimension;
  value: string;
  match_mode: 'exact' | 'contains';
  reason: string;
  created_by: string;
  created_at: string;
  removed_at: string | null;
  removed_by: string | null;
}

interface ReleaseRow {
  blocklist_version: string;
  tenant_id: string;
  seq: number;
  compiled_payload_json: string;
  entry_ids_json: string;
  reason: string;
  actor_id: string;
  created_at: string;
}

interface GatewayLinkRow {
  id: string;
  endpoint: string;
  token_encrypted: string | null;
}

const ENTRY_ROLES = ['tenant_admin', 'safety_operator'] as const;

const dimension = z.enum(BLOCKLIST_DIMENSIONS);
const reason = z.string().trim().min(5).max(500);
const matchMode = z.enum(['exact', 'contains']);

const addSchema = z.object({
  dimension,
  value: z.string().trim().min(1).max(256),
  match_mode: matchMode.optional(),
  reason,
});

const removeSchema = z.object({
  id: z.string().min(1),
  reason,
});

const changeSchema = z.object({
  action: z.enum(['add', 'remove']),
  id: z.string().min(1).optional(),
  dimension: dimension.optional(),
  value: z.string().trim().min(1).max(256).optional(),
  match_mode: matchMode.optional(),
});

const emergencySchema = z.object({
  reason,
  changes: z.array(changeSchema).min(1).max(100),
});

const rollbackSchema = z.object({
  blocklist_version: z
    .string()
    .trim()
    .regex(/^gb-v\d+$/, 'blocklist_version must look like gb-v<seq>'),
  reason,
});

function mapEntry(row: EntryRow) {
  return {
    id: row.id,
    dimension: row.dimension,
    value: row.value,
    match_mode: row.match_mode,
    reason: row.reason,
    created_by: row.created_by,
    created_at: row.created_at,
  };
}

function resolveMatchMode(
  dimensionValue: BlocklistDimension,
  requested: 'exact' | 'contains' | undefined,
): 'exact' | 'contains' {
  if (dimensionValue === 'blocked_query') return requested ?? 'contains';
  if (requested && requested !== 'exact') {
    throw invalidParams('Only blocked_query supports contains matching', {
      fieldErrors: {
        match_mode: ['blocked query entries support exact or contains; other dimensions are exact'],
      },
    });
  }
  return 'exact';
}

async function loadActiveEntries(db: Database, tenantId: string): Promise<EntryRow[]> {
  return db.all<EntryRow>(
    'select * from global_blocklist_entries where tenant_id = ? and removed_at is null order by created_at asc, id asc',
    [tenantId],
  );
}

function snapshot(row: EntryRow): BlocklistEntrySnapshot {
  return {
    id: row.id,
    dimension: row.dimension,
    value: row.value,
    match_mode: row.match_mode,
    reason: row.reason,
    created_by: row.created_by,
    created_at: row.created_at,
  };
}

async function createRelease(
  ctx: ActionContext,
  entries: EntryRow[],
  reasonText: string,
): Promise<{ blocklist_version: string; previous_version: string; entries: EntryRow[] }> {
  const tenant = await ctx.db.get<{
    next_blocklist_seq: number;
    active_blocklist_version: string | null;
  }>('select next_blocklist_seq, active_blocklist_version from tenants where id = ?', [
    ctx.tenantId,
  ]);
  const previous = tenant?.active_blocklist_version ?? 'gb-v0';
  const seq = (tenant?.next_blocklist_seq ?? 0) + 1;
  const version = `gb-v${seq}`;
  const payload = { entries: entries.map(snapshot) };
  await ctx.db.run(
    `insert into global_blocklist_releases
      (blocklist_version, tenant_id, seq, compiled_payload_json, entry_ids_json, reason, actor_id, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      version,
      ctx.tenantId,
      seq,
      JSON.stringify(payload),
      JSON.stringify(entries.map((entry) => entry.id)),
      reasonText,
      ctx.actor.id,
      ctx.now.toISOString(),
    ],
  );
  await ctx.db.run(
    'update tenants set next_blocklist_seq = ?, active_blocklist_version = ? where id = ?',
    [seq, version, ctx.tenantId],
  );
  return { blocklist_version: version, previous_version: previous, entries };
}

interface CacheInvalidation {
  status: 'sent' | 'failed' | 'skipped';
  delivery_id?: string;
  error?: string;
}

async function notifyGateway(ctx: ActionContext, version: string): Promise<CacheInvalidation> {
  const link = await ctx.db.get<GatewayLinkRow>(
    "select id, endpoint, token_encrypted from sister_links where tenant_id = ? and type = 'searchgateway' and enabled = 1 limit 1",
    [ctx.tenantId],
  );
  if (!link) return { status: 'skipped' };
  const deliveryId = randomId('whd');
  const body = JSON.stringify({
    event: 'blocklist.updated',
    blocklist_version: version,
    published_at: ctx.now.toISOString(),
  });
  const secret = link.token_encrypted ? (ctx.encryption?.decrypt(link.token_encrypted) ?? '') : '';
  const url = `${link.endpoint.replace(/\/+$/, '')}/internal/cache/invalidate`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await (ctx.fetchImpl ?? fetch)(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-searchlab-signature': searchlabSignature(secret, body),
        'x-searchlab-delivery-id': deliveryId,
      },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Gateway responded ${response.status}`);
    return { status: 'sent', delivery_id: deliveryId };
  } catch (error) {
    const message =
      (error as { name?: string } | undefined)?.name === 'AbortError'
        ? 'Gateway invalidation timed out'
        : 'Gateway invalidation failed';
    await appendAudit(ctx.db, {
      tenantId: ctx.tenantId,
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
      action: 'blocklist.cache_invalidation_failed',
      targetType: 'link',
      targetId: link.id,
      detail: { blocklist_version: version, delivery_id: deliveryId, error: message },
      now: ctx.now,
    });
    return { status: 'failed', delivery_id: deliveryId, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

export function registerBlocklistActions(registry: ActionRegistry): void {
  registry.register({
    name: 'blocklist.list',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: z.object({}),
    async handler(_input, ctx) {
      const tenant = await ctx.db.get<{ active_blocklist_version: string | null }>(
        'select active_blocklist_version from tenants where id = ?',
        [ctx.tenantId],
      );
      const entries = await loadActiveEntries(ctx.db, ctx.tenantId);
      return {
        blocklist_version: tenant?.active_blocklist_version ?? 'gb-v0',
        items: entries.map(mapEntry),
      };
    },
  });

  registry.register({
    name: 'blocklist.add',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: addSchema,
    audit: {
      targetType: 'blocklist_entry',
      targetId: (result) => (result as { entry: { id: string } }).entry.id,
      detail: (result) => {
        const body = result as {
          previous_version: string;
          blocklist_version: string;
          reason: string;
          entry: { dimension: string; value: string };
        };
        return {
          previous_version: body.previous_version,
          new_version: body.blocklist_version,
          reason: body.reason,
          dimension: body.entry.dimension,
          value: body.entry.value,
        };
      },
    },
    async handler(input, ctx) {
      const matchMode = resolveMatchMode(input.dimension, input.match_mode);
      const active = await loadActiveEntries(ctx.db, ctx.tenantId);
      if (
        active.some((entry) => entry.dimension === input.dimension && entry.value === input.value)
      ) {
        throw new AppError('conflict', 409, 'Entry already exists in the active blocklist');
      }
      const row: EntryRow = {
        id: randomId('gbe'),
        tenant_id: ctx.tenantId,
        dimension: input.dimension,
        value: input.value,
        match_mode: matchMode,
        reason: input.reason,
        created_by: ctx.actor.id,
        created_at: ctx.now.toISOString(),
        removed_at: null,
        removed_by: null,
      };
      await ctx.db.run(
        `insert into global_blocklist_entries
          (id, tenant_id, dimension, value, match_mode, reason, created_by, created_at, removed_at, removed_by)
         values (?, ?, ?, ?, ?, ?, ?, ?, null, null)`,
        [
          row.id,
          row.tenant_id,
          row.dimension,
          row.value,
          row.match_mode,
          row.reason,
          row.created_by,
          row.created_at,
        ],
      );
      const release = await createRelease(ctx, [...active, row], input.reason);
      const cache = await notifyGateway(ctx, release.blocklist_version);
      return {
        entry: mapEntry(row),
        blocklist_version: release.blocklist_version,
        previous_version: release.previous_version,
        reason: input.reason,
        cache_invalidation: cache,
      };
    },
  });

  registry.register({
    name: 'blocklist.remove',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: removeSchema,
    audit: {
      targetType: 'blocklist_entry',
      targetId: (result) => (result as { entry: { id: string } }).entry.id,
      detail: (result) => {
        const body = result as {
          previous_version: string;
          blocklist_version: string;
          reason: string;
        };
        return {
          previous_version: body.previous_version,
          new_version: body.blocklist_version,
          reason: body.reason,
        };
      },
    },
    async handler(input, ctx) {
      const row = await ctx.db.get<EntryRow>(
        'select * from global_blocklist_entries where id = ? and tenant_id = ? and removed_at is null',
        [input.id, ctx.tenantId],
      );
      if (!row) throw notFound('Blocklist entry not found');
      await ctx.db.run(
        'update global_blocklist_entries set removed_at = ?, removed_by = ? where id = ? and tenant_id = ?',
        [ctx.now.toISOString(), ctx.actor.id, input.id, ctx.tenantId],
      );
      const active = await loadActiveEntries(ctx.db, ctx.tenantId);
      const release = await createRelease(ctx, active, input.reason);
      const cache = await notifyGateway(ctx, release.blocklist_version);
      return {
        entry: mapEntry({ ...row, removed_at: ctx.now.toISOString(), removed_by: ctx.actor.id }),
        blocklist_version: release.blocklist_version,
        previous_version: release.previous_version,
        reason: input.reason,
        cache_invalidation: cache,
      };
    },
  });

  registry.register({
    name: 'blocklist.publishEmergency',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: emergencySchema,
    audit: {
      targetType: 'blocklist_release',
      targetId: (result) => (result as { blocklist_version: string }).blocklist_version,
      detail: (result) => {
        const body = result as {
          previous_version: string;
          blocklist_version: string;
          reason: string;
          changes: number;
        };
        return {
          previous_version: body.previous_version,
          new_version: body.blocklist_version,
          reason: body.reason,
          changes: body.changes,
        };
      },
    },
    async handler(input, ctx) {
      const active = await loadActiveEntries(ctx.db, ctx.tenantId);
      const working = [...active];
      const pendingAdds: EntryRow[] = [];
      const pendingRemoves: EntryRow[] = [];

      for (const change of input.changes) {
        if (change.action === 'add') {
          if (!change.dimension || !change.value) {
            throw invalidParams('dimension and value are required for blocklist additions', {
              fieldErrors: { changes: ['dimension and value are required for add'] },
            });
          }
          const matchMode = resolveMatchMode(change.dimension, change.match_mode);
          if (
            working.some(
              (entry) => entry.dimension === change.dimension && entry.value === change.value,
            )
          ) {
            throw new AppError(
              'conflict',
              409,
              `Duplicate blocklist entry: ${change.dimension}:${change.value}`,
            );
          }
          const row: EntryRow = {
            id: randomId('gbe'),
            tenant_id: ctx.tenantId,
            dimension: change.dimension,
            value: change.value,
            match_mode: matchMode,
            reason: input.reason,
            created_by: ctx.actor.id,
            created_at: ctx.now.toISOString(),
            removed_at: null,
            removed_by: null,
          };
          pendingAdds.push(row);
          working.push(row);
          continue;
        }
        const target = change.id
          ? working.find((entry) => entry.id === change.id)
          : working.find(
              (entry) => entry.dimension === change.dimension && entry.value === change.value,
            );
        if (!target) throw notFound('Blocklist entry not found');
        pendingRemoves.push(target);
        working.splice(working.indexOf(target), 1);
      }

      for (const row of pendingAdds) {
        await ctx.db.run(
          `insert into global_blocklist_entries
            (id, tenant_id, dimension, value, match_mode, reason, created_by, created_at, removed_at, removed_by)
           values (?, ?, ?, ?, ?, ?, ?, ?, null, null)`,
          [
            row.id,
            row.tenant_id,
            row.dimension,
            row.value,
            row.match_mode,
            row.reason,
            row.created_by,
            row.created_at,
          ],
        );
      }
      for (const row of pendingRemoves) {
        await ctx.db.run(
          'update global_blocklist_entries set removed_at = ?, removed_by = ? where id = ? and tenant_id = ?',
          [ctx.now.toISOString(), ctx.actor.id, row.id, ctx.tenantId],
        );
      }
      const release = await createRelease(ctx, working, input.reason);
      const cache = await notifyGateway(ctx, release.blocklist_version);
      return {
        blocklist_version: release.blocklist_version,
        previous_version: release.previous_version,
        reason: input.reason,
        changes: input.changes.length,
        entries: release.entries.map(mapEntry),
        cache_invalidation: cache,
      };
    },
  });

  registry.register({
    name: 'blocklist.rollback',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: rollbackSchema,
    audit: {
      targetType: 'blocklist_release',
      targetId: (result) => (result as { blocklist_version: string }).blocklist_version,
      detail: (result) => {
        const body = result as {
          previous_version: string;
          blocklist_version: string;
          source_version: string;
          reason: string;
        };
        return {
          previous_version: body.previous_version,
          new_version: body.blocklist_version,
          source_version: body.source_version,
          reason: body.reason,
        };
      },
    },
    async handler(input, ctx) {
      const release = await ctx.db.get<ReleaseRow>(
        'select * from global_blocklist_releases where tenant_id = ? and blocklist_version = ?',
        [ctx.tenantId, input.blocklist_version],
      );
      if (!release) throw notFound('Blocklist version not found');
      let snapshots: BlocklistEntrySnapshot[] = [];
      try {
        snapshots =
          (JSON.parse(release.compiled_payload_json) as { entries?: BlocklistEntrySnapshot[] })
            .entries ?? [];
      } catch {
        snapshots = [];
      }
      const active = await loadActiveEntries(ctx.db, ctx.tenantId);
      for (const row of active) {
        await ctx.db.run(
          'update global_blocklist_entries set removed_at = ?, removed_by = ? where id = ? and tenant_id = ?',
          [ctx.now.toISOString(), ctx.actor.id, row.id, ctx.tenantId],
        );
      }
      const restored: EntryRow[] = snapshots.map((entry) => ({
        id: randomId('gbe'),
        tenant_id: ctx.tenantId,
        dimension: entry.dimension,
        value: entry.value,
        match_mode: entry.match_mode,
        reason: entry.reason,
        created_by: ctx.actor.id,
        created_at: ctx.now.toISOString(),
        removed_at: null,
        removed_by: null,
      }));
      for (const row of restored) {
        await ctx.db.run(
          `insert into global_blocklist_entries
            (id, tenant_id, dimension, value, match_mode, reason, created_by, created_at, removed_at, removed_by)
           values (?, ?, ?, ?, ?, ?, ?, ?, null, null)`,
          [
            row.id,
            row.tenant_id,
            row.dimension,
            row.value,
            row.match_mode,
            row.reason,
            row.created_by,
            row.created_at,
          ],
        );
      }
      const next = await createRelease(ctx, restored, input.reason);
      const cache = await notifyGateway(ctx, next.blocklist_version);
      return {
        blocklist_version: next.blocklist_version,
        previous_version: next.previous_version,
        source_version: input.blocklist_version,
        reason: input.reason,
        entries: next.entries.map(mapEntry),
        cache_invalidation: cache,
      };
    },
  });

  registry.register({
    name: 'blocklist.versions',
    roles: [...ENTRY_ROLES],
    scopes: [],
    input: z.object({}),
    async handler(_input, ctx) {
      const rows = await ctx.db.all<ReleaseRow>(
        'select * from global_blocklist_releases where tenant_id = ? order by seq desc',
        [ctx.tenantId],
      );
      return {
        items: rows.map((row) => {
          let entryCount = 0;
          try {
            entryCount = (
              (JSON.parse(row.compiled_payload_json) as { entries?: unknown[] }).entries ?? []
            ).length;
          } catch {
            entryCount = 0;
          }
          return {
            blocklist_version: row.blocklist_version,
            seq: row.seq,
            reason: row.reason,
            actor_id: row.actor_id,
            entry_count: entryCount,
            created_at: row.created_at,
          };
        }),
      };
    },
  });
}
