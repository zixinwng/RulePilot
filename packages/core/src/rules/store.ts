import type { Database } from '../db/types.js';
import { notFound } from '../errors.js';
import type { ConflictRule } from './conflicts.js';
import type { RuleSource } from './compiler.js';
import {
  parseAuthoringPayload,
  type AuthoringPayload,
  type MatchMode,
  type RuleInput,
  type RuleType,
} from './schemas.js';

export interface RulesetRow {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  connector_id: string | null;
  active_ruleset_version: string | null;
  next_seq: number;
  conflict_summary_json: string;
  created_at: string;
  updated_at: string;
}

export interface RuleRow {
  id: string;
  tenant_id: string;
  ruleset_id: string;
  type: RuleType;
  match_mode: MatchMode;
  match_pattern: string;
  priority: number;
  payload_json: string;
  starts_at: string | null;
  expires_at: string | null;
  enabled: number;
  source_cluster_id: string | null;
  source_case_id: string | null;
  created_at: string;
  updated_at: string;
}

export function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function mapRuleset(row: RulesetRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    connector_id: row.connector_id,
    active_ruleset_version: row.active_ruleset_version,
    next_seq: row.next_seq,
    conflict_summary: safeJson(row.conflict_summary_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function rowPayload(row: RuleRow): AuthoringPayload {
  try {
    return parseAuthoringPayload(row.type, safeJson(row.payload_json));
  } catch {
    return {} as AuthoringPayload;
  }
}

export function mapRule(row: RuleRow) {
  return {
    id: row.id,
    ruleset_id: row.ruleset_id,
    type: row.type,
    match: { mode: row.match_mode, pattern: row.match_pattern },
    priority: row.priority,
    payload: rowPayload(row),
    starts_at: row.starts_at,
    expires_at: row.expires_at,
    enabled: row.enabled === 1,
    source_cluster_id: row.source_cluster_id,
    source_case_id: row.source_case_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function findRuleset(db: Database, tenantId: string, id: string): Promise<RulesetRow> {
  const row = await db.get<RulesetRow>('select * from rule_sets where id = ? and tenant_id = ?', [
    id,
    tenantId,
  ]);
  if (!row) throw notFound('Rule set not found');
  return row;
}

export async function findRule(db: Database, tenantId: string, id: string): Promise<RuleRow> {
  const row = await db.get<RuleRow>('select * from rules where id = ? and tenant_id = ?', [
    id,
    tenantId,
  ]);
  if (!row) throw notFound('Rule not found');
  return row;
}

export async function listRuleRows(
  db: Database,
  tenantId: string,
  rulesetId: string,
): Promise<RuleRow[]> {
  return db.all<RuleRow>(
    'select * from rules where tenant_id = ? and ruleset_id = ? order by priority desc, id asc',
    [tenantId, rulesetId],
  );
}

export function toRuleSource(row: RuleRow): RuleSource {
  return {
    id: row.id,
    type: row.type,
    match_mode: row.match_mode,
    match_pattern: row.match_pattern,
    priority: row.priority,
    payload: rowPayload(row),
    starts_at: row.starts_at,
    expires_at: row.expires_at,
    enabled: row.enabled === 1,
  };
}

export function toConflictRule(row: RuleRow): ConflictRule {
  return toRuleSource(row);
}

export function ruleInputFromRow(row: RuleRow): RuleInput {
  return {
    type: row.type,
    match: { mode: row.match_mode, pattern: row.match_pattern },
    priority: row.priority,
    payload: rowPayload(row),
    starts_at: row.starts_at,
    expires_at: row.expires_at,
    enabled: row.enabled === 1,
    source_cluster_id: row.source_cluster_id,
    source_case_id: row.source_case_id,
  };
}
