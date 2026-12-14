import type { Database } from '../db/types.js';
import { randomId } from '../ids.js';

export const AUTOPILOT_STATUSES = [
  'queued',
  'generating',
  'validating',
  'previewing',
  'awaiting_adoption',
  'version_created',
  'submitting_gate',
  'waiting_gate',
  'creating_experiment',
  'experiment_created',
  'completed',
  'generation_failed',
  'validation_failed',
  'preview_failed',
  'version_failed',
  'gate_failed',
  'experiment_failed',
  'cancelled',
] as const;
export type AutopilotStatus = (typeof AUTOPILOT_STATUSES)[number];

export const AUTOPILOT_STEPS = [
  'generating',
  'validating',
  'previewing',
  'adoption',
  'version',
  'gate',
  'experiment',
] as const;
export type AutopilotStepName = (typeof AUTOPILOT_STEPS)[number];

export type AutopilotStepStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';

export interface AutopilotStep {
  name: AutopilotStepName;
  status: AutopilotStepStatus;
  started_at: string | null;
  finished_at: string | null;
  attempts: number;
  error_code?: string | null;
  error_message?: string | null;
  output_ref?: string | null;
}

export interface AutopilotRunRow {
  id: string;
  tenant_id: string;
  ruleset_id: string;
  suggestion_id: string | null;
  status: AutopilotStatus;
  current_step: AutopilotStepName | 'queued' | 'completed' | 'cancelled';
  steps_json: string;
  source_ref_json: string;
  preview_snapshot_json: string | null;
  ruleset_version: string | null;
  gate_run_id: string | null;
  experiment_id: string | null;
  error_json: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AutopilotRunRecord {
  run_id: string;
  ruleset_id: string;
  suggestion_id: string | null;
  status: AutopilotStatus;
  current_step: string;
  steps: AutopilotStep[];
  source: Record<string, unknown>;
  preview_snapshot: Record<string, unknown> | null;
  ruleset_version: string | null;
  gate_run_id: string | null;
  experiment_id: string | null;
  error: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export function safeJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function mapRun(row: AutopilotRunRow): AutopilotRunRecord {
  return {
    run_id: row.id,
    ruleset_id: row.ruleset_id,
    suggestion_id: row.suggestion_id,
    status: row.status,
    current_step: row.current_step,
    steps: safeJson<AutopilotStep[]>(row.steps_json, []),
    source: safeJson<Record<string, unknown>>(row.source_ref_json, {}),
    preview_snapshot: row.preview_snapshot_json
      ? safeJson<Record<string, unknown>>(row.preview_snapshot_json, {})
      : null,
    ruleset_version: row.ruleset_version,
    gate_run_id: row.gate_run_id,
    experiment_id: row.experiment_id,
    error: row.error_json ? safeJson<Record<string, unknown>>(row.error_json, {}) : null,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const TERMINAL_STATUSES: AutopilotStatus[] = [
  'completed',
  'generation_failed',
  'validation_failed',
  'preview_failed',
  'version_failed',
  'gate_failed',
  'experiment_failed',
  'cancelled',
];

export function isTerminal(status: AutopilotStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function initialSteps(now: Date): AutopilotStep[] {
  return AUTOPILOT_STEPS.map((name) => ({
    name,
    status: 'pending',
    started_at: null,
    finished_at: null,
    attempts: 0,
    error_code: null,
    error_message: null,
    output_ref: null,
  }));
}

export function startStep(steps: AutopilotStep[], name: AutopilotStepName, now: Date): AutopilotStep[] {
  return steps.map((step) =>
    step.name === name
      ? {
          ...step,
          status: 'running',
          started_at: now.toISOString(),
          finished_at: null,
          attempts: step.attempts + 1,
          error_code: null,
          error_message: null,
        }
      : step,
  );
}

export function finishStep(
  steps: AutopilotStep[],
  name: AutopilotStepName,
  status: 'succeeded' | 'failed' | 'skipped',
  now: Date,
  extra: { errorCode?: string; errorMessage?: string; outputRef?: string } = {},
): AutopilotStep[] {
  return steps.map((step) =>
    step.name === name
      ? {
          ...step,
          status,
          finished_at: now.toISOString(),
          error_code: extra.errorCode ?? null,
          error_message: extra.errorMessage ?? null,
          output_ref: extra.outputRef ?? step.output_ref ?? null,
        }
      : step,
  );
}

export async function findRun(
  db: Database,
  tenantId: string,
  id: string,
): Promise<AutopilotRunRow | undefined> {
  return db.get<AutopilotRunRow>('select * from autopilot_runs where tenant_id = ? and id = ?', [
    tenantId,
    id,
  ]);
}

export async function findRunByGate(
  db: Database,
  tenantId: string,
  gateRunId: string,
): Promise<AutopilotRunRow | undefined> {
  return db.get<AutopilotRunRow>(
    'select * from autopilot_runs where tenant_id = ? and gate_run_id = ? order by created_at desc limit 1',
    [tenantId, gateRunId],
  );
}

export async function listRuns(
  db: Database,
  tenantId: string,
  filters: { ruleset_id?: string; status?: string; limit?: number } = {},
): Promise<AutopilotRunRow[]> {
  const clauses = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (filters.ruleset_id) {
    clauses.push('ruleset_id = ?');
    params.push(filters.ruleset_id);
  }
  if (filters.status) {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
  return db.all<AutopilotRunRow>(
    `select * from autopilot_runs where ${clauses.join(' and ')}
      order by created_at desc, id desc limit ?`,
    [...params, limit],
  );
}

export interface CreateRunInput {
  tenantId: string;
  rulesetId: string;
  suggestionId?: string | null;
  source: Record<string, unknown>;
  idempotencyKey: string;
  createdBy: string;
  now: Date;
}

export async function createOrGetRun(
  db: Database,
  input: CreateRunInput,
): Promise<{ row: AutopilotRunRow; created: boolean }> {
  const existing = await db.get<AutopilotRunRow>(
    'select * from autopilot_runs where tenant_id = ? and idempotency_key = ?',
    [input.tenantId, input.idempotencyKey],
  );
  if (existing && !isTerminal(existing.status)) {
    return { row: existing, created: false };
  }
  if (existing) {
    return { row: existing, created: false };
  }
  const id = randomId('apr');
  const at = input.now.toISOString();
  try {
    await db.run(
      `insert into autopilot_runs
        (id, tenant_id, ruleset_id, suggestion_id, status, current_step, steps_json,
         source_ref_json, preview_snapshot_json, ruleset_version, gate_run_id, experiment_id,
         error_json, idempotency_key, created_by, created_at, updated_at)
       values (?, ?, ?, ?, 'queued', 'queued', ?, ?, null, null, null, null, null, ?, ?, ?, ?)`,
      [
        id,
        input.tenantId,
        input.rulesetId,
        input.suggestionId ?? null,
        JSON.stringify(initialSteps(input.now)),
        JSON.stringify(input.source),
        input.idempotencyKey,
        input.createdBy,
        at,
        at,
      ],
    );
  } catch (error) {
    const message = String((error as { message?: string }).message ?? '');
    if (message.includes('UNIQUE constraint failed')) {
      const row = await db.get<AutopilotRunRow>(
        'select * from autopilot_runs where tenant_id = ? and idempotency_key = ?',
        [input.tenantId, input.idempotencyKey],
      );
      if (row) return { row, created: false };
    }
    throw error;
  }
  const row = await findRun(db, input.tenantId, id);
  if (!row) throw new Error('Autopilot run insert failed');
  return { row, created: true };
}

export interface UpdateRunInput {
  status?: AutopilotStatus;
  currentStep?: AutopilotRunRow['current_step'];
  steps?: AutopilotStep[];
  suggestionId?: string | null;
  previewSnapshot?: Record<string, unknown> | null;
  rulesetVersion?: string | null;
  gateRunId?: string | null;
  experimentId?: string | null;
  error?: Record<string, unknown> | null;
}

export async function updateRun(
  db: Database,
  tenantId: string,
  id: string,
  patch: UpdateRunInput,
  now: Date,
): Promise<AutopilotRunRow> {
  const current = await findRun(db, tenantId, id);
  if (!current) throw new Error('Autopilot run not found');
  await db.run(
    `update autopilot_runs
        set status = ?, current_step = ?, steps_json = ?, suggestion_id = ?,
            preview_snapshot_json = ?, ruleset_version = ?, gate_run_id = ?, experiment_id = ?,
            error_json = ?, updated_at = ?
      where tenant_id = ? and id = ?`,
    [
      patch.status ?? current.status,
      patch.currentStep ?? current.current_step,
      patch.steps ? JSON.stringify(patch.steps) : current.steps_json,
      patch.suggestionId !== undefined ? patch.suggestionId : current.suggestion_id,
      patch.previewSnapshot !== undefined
        ? patch.previewSnapshot
          ? JSON.stringify(patch.previewSnapshot)
          : null
        : current.preview_snapshot_json,
      patch.rulesetVersion !== undefined ? patch.rulesetVersion : current.ruleset_version,
      patch.gateRunId !== undefined ? patch.gateRunId : current.gate_run_id,
      patch.experimentId !== undefined ? patch.experimentId : current.experiment_id,
      patch.error !== undefined ? (patch.error ? JSON.stringify(patch.error) : null) : current.error_json,
      now.toISOString(),
      tenantId,
      id,
    ],
  );
  const row = await findRun(db, tenantId, id);
  if (!row) throw new Error('Autopilot run not found after update');
  return row;
}

/** Deterministic idempotency key for "same actor + ruleset + source". */
export function runKey(actorId: string, rulesetId: string, source: Record<string, unknown>): string {
  return JSON.stringify([
    actorId,
    rulesetId,
    source.type,
    source.cluster_id ?? source.query ?? '',
  ]);
}
