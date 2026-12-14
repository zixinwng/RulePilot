import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { AppError, invalidParams, isAppError } from '../errors.js';
import { randomId } from '../ids.js';
import { queryHash } from '../query-hash.js';
import { getActiveBlocklistEnvelope } from '../blocklist/delivery.js';
import { detectConflicts, type ConflictRule } from '../rules/conflicts.js';
import { inspectRegex } from '../rules/regex-safety.js';
import { parseRuleInput, type AuthoringPayload, type RuleInput } from '../rules/schemas.js';
import {
  findRuleset,
  listRuleRows,
  mapRule,
  toConflictRule,
} from '../rules/store.js';
import {
  acceptedRulesOf,
  findSuggestionRow,
  mapSuggestion,
  storedRulesOf,
  updateSuggestion,
} from '../ai/store.js';
import { generateSuggestion } from '../ai/suggest.js';
import type { AiProviderName } from '../ai/provider.js';

const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;

const providerSchema = z.enum(['workers_ai', 'openai_compatible']);

const suggestSchema = z
  .object({
    cluster_id: z.string().trim().min(1).max(128).optional(),
    case_ids: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
    query: z.string().trim().min(1).max(256).optional(),
    ruleset_id: z.string().min(1).optional(),
    connector_id: z.string().min(1).optional(),
    ai_provider: providerSchema.optional(),
  })
  .refine((value) => Boolean(value.cluster_id) !== Boolean(value.query), {
    message: 'Provide exactly one of cluster_id or query',
    path: ['cluster_id'],
  });

const acceptSchema = z.object({
  suggestion_id: z.string().min(1),
  ruleset_id: z.string().min(1).optional(),
  rule_indexes: z.array(z.number().int().min(0).max(50)).max(50).optional(),
  confirm_low_confidence: z.boolean().optional(),
});

function conflictRuleOf(
  input: RuleInput,
  id: string,
): ConflictRule {
  return {
    id,
    type: input.type,
    match_mode: input.match.mode,
    match_pattern: input.match.pattern,
    priority: input.priority,
    payload: input.payload,
    starts_at: input.starts_at,
    expires_at: input.expires_at,
    enabled: true,
  };
}

export function registerAiActions(registry: ActionRegistry): void {
  registry.register({
    name: 'ai.suggestRules',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: suggestSchema,
    audit: {
      action: 'ai.suggestRules',
      targetType: 'ai_suggestion',
      targetId: (result) => (result as { suggestion_id: string }).suggestion_id,
      detail: (result) => {
        const body = result as {
          source: { type: string; cluster_id?: string; query?: string };
          model: { provider: string; name: string };
          rules: unknown[];
          warnings: string[];
          provider_latency_ms?: number;
          provider_usage?: { input: number; output: number };
        };
        return {
          source_type: body.source.type,
          source_cluster_id: body.source.cluster_id ?? null,
          source_query_hash:
            body.source.type === 'query' && body.source.query
              ? queryHash(body.source.query)
              : null,
          provider: body.model.provider,
          model: body.model.name,
          rule_count: body.rules.length,
          warnings: body.warnings,
          latency_ms: body.provider_latency_ms ?? null,
          usage: body.provider_usage ?? null,
        };
      },
    },
    async handler(input, ctx) {
      const source =
        input.cluster_id !== undefined
          ? {
              type: 'cluster' as const,
              cluster_id: input.cluster_id,
              ...(input.case_ids ? { case_ids: input.case_ids } : {}),
            }
          : { type: 'query' as const, query: input.query! };
      const result = await generateSuggestion(
        {
          db: ctx.db,
          tenantId: ctx.tenantId,
          now: ctx.now,
          encryption: ctx.encryption,
          fetchImpl: ctx.fetchImpl,
          ai: ctx.ai,
          actorType: ctx.actor.type,
          actorId: ctx.actor.id,
          demo: ctx.demo?.enabled,
        },
        {
          source,
          rulesetId: input.ruleset_id,
          connectorId: input.connector_id,
          provider: input.ai_provider as AiProviderName | undefined,
        },
      );
      return result;
    },
  });

  registry.register({
    name: 'ai.acceptSuggestion',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: acceptSchema,
    audit: {
      action: 'ai.acceptSuggestion',
      targetType: 'ai_suggestion',
      targetId: (result) => (result as { suggestion_id: string }).suggestion_id,
      detail: (result) => {
        const body = result as {
          suggestion_id: string;
          ruleset_id: string;
          accepted_rule_ids: string[];
          duplicate: boolean;
          low_confidence_confirmed?: boolean;
        };
        return {
          suggestion_id: body.suggestion_id,
          ruleset_id: body.ruleset_id,
          created_rule_ids: body.accepted_rule_ids,
          duplicate: body.duplicate,
          low_confidence_confirmed: body.low_confidence_confirmed ?? false,
        };
      },
    },
    async handler(input, ctx) {
      const row = await findSuggestionRow(ctx.db, ctx.tenantId, input.suggestion_id);
      if (!row) throw invalidParams('Suggestion not found', {
        fieldErrors: { suggestion_id: ['Suggestion does not exist in this tenant'] },
      });
      if (row.status === 'accepted') {
        return {
          suggestion_id: row.id,
          ruleset_id: row.ruleset_id ?? '',
          accepted_rule_ids: acceptedRulesOf(row).map((rule) => String(rule.id ?? '')),
          rules: acceptedRulesOf(row),
          conflicts: null,
          duplicate: true,
        };
      }
      if (row.status !== 'ready') {
        throw new AppError('invalid_transition', 409, `Suggestion cannot be adopted from ${row.status}`);
      }
      const rulesetId = input.ruleset_id ?? row.ruleset_id ?? undefined;
      if (!rulesetId) {
        throw invalidParams('ruleset_id is required to adopt a suggestion', {
          fieldErrors: { ruleset_id: ['Provide the target rule set'] },
        });
      }
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, rulesetId);
      const stored = storedRulesOf(row);
      const indexes = input.rule_indexes
        ? [...new Set(input.rule_indexes)]
        : stored.map((_, index) => index);
      if (indexes.length === 0) {
        throw invalidParams('Select at least one candidate rule', {
          fieldErrors: { rule_indexes: ['Select at least one rule'] },
        });
      }
      const selected = indexes.map((index) => {
        const rule = stored[index];
        if (!rule) {
          throw invalidParams('rule_indexes contains an unknown candidate', {
            fieldErrors: { rule_indexes: [`No candidate at index ${index}`] },
          });
        }
        return rule;
      });
      const needsReview = selected.filter((rule) => rule.needs_review);
      if (needsReview.length > 0 && input.confirm_low_confidence !== true) {
        throw new AppError(
          'low_confidence_confirmation_required',
          409,
          'Low-confidence rules require explicit confirmation',
          { rule_indexes: needsReview.map((rule) => rule.index) },
        );
      }
      const sourceClusterId =
        row.source_type === 'cluster' ? row.source_cluster_id : null;
      const inputs: RuleInput[] = [];
      for (const rule of selected) {
        if (rule.match.mode === 'regex') {
          const inspection = inspectRegex(rule.match.pattern);
          if (!inspection.safe) {
            throw new AppError('conflict_blocking', 422, 'Candidate regex is unsafe', {
              conflicts: [
                {
                  severity: 'blocking',
                  code: inspection.code,
                  rule_ids: [`candidate_${rule.index}`],
                  match: rule.match,
                  detail: { reason: inspection.reason },
                },
              ],
            });
          }
        }
        try {
          inputs.push(
            parseRuleInput({
              type: rule.type,
              match: rule.match,
              priority: rule.priority,
              payload: rule.payload,
              enabled: true,
              source_cluster_id: sourceClusterId,
              source_case_id: rule.source_case_id ?? row.source_case_id ?? null,
            }),
          );
        } catch (error) {
          if (!isAppError(error)) throw error;
          throw new AppError('ai_invalid_rule', 422, error.message, {
            candidate_index: rule.index,
            details: error.details,
          });
        }
      }

      const existing = await listRuleRows(ctx.db, ctx.tenantId, ruleset.id);
      const blocklist = await getActiveBlocklistEnvelope(ctx.db, ctx.tenantId, ctx.now);
      const candidates = inputs.map((input, index) =>
        conflictRuleOf(input, `candidate_${selected[index]!.index}`),
      );
      const conflicts = detectConflicts(
        [...existing.map(toConflictRule), ...candidates],
        { now: ctx.now, blocklist },
      );
      const candidateBlocking = conflicts.blocking.filter((entry) =>
        entry.rule_ids.some((id) => id.startsWith('candidate_')),
      );
      if (candidateBlocking.length > 0) {
        throw new AppError('conflict_blocking', 422, 'Candidate rules have blocking conflicts', {
          conflicts: conflicts.conflicts,
          blocking: candidateBlocking,
          warnings: conflicts.warnings,
        });
      }

      const now = ctx.now.toISOString();
      const createdIds: string[] = [];
      try {
        for (const input of inputs) {
          const id = randomId('rul');
          await ctx.db.run(
            `insert into rules
              (id, tenant_id, ruleset_id, type, match_mode, match_pattern, priority, payload_json,
               starts_at, expires_at, enabled, source_cluster_id, source_case_id, created_at, updated_at)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              ctx.tenantId,
              ruleset.id,
              input.type,
              input.match.mode,
              input.match.pattern,
              input.priority,
              JSON.stringify(input.payload as AuthoringPayload),
              input.starts_at,
              input.expires_at,
              input.enabled ? 1 : 0,
              input.source_cluster_id,
              input.source_case_id,
              now,
              now,
            ],
          );
          createdIds.push(id);
        }
      } catch (error) {
        if (createdIds.length > 0) {
          const placeholders = createdIds.map(() => '?').join(', ');
          await ctx.db.run(
            `delete from rules where tenant_id = ? and id in (${placeholders})`,
            [ctx.tenantId, ...createdIds],
          );
        }
        throw error;
      }

      await updateSuggestion(ctx.db, ctx.tenantId, row.id, {
        status: 'accepted',
        rulesetId: ruleset.id,
        acceptedAt: now,
        acceptedRules: createdIds.map((id, index) => ({
          id,
          index: selected[index]!.index,
          type: inputs[index]!.type,
        })),
      });
      const created = await Promise.all(
        createdIds.map(async (id) => {
          const ruleRow = await ctx.db.get<Parameters<typeof mapRule>[0]>(
            'select * from rules where tenant_id = ? and id = ?',
            [ctx.tenantId, id],
          );
          return ruleRow ? mapRule(ruleRow) : { id };
        }),
      );
      return {
        suggestion_id: row.id,
        ruleset_id: ruleset.id,
        accepted_rule_ids: createdIds,
        rules: created,
        conflicts: { blocking: conflicts.blocking, warnings: conflicts.warnings },
        duplicate: false,
        low_confidence_confirmed: input.confirm_low_confidence === true,
        suggestion: mapSuggestion((await findSuggestionRow(ctx.db, ctx.tenantId, row.id))!),
      };
    },
  });
}
