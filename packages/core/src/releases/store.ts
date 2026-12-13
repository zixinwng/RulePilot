import type { Database } from '../db/types.js';
import { AppError } from '../errors.js';

export const RELEASE_STATUSES = [
  'draft',
  'pending_approval',
  'published_experiment',
  'active',
  'superseded',
  'rolled_back',
] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

export const RELEASE_TARGETS = ['trafficlab', 'production'] as const;
export type ReleaseTarget = (typeof RELEASE_TARGETS)[number];

export const ALLOWED_TRANSITIONS: Record<ReleaseStatus, ReleaseStatus[]> = {
  draft: ['pending_approval', 'published_experiment', 'active'],
  pending_approval: ['draft', 'active'],
  published_experiment: ['active', 'rolled_back'],
  active: ['superseded', 'rolled_back'],
  superseded: ['active'],
  rolled_back: [],
};

export interface ReleaseRow {
  ruleset_version: string;
  tenant_id: string;
  ruleset_id: string;
  seq: number;
  target: ReleaseTarget;
  status: ReleaseStatus;
  compiled_payload_json: string;
  conflict_summary_json: string;
  preview_snapshot_json: string | null;
  gate_run_id: string | null;
  gate_mode: string | null;
  gate_verdict: string | null;
  gate_result_json: string | null;
  gate_attempts: number;
  linked_experiment_id: string | null;
  approval_status: 'none' | 'pending' | 'approved' | 'rejected';
  approval_requested_by: string | null;
  approved_by: string | null;
  published_by: string | null;
  created_at: string;
  published_at: string | null;
  rolled_back_at: string | null;
}

function safeJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function mapRelease(row: ReleaseRow) {
  return {
    ruleset_version: row.ruleset_version,
    ruleset_id: row.ruleset_id,
    seq: row.seq,
    target: row.target,
    status: row.status,
    compiled_payload: safeJson(row.compiled_payload_json),
    conflict_summary: safeJson(row.conflict_summary_json) ?? {},
    preview_snapshot: safeJson(row.preview_snapshot_json),
    gate_run_id: row.gate_run_id,
    gate_mode: row.gate_mode,
    gate_verdict: row.gate_verdict,
    gate_result: safeJson(row.gate_result_json),
    linked_experiment_id: row.linked_experiment_id,
    approval_status: row.approval_status,
    approval_requested_by: row.approval_requested_by,
    approved_by: row.approved_by,
    published_by: row.published_by,
    created_at: row.created_at,
    published_at: row.published_at,
    rolled_back_at: row.rolled_back_at,
  };
}

export async function findRelease(
  db: Database,
  tenantId: string,
  rulesetVersion: string,
): Promise<ReleaseRow> {
  const row = await db.get<ReleaseRow>(
    'select * from ruleset_releases where tenant_id = ? and ruleset_version = ?',
    [tenantId, rulesetVersion],
  );
  if (!row) throw new AppError('release_not_found', 404, 'Ruleset release not found');
  return row;
}

export async function findReleaseBySeq(
  db: Database,
  tenantId: string,
  rulesetId: string,
  seq: number,
): Promise<ReleaseRow | undefined> {
  return db.get<ReleaseRow>(
    'select * from ruleset_releases where tenant_id = ? and ruleset_id = ? and seq = ?',
    [tenantId, rulesetId, seq],
  );
}

export async function listReleases(
  db: Database,
  tenantId: string,
  filters: { ruleset_id?: string; statuses?: ReleaseStatus[] } = {},
): Promise<ReleaseRow[]> {
  const clauses = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (filters.ruleset_id) {
    clauses.push('ruleset_id = ?');
    params.push(filters.ruleset_id);
  }
  if (filters.statuses && filters.statuses.length > 0) {
    clauses.push(`status in (${filters.statuses.map(() => '?').join(', ')})`);
    params.push(...filters.statuses);
  }
  return db.all<ReleaseRow>(
    `select * from ruleset_releases where ${clauses.join(' and ')} order by created_at desc, seq desc`,
    params,
  );
}

export function assertTransition(from: ReleaseStatus, to: ReleaseStatus): void {
  if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
    throw new AppError(
      'invalid_transition',
      409,
      `Release cannot transition from ${from} to ${to}`,
      { from, to },
    );
  }
}

export async function transitionRelease(
  db: Database,
  row: ReleaseRow,
  to: ReleaseStatus,
  updates: {
    published_by?: string | null;
    published_at?: string | null;
    rolled_back_at?: string | null;
  } = {},
): Promise<ReleaseRow> {
  assertTransition(row.status, to);
  const assignments = ['status = ?'];
  const params: unknown[] = [to];
  if (updates.published_by !== undefined) {
    assignments.push('published_by = ?');
    params.push(updates.published_by);
  }
  if (updates.published_at !== undefined) {
    assignments.push('published_at = ?');
    params.push(updates.published_at);
  }
  if (updates.rolled_back_at !== undefined) {
    assignments.push('rolled_back_at = ?');
    params.push(updates.rolled_back_at);
  }
  params.push(row.tenant_id, row.ruleset_version);
  await db.run(
    `update ruleset_releases set ${assignments.join(', ')} where tenant_id = ? and ruleset_version = ?`,
    params,
  );
  return findRelease(db, row.tenant_id, row.ruleset_version);
}

/** Marks the current active release superseded when a new version takes the pointer. */
export async function supersedeActive(
  db: Database,
  tenantId: string,
  rulesetId: string,
  exceptVersion: string,
): Promise<void> {
  await db.run(
    `update ruleset_releases
        set status = 'superseded'
      where tenant_id = ? and ruleset_id = ? and status = 'active' and ruleset_version <> ?`,
    [tenantId, rulesetId, exceptVersion],
  );
}

export async function findActiveRelease(
  db: Database,
  tenantId: string,
  rulesetId: string,
): Promise<ReleaseRow | undefined> {
  return db.get<ReleaseRow>(
    `select * from ruleset_releases
      where tenant_id = ? and ruleset_id = ? and status = 'active'
      order by seq desc limit 1`,
    [tenantId, rulesetId],
  );
}

/** Finds the most recent stable version that can be restored by rollback. */
export async function findPreviousStableRelease(
  db: Database,
  tenantId: string,
  rulesetId: string,
  currentSeq: number,
): Promise<ReleaseRow | undefined> {
  return db.get<ReleaseRow>(
    `select * from ruleset_releases
      where tenant_id = ? and ruleset_id = ? and seq < ?
        and status in ('superseded', 'active')
      order by seq desc limit 1`,
    [tenantId, rulesetId, currentSeq],
  );
}
