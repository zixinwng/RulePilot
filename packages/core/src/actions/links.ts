import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { appendAudit } from './audit.js';
import { getActiveBlocklistEnvelope } from '../blocklist/delivery.js';
import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { AppError, invalidParams, notFound } from '../errors.js';
import { randomId } from '../ids.js';
import { assertEndpoint } from '../connectors/rest-json.js';
import { searchlabSignature } from '../signing.js';

const LINK_TYPES = ['caseloop', 'queryjudge', 'trafficlab', 'searchgateway'] as const;
type LinkType = (typeof LINK_TYPES)[number];

const createSchema = z.object({
  type: z.enum(LINK_TYPES),
  name: z.string().trim().min(1).max(128),
  endpoint: z.string().trim().min(1),
  token: z.string().min(1).optional().nullable(),
  config: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(128).optional(),
  endpoint: z.string().trim().min(1).optional(),
  token: z.string().min(1).optional().nullable(),
  config: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

interface LinkRow {
  id: string;
  tenant_id: string;
  type: LinkType;
  name: string;
  endpoint: string;
  token_encrypted: string | null;
  config_json: string;
  enabled: number;
  last_checked_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

function safeJson(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function mapLink(row: LinkRow) {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    endpoint: row.endpoint,
    config: safeJson(row.config_json),
    enabled: row.enabled === 1,
    has_token: Boolean(row.token_encrypted),
    last_checked_at: row.last_checked_at,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function requireEncryption(encryption: Encryption | undefined): Encryption {
  if (!encryption) throw new AppError('internal_error', 500, 'Encryption is not configured');
  return encryption;
}

function validateConfig(type: LinkType, config: Record<string, unknown>): Record<string, unknown> {
  const fieldErrors: Record<string, string[]> = {};
  if (type === 'queryjudge') {
    if (typeof config.gate_project_id !== 'string' || config.gate_project_id.trim() === '') {
      fieldErrors.gate_project_id = ['gate_project_id is required for QueryJudge links'];
    }
  }
  if (config.all_decisions !== undefined && typeof config.all_decisions !== 'boolean') {
    fieldErrors.all_decisions = ['all_decisions must be a boolean'];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw invalidParams('Invalid link configuration', { fieldErrors });
  }
  return config;
}

async function findLink(db: Database, tenantId: string, id: string): Promise<LinkRow> {
  const row = await db.get<LinkRow>('select * from sister_links where id = ? and tenant_id = ?', [id, tenantId]);
  if (!row) throw notFound('Sister link not found');
  return row;
}

async function assertNoEnabledDuplicate(
  db: Database,
  tenantId: string,
  type: LinkType,
  enabled: boolean,
  excludeId?: string,
): Promise<void> {
  if (!enabled) return;
  const row = await db.get<{ id: string }>(
    `select id from sister_links where tenant_id = ? and type = ? and enabled = 1 ${excludeId ? 'and id <> ?' : ''} limit 1`,
    excludeId ? [tenantId, type, excludeId] : [tenantId, type],
  );
  if (row) {
    throw new AppError('duplicate_link_type', 409, `An enabled ${type} link already exists`);
  }
}

async function healthCheck(
  row: LinkRow,
  encryption: Encryption | undefined,
  fetchImpl: typeof fetch,
  now: Date,
): Promise<{ status: 'connected' | 'error'; last_checked_at: string; error?: string }> {
  let token: string | null = null;
  if (row.token_encrypted) {
    token = requireEncryption(encryption).decrypt(row.token_encrypted);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(row.endpoint, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: controller.signal,
    });
    const lastChecked = now.toISOString();
    if (response.ok) {
      return { status: 'connected', last_checked_at: lastChecked };
    }
    return {
      status: 'error',
      last_checked_at: lastChecked,
      error: `Health check returned ${response.status}`,
    };
  } catch (error) {
    const lastChecked = now.toISOString();
    const name = (error as { name?: string } | undefined)?.name;
    return {
      status: 'error',
      last_checked_at: lastChecked,
      error: name === 'AbortError' ? 'Health check timed out' : 'Health check failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function registerLinkActions(registry: ActionRegistry): void {
  registry.register({
    name: 'link.create',
    roles: ['tenant_admin'],
    input: createSchema,
    audit: { targetType: 'link', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const endpoint = assertEndpoint(input.endpoint);
      const config = validateConfig(input.type, input.config ?? {});
      const enabled = input.enabled ?? true;
      await assertNoEnabledDuplicate(ctx.db, ctx.tenantId, input.type, enabled);
      const id = randomId('lnk');
      const now = ctx.now.toISOString();
      const encrypted = input.token ? requireEncryption(ctx.encryption).encrypt(input.token) : null;
      await ctx.db.run(
        `insert into sister_links
          (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled, status, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`,
        [
          id,
          ctx.tenantId,
          input.type,
          input.name,
          endpoint,
          encrypted,
          JSON.stringify(config),
          enabled ? 1 : 0,
          now,
          now,
        ],
      );
      return mapLink(await findLink(ctx.db, ctx.tenantId, id));
    },
  });

  registry.register({
    name: 'link.list',
    roles: ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'],
    input: z.object({}),
    async handler(_input, ctx) {
      const rows = await ctx.db.all<LinkRow>(
        'select * from sister_links where tenant_id = ? order by created_at asc, id asc',
        [ctx.tenantId],
      );
      return { items: rows.map(mapLink) };
    },
  });

  registry.register({
    name: 'link.get',
    roles: ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'],
    input: z.object({ id: z.string().min(1) }),
    async handler(input, ctx) {
      return mapLink(await findLink(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'link.update',
    roles: ['tenant_admin'],
    input: updateSchema,
    audit: { targetType: 'link', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const existing = await findLink(ctx.db, ctx.tenantId, input.id);
      const endpoint = input.endpoint ? assertEndpoint(input.endpoint) : existing.endpoint;
      const config = validateConfig(existing.type, input.config ?? safeJson(existing.config_json));
      const enabled = input.enabled ?? existing.enabled === 1;
      await assertNoEnabledDuplicate(ctx.db, ctx.tenantId, existing.type, enabled, existing.id);
      const encrypted =
        input.token === undefined
          ? existing.token_encrypted
          : input.token === null
            ? null
            : requireEncryption(ctx.encryption).encrypt(input.token);
      await ctx.db.run(
        `update sister_links
           set name = ?, endpoint = ?, token_encrypted = ?, config_json = ?, enabled = ?, updated_at = ?
         where id = ? and tenant_id = ?`,
        [
          input.name ?? existing.name,
          endpoint,
          encrypted,
          JSON.stringify(config),
          enabled ? 1 : 0,
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ],
      );
      return mapLink(await findLink(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'link.delete',
    roles: ['tenant_admin'],
    input: z.object({ id: z.string().min(1) }),
    audit: { targetType: 'link', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      await findLink(ctx.db, ctx.tenantId, input.id);
      await ctx.db.run('delete from sister_links where id = ? and tenant_id = ?', [input.id, ctx.tenantId]);
      return { id: input.id, deleted: true };
    },
  });

  registry.register({
    name: 'link.test',
    roles: ['tenant_admin'],
    input: z.object({ id: z.string().min(1) }),
    async handler(input, ctx) {
      const row = await findLink(ctx.db, ctx.tenantId, input.id);
      if (ctx.demo?.enabled) {
        return {
          id: input.id,
          status: 'connected',
          last_checked_at: ctx.now.toISOString(),
          demo_simulated: true,
        };
      }
      const result = await healthCheck(row, ctx.encryption, ctx.fetchImpl ?? fetch, ctx.now);
      await ctx.db.run(
        'update sister_links set status = ?, last_checked_at = ?, updated_at = ? where id = ? and tenant_id = ?',
        [result.status, result.last_checked_at, ctx.now.toISOString(), input.id, ctx.tenantId],
      );
      return { id: input.id, ...result };
    },
  });

  registry.register({
    name: 'link.testCacheInvalidation',
    roles: ['tenant_admin'],
    requiresHuman: true,
    input: z.object({}),
    async handler(_input, ctx) {
      const link = await ctx.db.get<LinkRow>(
        "select * from sister_links where tenant_id = ? and type = 'searchgateway' and enabled = 1 limit 1",
        [ctx.tenantId],
      );
      if (!link) {
        throw new AppError(
          'integration_not_configured',
          409,
          'SearchGateway link is not configured',
        );
      }
      const blocklist = await getActiveBlocklistEnvelope(ctx.db, ctx.tenantId, ctx.now);
      if (ctx.demo?.enabled) {
        return {
          ok: true,
          http_status: 200,
          blocklist_version: blocklist.blocklist_version,
          latency_ms: 0,
          delivery_id: 'demo_simulated',
          demo_simulated: true,
        };
      }
      const deliveryId = randomId('whd');
      const body = JSON.stringify({
        event: 'blocklist.updated',
        blocklist_version: blocklist.blocklist_version,
        published_at: ctx.now.toISOString(),
      });
      const secret = link.token_encrypted
        ? requireEncryption(ctx.encryption).decrypt(link.token_encrypted)
        : '';
      const url = `${link.endpoint.replace(/\/+$/, '')}/internal/cache/invalidate`;
      const startedAt = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      let ok = false;
      let httpStatus = 0;
      let error: string | undefined;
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
        httpStatus = response.status;
        ok = response.ok;
        if (!response.ok) error = `Gateway responded ${response.status}`;
      } catch (caught) {
        const name = (caught as { name?: string } | undefined)?.name;
        error = name === 'AbortError' ? 'Gateway invalidation timed out' : 'Gateway invalidation failed';
      } finally {
        clearTimeout(timeout);
      }
      const latencyMs = Math.max(0, Date.now() - startedAt);
      await appendAudit(ctx.db, {
        tenantId: ctx.tenantId,
        actorType: ctx.actor.type,
        actorId: ctx.actor.id,
        action: 'link.cache_invalidation_tested',
        targetType: 'link',
        targetId: link.id,
        detail: {
          blocklist_version: blocklist.blocklist_version,
          delivery_id: deliveryId,
          http_status: httpStatus,
          latency_ms: latencyMs,
          ok,
          ...(error ? { error } : {}),
        },
        now: ctx.now,
      });
      return {
        ok,
        http_status: httpStatus,
        blocklist_version: blocklist.blocklist_version,
        latency_ms: latencyMs,
        delivery_id: deliveryId,
        ...(error ? { error } : {}),
      };
    },
  });
}
