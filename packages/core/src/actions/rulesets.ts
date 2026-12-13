import { z } from 'zod';
import type { ActionRegistry } from './registry.js';
import { getActiveBlocklistEnvelope } from '../blocklist/delivery.js';
import { AppError, invalidParams } from '../errors.js';
import { detectConflicts } from '../rules/conflicts.js';
import { compileRuleset } from '../rules/compiler.js';
import {
  findRuleset,
  listRuleRows,
  mapRuleset,
  toConflictRule,
  toRuleSource,
  type RulesetRow,
} from '../rules/store.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;
const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;

const createSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'slug must be lowercase alphanumeric with dashes'),
  name: z.string().trim().min(1).max(128),
  connector_id: z.string().trim().min(1).nullable().optional(),
});

const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(128).optional(),
  connector_id: z.string().trim().min(1).nullable().optional(),
});

const idSchema = z.object({ id: z.string().min(1) });

const validateSchema = z.object({ ruleset_id: z.string().min(1) });

const compileSchema = z.object({
  ruleset_id: z.string().min(1),
  ruleset_version: z.string().trim().min(1).max(64).optional(),
  status: z.string().trim().min(1).max(32).optional(),
});

async function assertConnector(
  db: Parameters<typeof findRuleset>[0],
  tenantId: string,
  connectorId: string,
) {
  const row = await db.get<{ id: string }>(
    'select id from search_connectors where id = ? and tenant_id = ?',
    [connectorId, tenantId],
  );
  if (!row)
    throw invalidParams('Connector not found', {
      fieldErrors: { connector_id: ['Connector not found'] },
    });
}

export function registerRulesetActions(registry: ActionRegistry): void {
  registry.register({
    name: 'ruleset.create',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: createSchema,
    audit: { targetType: 'ruleset', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      if (input.connector_id) await assertConnector(ctx.db, ctx.tenantId, input.connector_id);
      const existing = await ctx.db.get<{ id: string }>(
        'select id from rule_sets where tenant_id = ? and slug = ?',
        [ctx.tenantId, input.slug],
      );
      if (existing) {
        throw new AppError('duplicate_ruleset_slug', 409, 'Rule set slug is already in use');
      }
      const now = ctx.now.toISOString();
      const id = `rs_${input.slug}`;
      await ctx.db.run(
        `insert into rule_sets
          (id, tenant_id, slug, name, connector_id, active_ruleset_version, next_seq, conflict_summary_json, created_at, updated_at)
         values (?, ?, ?, ?, ?, null, 1, '{}', ?, ?)`,
        [id, ctx.tenantId, input.slug, input.name, input.connector_id ?? null, now, now],
      );
      return mapRuleset(await findRuleset(ctx.db, ctx.tenantId, id));
    },
  });

  registry.register({
    name: 'ruleset.list',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: z.object({}),
    async handler(_input, ctx) {
      const rows = await ctx.db.all<RulesetRow>(
        'select * from rule_sets where tenant_id = ? order by created_at asc, id asc',
        [ctx.tenantId],
      );
      return { items: rows.map(mapRuleset) };
    },
  });

  registry.register({
    name: 'ruleset.get',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: idSchema,
    async handler(input, ctx) {
      return mapRuleset(await findRuleset(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'ruleset.update',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: updateSchema,
    audit: { targetType: 'ruleset', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const existing = await findRuleset(ctx.db, ctx.tenantId, input.id);
      if (input.connector_id) await assertConnector(ctx.db, ctx.tenantId, input.connector_id);
      await ctx.db.run(
        `update rule_sets
            set name = ?, connector_id = ?, updated_at = ?
          where id = ? and tenant_id = ?`,
        [
          input.name ?? existing.name,
          input.connector_id === undefined ? existing.connector_id : input.connector_id,
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ],
      );
      return mapRuleset(await findRuleset(ctx.db, ctx.tenantId, input.id));
    },
  });

  registry.register({
    name: 'ruleset.validate',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: validateSchema,
    audit: {
      targetType: 'ruleset',
      targetId: (result) => (result as { ruleset_id: string }).ruleset_id,
    },
    async handler(input, ctx) {
      await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const rows = await listRuleRows(ctx.db, ctx.tenantId, input.ruleset_id);
      const blocklist = await getActiveBlocklistEnvelope(ctx.db, ctx.tenantId, ctx.now);
      const summary = detectConflicts(rows.map(toConflictRule), { now: ctx.now, blocklist });
      await ctx.db.run(
        'update rule_sets set conflict_summary_json = ?, updated_at = ? where id = ? and tenant_id = ?',
        [JSON.stringify(summary), ctx.now.toISOString(), input.ruleset_id, ctx.tenantId],
      );
      if (summary.blocking.length > 0) {
        throw new AppError('conflict_blocking', 422, 'Rule set has blocking conflicts', {
          conflicts: summary.conflicts,
          blocking: summary.blocking,
          warnings: summary.warnings,
        });
      }
      return { ruleset_id: input.ruleset_id, ...summary };
    },
  });

  registry.register({
    name: 'ruleset.compile',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: compileSchema,
    async handler(input, ctx) {
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const rows = await listRuleRows(ctx.db, ctx.tenantId, input.ruleset_id);
      return compileRuleset({
        ruleset_id: ruleset.id,
        ruleset_slug: ruleset.slug,
        ruleset_version:
          input.ruleset_version ??
          ruleset.active_ruleset_version ??
          `rp-${ruleset.slug}-v${ruleset.next_seq}`,
        status: input.status ?? 'draft',
        compiled_at: ctx.now.toISOString(),
        rules: rows.map(toRuleSource),
      });
    },
  });
}
