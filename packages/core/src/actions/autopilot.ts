import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { AppError, invalidParams, isAppError } from '../errors.js';
import { demoClusterById } from '../demo/data.js';
import { fetchCaseLoopCluster } from '../integrations/caseloop.js';
import { detectConflicts, type ConflictRule } from '../rules/conflicts.js';
import { findRuleset, listRuleRows, toConflictRule } from '../rules/store.js';
import type { MatchMode, RuleType } from '../rules/schemas.js';
import {
  findSuggestionRow,
  mapSuggestion,
  storedRulesOf,
  type AiSuggestionRow,
} from '../ai/store.js';
import type { StoredAiRule } from '../ai/types.js';
import {
  createExperimentAndPublish,
  type AutopilotPipelineRuntime,
} from '../autopilot/pipeline.js';
import {
  createOrGetRun,
  findRun,
  findRunByGate,
  finishStep,
  listRuns,
  mapRun,
  runKey,
  safeJson,
  startStep,
  updateRun,
  type AutopilotRunRecord,
  type AutopilotRunRow,
  type AutopilotStatus,
  type AutopilotStep,
} from '../autopilot/store.js';
import { findRelease } from '../releases/store.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;
const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;

const sourceSchema = z.union([
  z.object({
    type: z.literal('cluster'),
    cluster_id: z.string().trim().min(1).max(128),
    case_ids: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
  }),
  z.object({
    type: z.literal('query'),
    query: z.string().trim().min(1).max(256),
  }),
]);

const startSchema = z.object({
  ruleset_id: z.string().min(1),
  source: sourceSchema,
  connector_id: z.string().min(1).optional(),
  queries: z.array(z.string().trim().min(1).max(256)).min(1).max(20).optional(),
  top_k: z.number().int().min(1).max(100).optional().default(10),
  gate_mode: z.enum(['fast_llm', 'hybrid_async']).optional().default('fast_llm'),
  ai_provider: z.enum(['workers_ai', 'openai_compatible']).optional(),
  target: z.enum(['trafficlab', 'production']).optional(),
});

const continueSchema = z.object({
  run_id: z.string().min(1),
  rule_indexes: z.array(z.number().int().min(0).max(50)).max(50).optional(),
  confirm_low_confidence: z.boolean().optional(),
  gate_mode: z.enum(['fast_llm', 'hybrid_async']).optional(),
});

const runSchema = z.object({ run_id: z.string().min(1) });

const listSchema = z.object({
  ruleset_id: z.string().min(1).optional(),
  status: z.string().min(1).max(64).optional(),
  limit: z.number().int().min(1).max(100).optional().default(50),
});

const refreshSchema = z.object({
  run_id: z.string().min(1),
  gate_mode: z.enum(['fast_llm', 'hybrid_async']).optional(),
});

const retrySchema = z.object({ run_id: z.string().min(1) });

interface PreviewItem {
  query: string;
  query_hash: string;
  before_items: Array<Record<string, unknown>>;
  after_items: Array<Record<string, unknown>>;
  diff: Record<string, unknown>;
  warnings: unknown[];
}

interface BatchPreview {
  ruleset_id: string;
  ruleset_version: string;
  query_count: number;
  duplicate_count: number;
  simulated_mode: string;
  summary: Record<string, unknown>;
  items: PreviewItem[];
  failures: Array<Record<string, unknown>>;
  conflicts: { blocking: unknown[]; warnings: unknown[] };
}

function stepsOf(row: AutopilotRunRow): AutopilotStep[] {
  return safeJson<AutopilotStep[]>(row.steps_json, []);
}

function clusterIdsOf(row: AutopilotRunRow): string[] {
  const source = safeJson<Record<string, unknown>>(row.source_ref_json, {});
  const id = source.cluster_id;
  return typeof id === 'string' && id ? [id] : [];
}

function gateQueriesFromPreview(preview: BatchPreview | null): Array<Record<string, unknown>> {
  if (!preview) return [];
  return preview.items.slice(0, 20).map((item) => ({
    query: item.query,
    role: 'target',
    baseline_items: item.before_items.slice(0, 100).map((entry, index) => ({
      rank: index + 1,
      item_id: String(entry.item_id ?? ''),
      ...(typeof entry.title === 'string' ? { title: entry.title } : {}),
      ...(typeof entry.category === 'string' ? { category: entry.category } : {}),
      ...(typeof entry.price === 'number' ? { price: entry.price } : {}),
    })),
    candidate_items: item.after_items.slice(0, 100).map((entry, index) => ({
      rank: index + 1,
      item_id: String(entry.item_id ?? ''),
      ...(typeof entry.title === 'string' ? { title: entry.title } : {}),
      ...(typeof entry.category === 'string' ? { category: entry.category } : {}),
      ...(typeof entry.price === 'number' ? { price: entry.price } : {}),
    })),
  }));
}

function previewSnapshotOf(
  preview: BatchPreview,
  clusterIds: string[],
): Record<string, unknown> {
  return {
    queries: gateQueriesFromPreview(preview),
    batch_preview: preview,
    ...(clusterIds.length > 0 ? { cluster_ids: clusterIds } : {}),
  };
}

function batchPreviewOfSnapshot(value: unknown): BatchPreview | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const candidate = record.batch_preview ?? record;
  if (!candidate || typeof candidate !== 'object') return null;
  const items = (candidate as { items?: unknown }).items;
  return Array.isArray(items) ? (candidate as BatchPreview) : null;
}

async function queriesForSource(
  ctx: ActionContext,
  run: AutopilotRunRow,
  explicit?: string[],
): Promise<string[]> {
  if (explicit && explicit.length > 0) return explicit.slice(0, 20);
  const source = safeJson<Record<string, unknown>>(run.source_ref_json, {});
  if (source.type === 'query' && typeof source.query === 'string') return [source.query];
  const clusterId = typeof source.cluster_id === 'string' ? source.cluster_id : '';
  if (clusterId) {
    try {
      const cluster = ctx.demo?.enabled
        ? (demoClusterById(clusterId) as unknown as Record<string, unknown> | undefined)
        : await fetchCaseLoopCluster(ctx, clusterId);
      const queries = Array.isArray(cluster?.representative_queries)
        ? (cluster!.representative_queries as Array<Record<string, unknown>>)
            .map((entry) => (typeof entry.query === 'string' ? entry.query : ''))
            .filter(Boolean)
        : [];
      if (queries.length > 0) return queries.slice(0, 20);
    } catch {
      // Fall through to candidate rule patterns when cluster context is unavailable.
    }
  }
  const suggestion = run.suggestion_id
    ? await findSuggestionRow(ctx.db, ctx.tenantId, run.suggestion_id)
    : undefined;
  if (!suggestion) return [];
  return storedRulesOf(suggestion)
    .map((rule) => rule.match.pattern)
    .filter((pattern) => Boolean(pattern))
    .slice(0, 20);
}

function candidateConflictRules(rules: StoredAiRule[]): ConflictRule[] {
  return rules.map((rule) => ({
    id: `candidate_${rule.index}`,
    type: rule.type as RuleType,
    match_mode: rule.match.mode as MatchMode,
    match_pattern: rule.match.pattern,
    priority: rule.priority,
    payload: rule.payload as unknown as ConflictRule['payload'],
    starts_at: null,
    expires_at: null,
    enabled: true,
  }));
}

async function blockingCandidates(
  ctx: ActionContext,
  rulesetId: string,
  suggestion: AiSuggestionRow,
): Promise<{ blocking: unknown[]; warnings: unknown[]; conflicts: unknown[] }> {
  const rules = storedRulesOf(suggestion);
  const existing = await listRuleRows(ctx.db, ctx.tenantId, rulesetId);
  const conflicts = detectConflicts(
    [...existing.map(toConflictRule), ...candidateConflictRules(rules)],
    { now: ctx.now },
  );
  const blocking = conflicts.blocking.filter((entry) =>
    entry.rule_ids.some((id) => id.startsWith('candidate_')),
  );
  return {
    blocking,
    warnings: conflicts.warnings,
    conflicts: [...blocking, ...conflicts.warnings],
  };
}

async function detailOf(
  ctx: ActionContext,
  row: AutopilotRunRow,
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const suggestion = row.suggestion_id
    ? await findSuggestionRow(ctx.db, ctx.tenantId, row.suggestion_id)
    : undefined;
  return {
    run: mapRun(row),
    ...(suggestion ? { suggestion: mapSuggestion(suggestion) } : {}),
    ...(row.preview_snapshot_json
      ? { preview: safeJson<Record<string, unknown>>(row.preview_snapshot_json, {}) }
      : {}),
    ...extra,
  };
}

async function failRun(
  ctx: ActionContext,
  row: AutopilotRunRow,
  status: AutopilotStatus,
  stepName: 'generating' | 'validating' | 'previewing',
  code: string,
  message: string,
): Promise<AutopilotRunRow> {
  return updateRun(
    ctx.db,
    ctx.tenantId,
    row.id,
    {
      status,
      currentStep: stepName,
      steps: finishStep(stepsOf(row), 'generating', 'failed', ctx.now, {
        errorCode: code,
        errorMessage: message,
      }),
      error: { code, message },
    },
    ctx.now,
  );
}

async function handleGateOutcome(
  ctx: ActionContext,
  row: AutopilotRunRow,
  gateRunId: string,
  verdict: string | null,
  gateResult: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const steps = finishStep(stepsOf(row), 'gate', verdict === 'pass' ? 'succeeded' : 'failed', ctx.now, {
    outputRef: gateRunId,
    ...(verdict && verdict !== 'pass'
      ? { errorCode: 'gate_failed', errorMessage: `Gate verdict: ${verdict}` }
      : {}),
  });
  let updated = await updateRun(
    ctx.db,
    ctx.tenantId,
    row.id,
    {
      gateRunId,
      steps,
      ...(verdict === 'pass'
        ? { status: 'creating_experiment', currentStep: 'experiment' }
        : {
            status: 'waiting_gate',
            currentStep: 'gate',
            error: { code: 'gate_pending', message: 'Waiting for the QueryJudge callback' },
          }),
    },
    ctx.now,
  );
  if (verdict === 'pass') {
    return {
      run: await createExperimentAndPublish(
        pipelineRuntime(ctx),
        updated,
        ctx.actor.id,
      ),
      gate: gateResult,
    };
  }
  if (verdict === 'fail' || verdict === 'inconclusive') {
    updated = await updateRun(
      ctx.db,
      ctx.tenantId,
      row.id,
      {
        status: 'gate_failed',
        currentStep: 'gate',
        steps,
        error: {
          code: 'gate_failed',
          message: `QueryJudge gate returned ${verdict}`,
          gate: gateResult,
        },
      },
      ctx.now,
    );
  }
  return { run: mapRun(updated), gate: gateResult };
}

function pipelineRuntime(ctx: ActionContext): AutopilotPipelineRuntime {
  return {
    db: ctx.db,
    tenantId: ctx.tenantId,
    now: ctx.now,
    encryption: ctx.encryption,
    fetchImpl: ctx.fetchImpl,
    demo: ctx.demo?.enabled,
  };
}

async function submitGateForRun(
  ctx: ActionContext,
  registry: ActionRegistry,
  row: AutopilotRunRow,
  mode: 'fast_llm' | 'hybrid_async',
): Promise<Record<string, unknown>> {
  if (!row.ruleset_version) {
    throw new AppError('invalid_transition', 409, 'The run has no ruleset version to submit');
  }
  const preview = row.preview_snapshot_json
    ? batchPreviewOfSnapshot(safeJson<unknown>(row.preview_snapshot_json, null))
    : null;
  const queries = gateQueriesFromPreview(preview);
  if (queries.length === 0) {
    throw new AppError('invalid_params', 400, 'The run has no preview queries for the gate');
  }
  const steps = startStep(stepsOf(row), 'gate', ctx.now);
  await updateRun(
    ctx.db,
    ctx.tenantId,
    row.id,
    { status: 'submitting_gate', currentStep: 'gate', steps },
    ctx.now,
  );
  let release;
  try {
    release = (await registry.dispatch(
      'release.submitGate',
      ctx.actor,
      { ruleset_version: row.ruleset_version, mode, queries },
      ctx,
    )) as { gate_run_id: string; gate_verdict: string | null; gate_result: Record<string, unknown> };
  } catch (error) {
    const code = isAppError(error) ? error.code : 'upstream_error';
    const message = isAppError(error) ? error.message : 'Gate submission failed';
    const failed = await updateRun(
      ctx.db,
      ctx.tenantId,
      row.id,
      {
        status: 'gate_failed',
        currentStep: 'gate',
        steps: finishStep(steps, 'gate', 'failed', ctx.now, {
          errorCode: code,
          errorMessage: message,
        }),
        error: { code, message, ...(isAppError(error) && error.details ? { details: error.details } : {}) },
      },
      ctx.now,
    );
    return { run: mapRun(failed), gate: null };
  }
  const refreshed = await findRun(ctx.db, ctx.tenantId, row.id);
  if (!refreshed) throw new AppError('not_found', 404, 'Autopilot run not found');
  return handleGateOutcome(
    ctx,
    refreshed,
    release.gate_run_id,
    release.gate_verdict,
    release.gate_result ?? {},
  );
}

export function registerAutopilotActions(registry: ActionRegistry): void {
  registry.register({
    name: 'autopilot.start',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: startSchema,
    audit: {
      action: 'autopilot.start',
      targetType: 'autopilot_run',
      targetId: (result) => (result as { run: { run_id: string } }).run.run_id,
      detail: (result) => {
        const run = (result as { run: Record<string, unknown> }).run;
        return {
          status: run.status,
          ruleset_id: run.ruleset_id,
          suggestion_id: run.suggestion_id,
        };
      },
    },
    async handler(input, ctx) {
      if (input.target === 'production') {
        throw new AppError(
          'production_publish_requires_human',
          403,
          'Autopilot cannot publish to production; use the human approval flow',
        );
      }
      await findRuleset(ctx.db, ctx.tenantId, input.ruleset_id);
      const source = input.source as unknown as Record<string, unknown>;
      const { row, created } = await createOrGetRun(ctx.db, {
        tenantId: ctx.tenantId,
        rulesetId: input.ruleset_id,
        source,
        idempotencyKey: runKey(ctx.actor.id, input.ruleset_id, source),
        createdBy: ctx.actor.id,
        now: ctx.now,
      });
      if (!created) return detailOf(ctx, row, { duplicate: true });

      let current = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          status: 'generating',
          currentStep: 'generating',
          steps: startStep(stepsOf(row), 'generating', ctx.now),
        },
        ctx.now,
      );

      let suggestionRow: AiSuggestionRow;
      try {
        const suggestion = (await registry.dispatch(
          'ai.suggestRules',
          ctx.actor,
          {
            ...(source.type === 'cluster'
              ? { cluster_id: source.cluster_id, case_ids: source.case_ids }
              : { query: source.query }),
            ruleset_id: input.ruleset_id,
            connector_id: input.connector_id,
            ai_provider: input.ai_provider,
          },
          ctx,
        )) as { suggestion_id: string };
        suggestionRow = (await findSuggestionRow(ctx.db, ctx.tenantId, suggestion.suggestion_id))!;
      } catch (error) {
        const code = isAppError(error) ? error.code : 'upstream_error';
        const message = isAppError(error) ? error.message : 'AI generation failed';
        current = await failRun(
          ctx,
          current,
          'generation_failed',
          'generating',
          code,
          message,
        );
        return detailOf(ctx, current);
      }
      current = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          suggestionId: suggestionRow.id,
          currentStep: 'validating',
          steps: startStep(
            finishStep(stepsOf(current), 'generating', 'succeeded', ctx.now, {
              outputRef: suggestionRow.id,
            }),
            'validating',
            ctx.now,
          ),
        },
        ctx.now,
      );

      const validation = await blockingCandidates(ctx, input.ruleset_id, suggestionRow);
      if (validation.blocking.length > 0) {
        current = await updateRun(
          ctx.db,
          ctx.tenantId,
          row.id,
          {
            status: 'validation_failed',
            currentStep: 'validating',
            steps: finishStep(stepsOf(current), 'validating', 'failed', ctx.now, {
              errorCode: 'conflict_blocking',
              errorMessage: 'Candidate rules have blocking conflicts',
            }),
            error: {
              code: 'conflict_blocking',
              message: 'Candidate rules have blocking conflicts',
              conflicts: validation.conflicts,
            },
          },
          ctx.now,
        );
        return detailOf(ctx, current, { conflicts: validation.conflicts });
      }
      current = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          currentStep: 'previewing',
          steps: startStep(
            finishStep(stepsOf(current), 'validating', 'succeeded', ctx.now),
            'previewing',
            ctx.now,
          ),
        },
        ctx.now,
      );

      const queries = await queriesForSource(ctx, current, input.queries);
      let preview: BatchPreview;
      try {
        preview = (await registry.dispatch(
          'workbench.batchPreview',
          ctx.actor,
          {
            ruleset_id: input.ruleset_id,
            connector_id: input.connector_id,
            queries,
            top_k: input.top_k,
          },
          ctx,
        )) as BatchPreview;
      } catch (error) {
        const code = isAppError(error) ? error.code : 'upstream_error';
        const message = isAppError(error) ? error.message : 'Batch preview failed';
        current = await updateRun(
          ctx.db,
          ctx.tenantId,
          row.id,
          {
            status: 'preview_failed',
            currentStep: 'previewing',
            steps: finishStep(stepsOf(current), 'previewing', 'failed', ctx.now, {
              errorCode: code,
              errorMessage: message,
            }),
            error: {
              code,
              message,
              ...(isAppError(error) && error.details ? { details: error.details } : {}),
            },
          },
          ctx.now,
        );
        return detailOf(ctx, current);
      }
      const snapshot = previewSnapshotOf(preview, clusterIdsOf(current));
      current = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          status: 'awaiting_adoption',
          currentStep: 'adoption',
          previewSnapshot: snapshot,
          steps: finishStep(stepsOf(current), 'previewing', 'succeeded', ctx.now, {
            outputRef: `preview:${preview.query_count}`,
          }),
        },
        ctx.now,
      );
      return detailOf(ctx, current, { preview });
    },
  });

  registry.register({
    name: 'autopilot.continue',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: continueSchema,
    audit: {
      action: 'autopilot.continue',
      targetType: 'autopilot_run',
      targetId: (result) => (result as { run: { run_id: string } }).run.run_id,
      detail: (result) => ({ status: (result as { run: { status: string } }).run.status }),
    },
    async handler(input, ctx) {
      const row = await findRun(ctx.db, ctx.tenantId, input.run_id);
      if (!row) throw new AppError('not_found', 404, 'Autopilot run not found');
      if (row.status !== 'awaiting_adoption') {
        throw new AppError('invalid_transition', 409, `Run cannot adopt from ${row.status}`);
      }
      if (!row.suggestion_id) {
        throw new AppError('invalid_transition', 409, 'Run has no AI suggestion to adopt');
      }
      const adoptionStarted = startStep(stepsOf(row), 'adoption', ctx.now);
      let accepted;
      try {
        accepted = (await registry.dispatch(
          'ai.acceptSuggestion',
          ctx.actor,
          {
            suggestion_id: row.suggestion_id,
            ruleset_id: row.ruleset_id,
            rule_indexes: input.rule_indexes,
            confirm_low_confidence: input.confirm_low_confidence,
          },
          ctx,
        )) as { accepted_rule_ids: string[] };
      } catch (error) {
        await updateRun(
          ctx.db,
          ctx.tenantId,
          row.id,
          { steps: finishStep(adoptionStarted, 'adoption', 'failed', ctx.now) },
          ctx.now,
        );
        throw error;
      }
      const adopted = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          currentStep: 'version',
          steps: startStep(
            finishStep(adoptionStarted, 'adoption', 'succeeded', ctx.now, {
              outputRef: `${accepted.accepted_rule_ids.length} rules`,
            }),
            'version',
            ctx.now,
          ),
        },
        ctx.now,
      );
      let release;
      try {
        release = (await registry.dispatch(
          'release.create',
          ctx.actor,
          {
            ruleset_id: row.ruleset_id,
            target: 'trafficlab',
            preview_snapshot: adopted.preview_snapshot_json
              ? safeJson<Record<string, unknown>>(adopted.preview_snapshot_json, {})
              : undefined,
          },
          ctx,
        )) as { ruleset_version: string };
      } catch (error) {
        const code = isAppError(error) ? error.code : 'internal_error';
        const message = isAppError(error) ? error.message : 'Version creation failed';
        const failed = await updateRun(
          ctx.db,
          ctx.tenantId,
          row.id,
          {
            status: 'version_failed',
            currentStep: 'version',
            steps: finishStep(stepsOf(adopted), 'version', 'failed', ctx.now, {
              errorCode: code,
              errorMessage: message,
            }),
            error: { code, message },
          },
          ctx.now,
        );
        return detailOf(ctx, failed);
      }
      const versioned = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          status: 'version_created',
          currentStep: 'gate',
          rulesetVersion: release.ruleset_version,
          steps: finishStep(stepsOf(adopted), 'version', 'succeeded', ctx.now, {
            outputRef: release.ruleset_version,
          }),
          error: null,
        },
        ctx.now,
      );
      return submitGateForRun(
        ctx,
        registry,
        versioned,
        input.gate_mode ?? 'fast_llm',
      );
    },
  });

  registry.register({
    name: 'autopilot.refreshGate',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: refreshSchema,
    audit: {
      action: 'autopilot.refreshGate',
      targetType: 'autopilot_run',
      targetId: (result) => (result as { run: { run_id: string } }).run.run_id,
    },
    async handler(input, ctx) {
      const row = await findRun(ctx.db, ctx.tenantId, input.run_id);
      if (!row) throw new AppError('not_found', 404, 'Autopilot run not found');
      if (!row.ruleset_version) {
        throw new AppError('invalid_transition', 409, 'Run has no gate to refresh');
      }
      let release;
      try {
        release = (await registry.dispatch(
          'release.refreshGate',
          ctx.actor,
          { ruleset_version: row.ruleset_version },
          ctx,
        )) as { gate_run_id: string; gate_verdict: string | null; gate_result: Record<string, unknown> };
      } catch (error) {
        if (isAppError(error)) throw error;
        throw new AppError('upstream_error', 502, 'Gate refresh failed');
      }
      return handleGateOutcome(
        ctx,
        row,
        release.gate_run_id,
        release.gate_verdict,
        release.gate_result ?? {},
      );
    },
  });

  registry.register({
    name: 'autopilot.retry',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: retrySchema,
    audit: {
      action: 'autopilot.retry',
      targetType: 'autopilot_run',
      targetId: (result) => (result as { run: { run_id: string } }).run.run_id,
    },
    async handler(input, ctx) {
      const row = await findRun(ctx.db, ctx.tenantId, input.run_id);
      if (!row) throw new AppError('not_found', 404, 'Autopilot run not found');
      if (row.status === 'experiment_failed') {
        if (row.experiment_id) {
          return { run: await reconcileExistingExperiment(ctx, row) };
        }
        const retried = await updateRun(
          ctx.db,
          ctx.tenantId,
          row.id,
          {
            status: 'creating_experiment',
            currentStep: 'experiment',
            error: null,
            steps: startStep(stepsOf(row), 'experiment', ctx.now),
          },
          ctx.now,
        );
        return { run: await createExperimentAndPublish(pipelineRuntime(ctx), retried, ctx.actor.id) };
      }
      if (row.status === 'gate_failed') {
        return submitGateForRun(ctx, registry, row, 'fast_llm');
      }
      throw new AppError('invalid_transition', 409, `Run cannot retry from ${row.status}`);
    },
  });

  registry.register({
    name: 'autopilot.cancel',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: runSchema,
    audit: {
      action: 'autopilot.cancel',
      targetType: 'autopilot_run',
      targetId: (result) => (result as { run_id: string }).run_id,
    },
    async handler(input, ctx) {
      const row = await findRun(ctx.db, ctx.tenantId, input.run_id);
      if (!row) throw new AppError('not_found', 404, 'Autopilot run not found');
      if (row.status === 'completed' || row.status === 'cancelled') {
        throw new AppError('invalid_transition', 409, `Run cannot be cancelled from ${row.status}`);
      }
      const updated = await updateRun(
        ctx.db,
        ctx.tenantId,
        row.id,
        {
          status: 'cancelled',
          currentStep: 'cancelled',
          error: { code: 'cancelled', message: 'Cancelled by the operator' },
        },
        ctx.now,
      );
      return mapRun(updated);
    },
  });

  registry.register({
    name: 'autopilot.get',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read', 'mcp:agent'],
    input: runSchema,
    async handler(input, ctx) {
      const row = await findRun(ctx.db, ctx.tenantId, input.run_id);
      if (!row) throw new AppError('not_found', 404, 'Autopilot run not found');
      return detailOf(ctx, row);
    },
  });

  registry.register({
    name: 'autopilot.list',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'delivery:read', 'mcp:agent'],
    input: listSchema,
    async handler(input, ctx) {
      const rows = await listRuns(ctx.db, ctx.tenantId, input);
      return { items: rows.map(mapRun) };
    },
  });
}

async function reconcileExistingExperiment(
  ctx: ActionContext,
  row: AutopilotRunRow,
): Promise<AutopilotRunRecord> {
  if (!row.ruleset_version || !row.experiment_id) {
    throw new AppError('invalid_transition', 409, 'Run has no experiment to reconcile');
  }
  const release = await findRelease(ctx.db, ctx.tenantId, row.ruleset_version);
  if (release.status !== 'published_experiment') {
    await ctx.db.run(
      `update ruleset_releases
          set status = 'published_experiment', linked_experiment_id = ?, target = 'trafficlab',
              published_by = ?, published_at = ?
        where tenant_id = ? and ruleset_version = ?`,
      [
        row.experiment_id,
        ctx.actor.id,
        ctx.now.toISOString(),
        ctx.tenantId,
        row.ruleset_version,
      ],
    );
  } else {
    await ctx.db.run(
      `update ruleset_releases set linked_experiment_id = ?, target = 'trafficlab'
        where tenant_id = ? and ruleset_version = ?`,
      [row.experiment_id, ctx.tenantId, row.ruleset_version],
    );
  }
  const updated = await updateRun(
    ctx.db,
    ctx.tenantId,
    row.id,
    {
      status: 'completed',
      currentStep: 'completed',
      steps: finishStep(stepsOf(row), 'experiment', 'succeeded', ctx.now, {
        outputRef: row.experiment_id,
      }),
      error: null,
    },
    ctx.now,
  );
  return mapRun(updated);
}

/** Resumes a waiting autopilot run after a QueryJudge `gate.completed` callback. */
export async function resumeAutopilotAfterGate(
  runtime: AutopilotPipelineRuntime,
  gateRunId: string,
  verdict: string | null,
): Promise<AutopilotRunRecord | null> {
  const row = await findRunByGate(runtime.db, runtime.tenantId, gateRunId);
  if (!row) return null;
  if (row.status !== 'waiting_gate' && row.status !== 'submitting_gate') return null;
  const steps = finishStep(stepsOf(row), 'gate', verdict === 'pass' ? 'succeeded' : 'failed', runtime.now, {
    outputRef: gateRunId,
    ...(verdict && verdict !== 'pass'
      ? { errorCode: 'gate_failed', errorMessage: `Gate verdict: ${verdict}` }
      : {}),
  });
  if (verdict === 'pass') {
    const advanced = await updateRun(
      runtime.db,
      runtime.tenantId,
      row.id,
      { status: 'creating_experiment', currentStep: 'experiment', steps, error: null },
      runtime.now,
    );
    return createExperimentAndPublish(runtime, advanced, row.created_by);
  }
  return mapRun(
    await updateRun(
      runtime.db,
      runtime.tenantId,
      row.id,
      {
        status: verdict === 'fail' || verdict === 'inconclusive' ? 'gate_failed' : 'waiting_gate',
        currentStep: 'gate',
        steps,
        error:
          verdict === 'fail' || verdict === 'inconclusive'
            ? { code: 'gate_failed', message: `QueryJudge gate returned ${verdict}` }
            : { code: 'gate_pending', message: 'Waiting for the QueryJudge callback' },
      },
      runtime.now,
    ),
  );
}
