import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { getActiveBlocklistEnvelope } from '../blocklist/delivery.js';
import { AppError, invalidParams } from '../errors.js';
import { notifyCaseLoop } from '../integrations/caseloop.js';
import { createTrafficLabExperiment } from '../integrations/trafficlab.js';
import { detectConflicts } from '../rules/conflicts.js';
import { compileRuleset } from '../rules/compiler.js';
import {
  findRuleset,
  listRuleRows,
  toConflictRule,
  toRuleSource,
  type RulesetRow,
} from '../rules/store.js';
import {
  findActiveRelease,
  findPreviousStableRelease,
  findRelease,
  listReleases,
  mapRelease,
  supersedeActive,
  transitionRelease,
  type ReleaseRow,
  type ReleaseStatus,
  type ReleaseTarget,
} from '../releases/store.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;
const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;
const APPROVER_ROLES = ['tenant_admin', 'approver'] as const;

const target = z.enum(['trafficlab', 'production']);

const createSchema = z.object({
  ruleset_id: z.string().min(1),
  target: target.optional(),
  ruleset_version: z.string().trim().min(1).max(64).optional(),
  preview_snapshot: z.unknown().optional(),
});

const versionSchema = z.object({ ruleset_version: z.string().min(1).max(64) });

const listSchema = z.object({
  ruleset_id: z.string().min(1).optional(),
  status: z
    .union([z.string(), z.array(z.string())])
    .optional(),
});

const publishSchema = z.object({
  ruleset_version: z.string().min(1).max(64),
  target: target.optional(),
  experiment_id: z.string().trim().min(1).max(128).optional(),
  reason: z.string().trim().max(500).optional(),
});

const requestApprovalSchema = z.object({
  ruleset_version: z.string().min(1).max(64),
  note: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(500).optional(),
});

const approveSchema = z.object({
  ruleset_version: z.string().min(1).max(64),
  reason: z.string().trim().max(500).optional(),
});

const rollbackSchema = z.object({
  ruleset_id: z.string().min(1),
  target_version: z.string().min(1).max(64).optional(),
  reason: z.string().trim().max(500).optional(),
});

interface TenantSettings {
  require_qj_gate_for_production?: boolean;
  require_two_person_approval?: boolean;
}

async function tenantSettings(ctx: ActionContext): Promise<TenantSettings> {
  const row = await ctx.db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [ctx.tenantId],
  );
  try {
    return JSON.parse(row?.settings_json ?? '{}') as TenantSettings;
  } catch {
    return {};
  }
}

async function snapshot(
  ctx: ActionContext,
  ruleset: RulesetRow,
  rulesetVersion: string,
  status: ReleaseStatus,
) {
  const rows = await listRuleRows(ctx.db, ctx.tenantId, ruleset.id);
  const blocklist = await getActiveBlocklistEnvelope(ctx.db, ctx.tenantId, ctx.now);
  const conflicts = detectConflicts(rows.map(toConflictRule), { now: ctx.now, blocklist });
  const envelope = compileRuleset({
    ruleset_id: ruleset.id,
    ruleset_slug: ruleset.slug,
    ruleset_version: rulesetVersion,
    status,
    compiled_at: ctx.now.toISOString(),
    rules: rows.map(toRuleSource),
  });
  return { envelope, conflicts };
}

async function blockingRecheck(ctx: ActionContext, release: ReleaseRow): Promise<void> {
  const ruleset = await findRuleset(ctx.db, ctx.tenantId, release.ruleset_id);
  const { conflicts } = await snapshot(ctx, ruleset, release.ruleset_version, release.status);
  if (conflicts.blocking.length > 0) {
    throw new AppError('conflict_blocking', 422, 'Rule set has blocking conflicts', {
      conflicts: conflicts.conflicts,
      blocking: conflicts.blocking,
      warnings: conflicts.warnings,
    });
  }
}

function assertProductionActor(ctx: ActionContext): void {
  if (ctx.actor.type === 'token') {
    throw new AppError(
      'production_publish_requires_human',
      403,
      'Agent tokens cannot approve, publish to production, or roll back production releases',
    );
  }
  if (!APPROVER_ROLES.includes((ctx.actor.role ?? '') as (typeof APPROVER_ROLES)[number])) {
    throw new AppError('forbidden', 403, 'Only approvers and tenant admins can publish to production');
  }
}

export function registerReleaseActions(registry: ActionRegistry): void {
  registry.register({
    name: 'release.create',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: createSchema,
    audit: {
      action: 'release.create',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        ruleset_version: (result as { ruleset_version: string }).ruleset_version,
        status: (result as { status: string }).status,
      }),
    },
    async handler(input, ctx) {
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      let seq: number;
      let rulesetVersion: string;
      if (input.ruleset_version) {
        const prefix = `rp-${ruleset.slug}-v`;
        const match = new RegExp(`^${prefix}(\\d+)$`).exec(input.ruleset_version);
        if (!match) {
          throw invalidParams(`ruleset_version must look like ${prefix}<seq>`, {
            fieldErrors: { ruleset_version: [`Expected ${prefix}<seq>`] },
          });
        }
        seq = Number(match[1]);
        if (!Number.isInteger(seq) || seq < 1) {
          throw invalidParams('ruleset_version sequence must be a positive integer');
        }
        rulesetVersion = input.ruleset_version;
        const existing = await ctx.db.get<{ ruleset_version: string }>(
          'select ruleset_version from ruleset_releases where tenant_id = ? and ruleset_version = ?',
          [ctx.tenantId, rulesetVersion],
        );
        if (existing) {
          throw new AppError(
            'duplicate_ruleset_version',
            409,
            'Ruleset version already exists and is immutable',
          );
        }
      } else {
        seq = ruleset.next_seq;
        rulesetVersion = `rp-${ruleset.slug}-v${seq}`;
      }

      const { envelope, conflicts } = await snapshot(ctx, ruleset, rulesetVersion, 'draft');
      const status: ReleaseStatus = 'draft';
      const releaseTarget: ReleaseTarget = input.target ?? 'production';
      try {
        await ctx.db.run(
          `insert into ruleset_releases
            (ruleset_version, tenant_id, ruleset_id, seq, target, status, compiled_payload_json,
             conflict_summary_json, preview_snapshot_json, gate_run_id, gate_mode, gate_verdict,
             gate_result_json, gate_attempts, linked_experiment_id, approval_status,
             approval_requested_by, approved_by, published_by, created_at, published_at, rolled_back_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, null, null, 0, null, 'none', null, null, null, ?, null, null)`,
          [
            rulesetVersion,
            ctx.tenantId,
            ruleset.id,
            seq,
            releaseTarget,
            status,
            JSON.stringify(envelope),
            JSON.stringify(conflicts),
            input.preview_snapshot === undefined ? null : JSON.stringify(input.preview_snapshot),
            ctx.now.toISOString(),
          ],
        );
      } catch (error) {
        if (error instanceof AppError) throw error;
        const message = String((error as { message?: string }).message ?? '');
        if (message.includes('UNIQUE constraint failed')) {
          throw new AppError(
            'duplicate_ruleset_version',
            409,
            'Ruleset version already exists and is immutable',
          );
        }
        throw error;
      }
      await ctx.db.run(
        `update rule_sets
            set next_seq = ?, conflict_summary_json = ?, updated_at = ?
          where id = ? and tenant_id = ?`,
        [
          Math.max(ruleset.next_seq, seq + 1),
          JSON.stringify(conflicts),
          ctx.now.toISOString(),
          ruleset.id,
          ctx.tenantId,
        ],
      );
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, rulesetVersion));
    },
  });

  registry.register({
    name: 'release.list',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: listSchema,
    async handler(input, ctx) {
      const rawStatuses = input.status
        ? Array.isArray(input.status)
          ? input.status
          : input.status.split(',')
        : [];
      const statuses = rawStatuses
        .map((status) => status.trim())
        .filter(Boolean) as ReleaseStatus[];
      const rows = await listReleases(ctx.db, ctx.tenantId, {
        ruleset_id: input.ruleset_id,
        statuses,
      });
      return { items: rows.map(mapRelease) };
    },
  });

  registry.register({
    name: 'release.get',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read'],
    input: versionSchema,
    async handler(input, ctx) {
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, input.ruleset_version));
    },
  });

  registry.register({
    name: 'release.publish',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: publishSchema,
    audit: {
      action: 'release.publish',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => {
        const body = result as {
          ruleset_version: string;
          status: string;
          previous_status?: string;
          target?: string;
        };
        return {
          ruleset_version: body.ruleset_version,
          from: body.previous_status,
          to: body.status,
          target: body.target,
        };
      },
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, release.ruleset_id);
      const publishTarget: ReleaseTarget = input.target ?? release.target;

      if (publishTarget === 'production') {
        assertProductionActor(ctx);
        const settings = await tenantSettings(ctx);
        if (settings.require_two_person_approval !== false) {
          if (release.status !== 'pending_approval' || release.approval_status !== 'approved') {
            throw new AppError(
              'approval_required',
              403,
              'Production publishing requires an approved release',
            );
          }
        } else if (release.status === 'pending_approval' && release.approval_status !== 'approved') {
          throw new AppError(
            'approval_required',
            403,
            'Production publishing requires an approved release',
          );
        }
        if (settings.require_qj_gate_for_production && release.gate_verdict !== 'pass') {
          throw new AppError(
            'gate_not_passed',
            409,
            'QueryJudge gate must pass before production publishing',
            { gate_verdict: release.gate_verdict, gate_run_id: release.gate_run_id },
          );
        }
        await blockingRecheck(ctx, release);
        const updated = await transitionRelease(ctx.db, release, 'active', {
          published_by: ctx.actor.id,
          published_at: ctx.now.toISOString(),
        });
        await supersedeActive(ctx.db, ctx.tenantId, release.ruleset_id, release.ruleset_version);
        await ctx.db.run(
          'update rule_sets set active_ruleset_version = ?, updated_at = ? where id = ? and tenant_id = ?',
          [release.ruleset_version, ctx.now.toISOString(), release.ruleset_id, ctx.tenantId],
        );
        await ctx.db.run(
          'update ruleset_releases set target = ? where tenant_id = ? and ruleset_version = ?',
          ['production', ctx.tenantId, release.ruleset_version],
        );
        const reloadedProduction = await findRelease(
          ctx.db,
          ctx.tenantId,
          release.ruleset_version,
        );
        await notifyCaseLoop(
          { db: ctx.db, tenantId: ctx.tenantId, now: ctx.now, encryption: ctx.encryption, fetchImpl: ctx.fetchImpl },
          reloadedProduction,
          'ruleset.published',
        );
        return {
          ...mapRelease(reloadedProduction),
          previous_status: release.status,
          ruleset_slug: ruleset.slug,
        };
      }

      await blockingRecheck(ctx, release);
      const experiment = await createTrafficLabExperiment(
        {
          db: ctx.db,
          tenantId: ctx.tenantId,
          now: ctx.now,
          encryption: ctx.encryption,
          fetchImpl: ctx.fetchImpl,
          demo: ctx.demo?.enabled,
        },
        {
          rulesetId: release.ruleset_id,
          rulesetVersion: release.ruleset_version,
          runId: `publish-${release.ruleset_version}`,
        },
      );
      let reloaded: ReleaseRow;
      try {
        await transitionRelease(ctx.db, release, 'published_experiment', {
          published_by: ctx.actor.id,
          published_at: ctx.now.toISOString(),
        });
        await ctx.db.run(
          'update ruleset_releases set linked_experiment_id = ?, target = ? where tenant_id = ? and ruleset_version = ?',
          [experiment.experiment_id, 'trafficlab', ctx.tenantId, release.ruleset_version],
        );
        reloaded = await findRelease(ctx.db, ctx.tenantId, release.ruleset_version);
      } catch (error) {
        throw new AppError(
          'local_transition_failed',
          502,
          'TrafficLab created the experiment but the local release transition failed',
          { experiment_id: experiment.experiment_id, cause: (error as Error).message },
        );
      }
      await notifyCaseLoop(
        { db: ctx.db, tenantId: ctx.tenantId, now: ctx.now, encryption: ctx.encryption, fetchImpl: ctx.fetchImpl, demo: ctx.demo?.enabled },
        reloaded,
        'ruleset.published',
      );
      return {
        ...mapRelease(reloaded),
        previous_status: release.status,
        ruleset_slug: ruleset.slug,
        demo_simulated: experiment.simulated || undefined,
      };
    },
  });

  registry.register({
    name: 'release.requestApproval',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: requestApprovalSchema,
    audit: {
      action: 'release.requestApproval',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        ruleset_version: (result as { ruleset_version: string }).ruleset_version,
        status: (result as { status: string }).status,
      }),
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      await transitionRelease(ctx.db, release, 'pending_approval');
      await ctx.db.run(
        `update ruleset_releases
            set approval_status = 'pending', approval_requested_by = ?
          where tenant_id = ? and ruleset_version = ?`,
        [ctx.actor.id, ctx.tenantId, release.ruleset_version],
      );
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version));
    },
  });

  registry.register({
    name: 'release.approve',
    roles: [...APPROVER_ROLES],
    scopes: ['rules:write'],
    requiresHuman: true,
    input: approveSchema,
    audit: {
      action: 'release.approve',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        ruleset_version: (result as { ruleset_version: string }).ruleset_version,
        approval_status: (result as { approval_status: string }).approval_status,
      }),
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      if (release.status !== 'pending_approval') {
        throw new AppError(
          'invalid_transition',
          409,
          `Release cannot be approved from ${release.status}`,
          { from: release.status, to: 'approved' },
        );
      }
      if (release.approval_requested_by && release.approval_requested_by === ctx.actor.id) {
        throw new AppError(
          'self_approval_forbidden',
          403,
          'The approver must differ from the requester',
        );
      }
      await blockingRecheck(ctx, release);
      await ctx.db.run(
        `update ruleset_releases
            set approval_status = 'approved', approved_by = ?
          where tenant_id = ? and ruleset_version = ?`,
        [ctx.actor.id, ctx.tenantId, release.ruleset_version],
      );
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version));
    },
  });

  registry.register({
    name: 'release.reject',
    roles: [...APPROVER_ROLES],
    scopes: ['rules:write'],
    requiresHuman: true,
    input: approveSchema,
    audit: {
      action: 'release.reject',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        ruleset_version: (result as { ruleset_version: string }).ruleset_version,
        status: (result as { status: string }).status,
      }),
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      await transitionRelease(ctx.db, release, 'draft');
      await ctx.db.run(
        `update ruleset_releases set approval_status = 'rejected' where tenant_id = ? and ruleset_version = ?`,
        [ctx.tenantId, release.ruleset_version],
      );
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version));
    },
  });

  registry.register({
    name: 'release.rollback',
    roles: [...APPROVER_ROLES],
    scopes: ['rules:write'],
    requiresHuman: true,
    input: rollbackSchema,
    audit: {
      action: 'release.rollback',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        ruleset_version: (result as { ruleset_version: string }).ruleset_version,
        from: (result as { previous_active_version?: string }).previous_active_version,
        to: (result as { status: string }).status,
      }),
    },
    async handler(input, ctx) {
      const ruleset = await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const current = await findActiveRelease(ctx.db, ctx.tenantId, ruleset.id);
      if (!current) {
        throw new AppError(
          'invalid_transition',
          409,
          'There is no active release to roll back',
          { ruleset_id: ruleset.id },
        );
      }
      let restore: ReleaseRow | undefined;
      if (input.target_version) {
        const candidate = await findRelease(ctx.db, ctx.tenantId, input.target_version);
        if (candidate.ruleset_id !== ruleset.id) {
          throw new AppError('no_rollback_target', 409, 'Rollback target belongs to another Rule Set');
        }
        if (candidate.status !== 'superseded' && candidate.status !== 'active') {
          throw new AppError(
            'no_rollback_target',
            409,
            'Rollback target must be a superseded or active version',
          );
        }
        if (candidate.ruleset_version === current.ruleset_version) {
          throw new AppError('no_rollback_target', 409, 'Cannot roll back to the active version');
        }
        restore = candidate;
      } else {
        restore = await findPreviousStableRelease(
          ctx.db,
          ctx.tenantId,
          ruleset.id,
          current.seq,
        );
      }
      if (!restore) {
        throw new AppError('no_rollback_target', 409, 'No previous stable version to restore');
      }

      const rolled = await transitionRelease(ctx.db, current, 'rolled_back', {
        rolled_back_at: ctx.now.toISOString(),
      });
      if (restore.status !== 'active') {
        await transitionRelease(ctx.db, restore, 'active', {
          published_at: ctx.now.toISOString(),
        });
      }
      await ctx.db.run(
        'update rule_sets set active_ruleset_version = ?, updated_at = ? where id = ? and tenant_id = ?',
        [restore.ruleset_version, ctx.now.toISOString(), ruleset.id, ctx.tenantId],
      );
      await notifyCaseLoop(
        { db: ctx.db, tenantId: ctx.tenantId, now: ctx.now, encryption: ctx.encryption, fetchImpl: ctx.fetchImpl },
        rolled,
        'ruleset.rolled_back',
      );
      const active = await findRelease(ctx.db, ctx.tenantId, restore.ruleset_version);
      return { ...mapRelease(active), previous_active_version: current.ruleset_version };
    },
  });
}
