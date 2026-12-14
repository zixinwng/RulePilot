import type { Database } from '../db/types.js';
import { randomId } from '../ids.js';
import type {
  AiSuggestionRecord,
  AiSuggestionSource,
  AiSuggestionStatus,
  StoredAiRule,
} from './types.js';

export interface AiSuggestionRow {
  id: string;
  tenant_id: string;
  source_type: 'cluster' | 'query';
  source_cluster_id: string | null;
  source_case_id: string | null;
  source_case_ids_json: string | null;
  source_query: string | null;
  ruleset_id: string | null;
  provider: string;
  model: string;
  confidence_max: number;
  status: AiSuggestionStatus;
  rules_json: string;
  warnings_json: string;
  accepted_rules_json: string | null;
  accepted_at: string | null;
  created_by: string;
  created_at: string;
}

function safeJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function sourceOfRow(row: AiSuggestionRow): AiSuggestionSource {
  if (row.source_type === 'cluster') {
    const storedCaseIds = safeJson<string[]>(row.source_case_ids_json, []);
    const caseIds = storedCaseIds.length > 0
      ? storedCaseIds
      : row.source_case_id
        ? [row.source_case_id]
        : [];
    return {
      type: 'cluster',
      cluster_id: row.source_cluster_id ?? '',
      ...(caseIds.length > 0 ? { case_ids: caseIds } : {}),
    };
  }
  return { type: 'query', query: row.source_query ?? '' };
}

export function mapSuggestion(row: AiSuggestionRow): AiSuggestionRecord {
  const rules = safeJson<StoredAiRule[]>(row.rules_json, []);
  return {
    suggestion_id: row.id,
    source: sourceOfRow(row),
    model: { provider: row.provider, name: row.model },
    rules,
    warnings: safeJson<string[]>(row.warnings_json, []),
    confidence_max: row.confidence_max,
    status: row.status,
    ruleset_id: row.ruleset_id,
    created_at: row.created_at,
  };
}

export function newSuggestionId(): string {
  return randomId('ais');
}

export interface InsertSuggestionInput {
  id: string;
  tenantId: string;
  source: AiSuggestionSource;
  rulesetId?: string | null;
  provider: string;
  model: string;
  status: AiSuggestionStatus;
  rules?: StoredAiRule[];
  warnings?: string[];
  confidenceMax?: number;
  createdBy: string;
  now: Date;
}

export async function insertSuggestion(
  db: Database,
  input: InsertSuggestionInput,
): Promise<AiSuggestionRow> {
  const caseIds = input.source.type === 'cluster' ? input.source.case_ids ?? [] : [];
  await db.run(
    `insert into ai_suggestions
      (id, tenant_id, source_type, source_cluster_id, source_case_id, source_case_ids_json,
       source_query, ruleset_id, provider, model, confidence_max, status, rules_json,
       warnings_json, accepted_rules_json, accepted_at, created_by, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, ?, ?)`,
    [
      input.id,
      input.tenantId,
      input.source.type,
      input.source.type === 'cluster' ? input.source.cluster_id : null,
      caseIds[0] ?? null,
      caseIds.length > 0 ? JSON.stringify(caseIds) : null,
      input.source.type === 'query' ? input.source.query : null,
      input.rulesetId ?? null,
      input.provider,
      input.model,
      input.confidenceMax ?? 0,
      input.status,
      JSON.stringify(input.rules ?? []),
      JSON.stringify(input.warnings ?? []),
      input.createdBy,
      input.now.toISOString(),
    ],
  );
  const row = await findSuggestionRow(db, input.tenantId, input.id);
  if (!row) throw new Error('Suggestion insert failed');
  return row;
}

export async function updateSuggestion(
  db: Database,
  tenantId: string,
  id: string,
  patch: {
    status?: AiSuggestionStatus;
    rules?: StoredAiRule[];
    warnings?: string[];
    confidenceMax?: number;
    rulesetId?: string | null;
    acceptedRules?: Array<Record<string, unknown>>;
    acceptedAt?: string | null;
  },
): Promise<AiSuggestionRow> {
  const current = await findSuggestionRow(db, tenantId, id);
  if (!current) throw new Error('Suggestion not found');
  await db.run(
    `update ai_suggestions
        set status = ?, rules_json = ?, warnings_json = ?, confidence_max = ?,
            ruleset_id = ?, accepted_rules_json = ?, accepted_at = ?
      where tenant_id = ? and id = ?`,
    [
      patch.status ?? current.status,
      patch.rules ? JSON.stringify(patch.rules) : current.rules_json,
      patch.warnings ? JSON.stringify(patch.warnings) : current.warnings_json,
      patch.confidenceMax ?? current.confidence_max,
      patch.rulesetId !== undefined ? patch.rulesetId : current.ruleset_id,
      patch.acceptedRules !== undefined
        ? JSON.stringify(patch.acceptedRules)
        : current.accepted_rules_json,
      patch.acceptedAt !== undefined ? patch.acceptedAt : current.accepted_at,
      tenantId,
      id,
    ],
  );
  const row = await findSuggestionRow(db, tenantId, id);
  if (!row) throw new Error('Suggestion not found after update');
  return row;
}

export async function findSuggestionRow(
  db: Database,
  tenantId: string,
  id: string,
): Promise<AiSuggestionRow | undefined> {
  return db.get<AiSuggestionRow>(
    'select * from ai_suggestions where tenant_id = ? and id = ?',
    [tenantId, id],
  );
}

export function acceptedRulesOf(row: AiSuggestionRow): Array<Record<string, unknown>> {
  return safeJson<Array<Record<string, unknown>>>(row.accepted_rules_json, []);
}

export function storedRulesOf(row: AiSuggestionRow): StoredAiRule[] {
  return safeJson<StoredAiRule[]>(row.rules_json, []);
}
