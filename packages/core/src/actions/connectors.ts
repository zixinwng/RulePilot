import { z } from 'zod';
import type { ActionRegistry } from './registry.js';
import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { AppError, invalidParams, notFound } from '../errors.js';
import { randomId } from '../ids.js';
import { createAdapter } from '../connectors/index.js';
import { assertEndpoint, upstreamError } from '../connectors/rest-json.js';
import type { ConnectorType } from '../connectors/types.js';

const CONNECTOR_TYPES = ['demo', 'rest_json', 'elasticsearch', 'opensearch'] as const;

const createSchema = z.object({
  name: z.string().trim().min(1).max(128),
  type: z.enum(CONNECTOR_TYPES),
  endpoint: z.string().trim().optional().nullable(),
  config: z.record(z.unknown()).optional(),
  credentials: z.record(z.unknown()).optional().nullable(),
});

const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(128).optional(),
  type: z.enum(CONNECTOR_TYPES).optional(),
  endpoint: z.string().trim().optional().nullable(),
  config: z.record(z.unknown()).optional(),
  credentials: z.record(z.unknown()).optional().nullable(),
});

interface ConnectorRow {
  id: string;
  tenant_id: string;
  name: string;
  type: ConnectorType;
  endpoint: string | null;
  config_json: string;
  credentials_encrypted: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export function mapConnector(row: ConnectorRow) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    endpoint: row.endpoint,
    config: safeJson(row.config_json),
    has_credentials: Boolean(row.credentials_encrypted),
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function safeJson(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function requireEncryption(encryption: Encryption | undefined): Encryption {
  if (!encryption) throw new AppError('internal_error', 500, 'Encryption is not configured');
  return encryption;
}

export function decryptCredentials(
  encryption: Encryption | undefined,
  row: { credentials_encrypted: string | null },
): Record<string, unknown> | null {
  if (!row.credentials_encrypted) return null;
  const plaintext = requireEncryption(encryption).decrypt(row.credentials_encrypted);
  return safeJson(plaintext);
}

async function findConnector(db: Database, tenantId: string, id: string): Promise<ConnectorRow> {
  const row = await db.get<ConnectorRow>('select * from search_connectors where id = ? and tenant_id = ?', [
    id,
    tenantId,
  ]);
  if (!row) throw notFound('Connector not found');
  return row;
}

export function registerConnectorActions(registry: ActionRegistry): void {
  registry.register({
    name: 'connector.create',
    roles: ['tenant_admin'],
    input: createSchema,
    audit: { targetType: 'connector', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const endpoint = input.type === 'demo' ? null : assertEndpoint(input.endpoint);
      const now = ctx.now.toISOString();
      const id = randomId('con');
      const encrypted = input.credentials
        ? requireEncryption(ctx.encryption).encrypt(JSON.stringify(input.credentials))
        : null;
      await ctx.db.run(
        `insert into search_connectors
          (id, tenant_id, name, type, endpoint, config_json, credentials_encrypted, status, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`,
        [id, ctx.tenantId, input.name, input.type, endpoint, JSON.stringify(input.config ?? {}), encrypted, now, now],
      );
      return mapConnector(await findConnector(ctx.db, ctx.tenantId, id));
    },
  });

  registry.register({
    name: 'connector.list',
    roles: ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'],
    input: z.object({}),
    async handler(_input, ctx) {
      const rows = await ctx.db.all<ConnectorRow>(
        'select * from search_connectors where tenant_id = ? order by created_at asc, id asc',
        [ctx.tenantId],
      );
      return { items: rows.map(mapConnector) };
    },
  });

  registry.register({
    name: 'connector.get',
    roles: ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'],
    input: z.object({ id: z.string().min(1) }),
    async handler(input, ctx) {
      return mapConnector(await findConnector(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'connector.update',
    roles: ['tenant_admin'],
    input: updateSchema,
    audit: { targetType: 'connector', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const existing = await findConnector(ctx.db, ctx.tenantId, input.id);
      const nextType = input.type ?? existing.type;
      const nextEndpoint =
        nextType === 'demo' ? null : assertEndpoint(input.endpoint !== undefined ? input.endpoint : existing.endpoint);
      const encrypted =
        input.credentials === undefined
          ? existing.credentials_encrypted
          : input.credentials === null
            ? null
            : requireEncryption(ctx.encryption).encrypt(JSON.stringify(input.credentials));
      await ctx.db.run(
        `update search_connectors
           set name = ?, type = ?, endpoint = ?, config_json = ?, credentials_encrypted = ?, updated_at = ?
         where id = ? and tenant_id = ?`,
        [
          input.name ?? existing.name,
          nextType,
          nextEndpoint,
          JSON.stringify(input.config ?? safeJson(existing.config_json)),
          encrypted,
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ],
      );
      return mapConnector(await findConnector(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'connector.delete',
    roles: ['tenant_admin'],
    input: z.object({ id: z.string().min(1) }),
    audit: { targetType: 'connector', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      await findConnector(ctx.db, ctx.tenantId, input.id);
      await ctx.db.run('delete from search_connectors where id = ? and tenant_id = ?', [input.id, ctx.tenantId]);
      return { id: input.id, deleted: true };
    },
  });

  registry.register({
    name: 'connector.test',
    roles: ['tenant_admin'],
    input: z.object({ id: z.string().min(1), query: z.string().min(1).max(256).default('iphone') }),
    async handler(input, ctx) {
      const row = await findConnector(ctx.db, ctx.tenantId, input.id);
      const adapter = createAdapter(
        {
          type: row.type,
          endpoint: row.endpoint,
          config: safeJson(row.config_json),
          credentials: decryptCredentials(ctx.encryption, row),
        },
        { fetchImpl: ctx.fetchImpl },
      );
      try {
        const response = await adapter.search({
          query: input.query ?? 'iphone',
          top_k: 5,
          offset: 0,
          filters: {},
          boost_clauses: [],
          exclude_item_ids: [],
          user_context: {},
          extra: {},
        });
        await ctx.db.run('update search_connectors set status = ?, updated_at = ? where id = ? and tenant_id = ?', [
          'connected',
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ]);
        return {
          ok: true,
          connector_id: input.id,
          item_count: response.items.length,
          total: response.total,
          took_ms: response.took_ms,
          sample: response.items.slice(0, 3).map((item) => ({
            item_id: item.item_id,
            title: item.title,
            score: item.score,
          })),
        };
      } catch (error) {
        await ctx.db.run('update search_connectors set status = ?, updated_at = ? where id = ? and tenant_id = ?', [
          'error',
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ]);
        throw upstreamError(error);
      }
    },
  });
}
