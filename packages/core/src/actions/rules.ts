import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { appendAudit } from './audit.js';
import { AppError, invalidParams } from '../errors.js';
import { randomId } from '../ids.js';
import { inspectRegex } from '../rules/regex-safety.js';
import { parseRuleInput, RULE_TYPES, type RuleInput } from '../rules/schemas.js';
import {
  findRule,
  findRuleset,
  listRuleRows,
  mapRule,
  ruleInputFromRow,
  type RuleRow,
} from '../rules/store.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;
const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;

const listSchema = z.object({
  ruleset_id: z.string().min(1),
  type: z.enum(RULE_TYPES).optional(),
  enabled: z.boolean().optional(),
  expiration: z.enum(['expired', 'expiring_soon', 'active']).optional(),
  source_cluster_id: z.string().min(1).optional(),
  source_case_id: z.string().min(1).optional(),
});

const deleteSchema = z.object({ id: z.string().min(1) });

const batchSchema = z.object({
  ruleset_id: z.string().min(1),
  ids: z.array(z.string().min(1)).min(1).max(200),
});

function throwRegexConflict(ruleId: string, pattern: string): void {
  const inspection = inspectRegex(pattern);
  if (inspection.safe) return;
  const conflict = {
    severity: 'blocking' as const,
    code: inspection.code,
    rule_ids: [ruleId],
    match: { mode: 'regex' as const, pattern },
    detail: { reason: inspection.reason },
  };
  throw new AppError('conflict_blocking', 422, 'Regex is not allowed', {
    conflicts: [conflict],
    blocking: [conflict],
    warnings: [],
  });
}

function payloadJson(input: RuleInput): string {
  return JSON.stringify(input.payload);
}

function asRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalidParams('Rule input must be an object', {
      fieldErrors: { rule: ['Expected an object'] },
    });
  }
  return input as Record<string, unknown>;
}

async function findRuleIdsInRuleset(
  ctx: ActionContext,
  rulesetId: string,
  ids: string[],
): Promise<string[]> {
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await ctx.db.all<{ id: string }>(
    `select id from rules where tenant_id = ? and ruleset_id = ? and id in (${placeholders})`,
    [ctx.tenantId, rulesetId, ...ids],
  );
  return rows.map((row) => row.id);
}

async function setEnabled(
  registry: ActionRegistry,
  name: 'rule.batchEnable' | 'rule.batchDisable',
  enabled: boolean,
): Promise<void> {
  registry.register({
    name,
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: batchSchema,
    async handler(input, ctx) {
      await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const ids = [...new Set(input.ids)];
      const existing = await findRuleIdsInRuleset(ctx, input.ruleset_id, ids);
      if (existing.length !== ids.length) {
        throw new AppError('not_found', 404, 'One or more rules were not found in this rule set');
      }
      const placeholders = ids.map(() => '?').join(', ');
      const now = ctx.now.toISOString();
      await ctx.db.run(
        `update rules set enabled = ?, updated_at = ?
          where tenant_id = ? and ruleset_id = ? and id in (${placeholders})`,
        [enabled ? 1 : 0, now, ctx.tenantId, input.ruleset_id, ...ids],
      );
      for (const id of ids) {
        await appendAudit(ctx.db, {
          tenantId: ctx.tenantId,
          actorType: ctx.actor.type,
          actorId: ctx.actor.id,
          action: name,
          targetType: 'rule',
          targetId: id,
          detail: { ruleset_id: input.ruleset_id, enabled },
          now: ctx.now,
        });
      }
      return { ruleset_id: input.ruleset_id, enabled, ids, updated: ids.length };
    },
  });
}

export function registerRuleActions(registry: ActionRegistry): void {
  registry.register({
    name: 'rule.create',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: z.unknown(),
    audit: { targetType: 'rule', targetId: (result) => (result as { id: string }).id },
    async handler(raw, ctx) {
      const input = parseRuleInput(raw);
      const rulesetId = asRecord(raw).ruleset_id;
      if (typeof rulesetId !== 'string' || rulesetId === '') {
        throw invalidParams('ruleset_id is required', {
          fieldErrors: { ruleset_id: ['Required'] },
        });
      }
      await findRuleset(ctx.db, ctx.tenantId, rulesetId);
      const id = randomId('rul');
      if (input.match.mode === 'regex') throwRegexConflict(id, input.match.pattern);
      const now = ctx.now.toISOString();
      await ctx.db.run(
        `insert into rules
          (id, tenant_id, ruleset_id, type, match_mode, match_pattern, priority, payload_json,
           starts_at, expires_at, enabled, source_cluster_id, source_case_id, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          ctx.tenantId,
          rulesetId,
          input.type,
          input.match.mode,
          input.match.pattern,
          input.priority,
          payloadJson(input),
          input.starts_at,
          input.expires_at,
          input.enabled ? 1 : 0,
          input.source_cluster_id,
          input.source_case_id,
          now,
          now,
        ],
      );
      return mapRule(await findRule(ctx.db, ctx.tenantId, id));
    },
  });

  registry.register({
    name: 'rule.update',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: z.unknown(),
    audit: { targetType: 'rule', targetId: (result) => (result as { id: string }).id },
    async handler(raw, ctx) {
      const patch = asRecord(raw);
      const id = patch.id;
      if (typeof id !== 'string' || id === '') {
        throw invalidParams('id is required', { fieldErrors: { id: ['Required'] } });
      }
      const existing = await findRule(ctx.db, ctx.tenantId, id);
      const current = ruleInputFromRow(existing);
      const merged = {
        type: patch.type ?? current.type,
        match: patch.match ?? current.match,
        priority: patch.priority ?? current.priority,
        payload: patch.payload ?? current.payload,
        starts_at: patch.starts_at !== undefined ? patch.starts_at : current.starts_at,
        expires_at: patch.expires_at !== undefined ? patch.expires_at : current.expires_at,
        enabled: patch.enabled ?? current.enabled,
        source_cluster_id:
          patch.source_cluster_id !== undefined
            ? patch.source_cluster_id
            : current.source_cluster_id,
        source_case_id:
          patch.source_case_id !== undefined ? patch.source_case_id : current.source_case_id,
      };
      const input = parseRuleInput(merged);
      if (input.match.mode === 'regex') throwRegexConflict(id, input.match.pattern);
      await ctx.db.run(
        `update rules
            set type = ?, match_mode = ?, match_pattern = ?, priority = ?, payload_json = ?,
                starts_at = ?, expires_at = ?, enabled = ?, source_cluster_id = ?, source_case_id = ?,
                updated_at = ?
          where id = ? and tenant_id = ?`,
        [
          input.type,
          input.match.mode,
          input.match.pattern,
          input.priority,
          payloadJson(input),
          input.starts_at,
          input.expires_at,
          input.enabled ? 1 : 0,
          input.source_cluster_id,
          input.source_case_id,
          ctx.now.toISOString(),
          id,
          ctx.tenantId,
        ],
      );
      return mapRule(await findRule(ctx.db, ctx.tenantId, id));
    },
  });

  registry.register({
    name: 'rule.list',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: listSchema,
    async handler(input, ctx) {
      await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const rows = await listRuleRows(ctx.db, ctx.tenantId, input.ruleset_id);
      const now = ctx.now.getTime();
      const withExpiry = rows.map((row) => ({
        row,
        expiry: row.expires_at ? Date.parse(row.expires_at) : null,
      }));
      const filtered = withExpiry.filter(({ row, expiry }) => {
        if (input.type && row.type !== input.type) return false;
        if (input.enabled !== undefined && (row.enabled === 1) !== input.enabled) return false;
        if (input.source_cluster_id && row.source_cluster_id !== input.source_cluster_id)
          return false;
        if (input.source_case_id && row.source_case_id !== input.source_case_id) return false;
        if (input.expiration === 'expired') return expiry !== null && expiry <= now;
        if (input.expiration === 'expiring_soon') {
          return expiry !== null && expiry > now && expiry <= now + 60 * 60 * 1000;
        }
        if (input.expiration === 'active') return expiry === null || expiry > now;
        return true;
      });
      return { items: filtered.map(({ row }) => mapRule(row as RuleRow)) };
    },
  });

  registry.register({
    name: 'rule.delete',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: deleteSchema,
    audit: { targetType: 'rule', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      await findRule(ctx.db, ctx.tenantId, input.id);
      await ctx.db.run('delete from rules where id = ? and tenant_id = ?', [
        input.id,
        ctx.tenantId,
      ]);
      return { id: input.id, deleted: true };
    },
  });

  setEnabled(registry, 'rule.batchEnable', true);
  setEnabled(registry, 'rule.batchDisable', false);
}
