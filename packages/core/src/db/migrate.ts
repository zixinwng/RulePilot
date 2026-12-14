import type { Database } from './types.js';

export const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  next_blocklist_seq INTEGER NOT NULL DEFAULT 0,
  active_blocklist_version TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  membership_id TEXT NOT NULL REFERENCES memberships(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  ip TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_logs_tenant_created_idx ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_tenant_action_idx ON audit_logs (tenant_id, action);

CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TABLE IF NOT EXISTS search_connectors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  endpoint TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  credentials_encrypted TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS search_connectors_tenant_idx ON search_connectors (tenant_id, created_at);

CREATE TABLE IF NOT EXISTS sister_links (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  token_encrypted TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS sister_links_one_enabled_per_type
ON sister_links (tenant_id, type)
WHERE enabled = 1;

CREATE TABLE IF NOT EXISTS rule_sets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  connector_id TEXT,
  active_ruleset_version TEXT,
  next_seq INTEGER NOT NULL DEFAULT 1,
  conflict_summary_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS rule_sets_tenant_idx ON rule_sets (tenant_id, created_at);

CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  ruleset_id TEXT NOT NULL REFERENCES rule_sets(id),
  type TEXT NOT NULL,
  match_mode TEXT NOT NULL,
  match_pattern TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  starts_at TEXT,
  expires_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  source_cluster_id TEXT,
  source_case_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS rules_ruleset_idx ON rules (tenant_id, ruleset_id, type, enabled);
CREATE INDEX IF NOT EXISTS rules_provenance_idx ON rules (tenant_id, source_cluster_id, source_case_id);

CREATE TABLE IF NOT EXISTS global_blocklist_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  dimension TEXT NOT NULL,
  value TEXT NOT NULL,
  match_mode TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT,
  removed_by TEXT
);

CREATE INDEX IF NOT EXISTS global_blocklist_entries_active_idx
ON global_blocklist_entries (tenant_id, dimension, removed_at);

CREATE TABLE IF NOT EXISTS global_blocklist_releases (
  blocklist_version TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  seq INTEGER NOT NULL,
  compiled_payload_json TEXT NOT NULL,
  entry_ids_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, blocklist_version),
  UNIQUE (tenant_id, seq)
);

CREATE TABLE IF NOT EXISTS ruleset_releases (
  ruleset_version TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  ruleset_id TEXT NOT NULL REFERENCES rule_sets(id),
  seq INTEGER NOT NULL,
  target TEXT NOT NULL DEFAULT 'production',
  status TEXT NOT NULL,
  compiled_payload_json TEXT NOT NULL,
  conflict_summary_json TEXT NOT NULL DEFAULT '{}',
  preview_snapshot_json TEXT,
  gate_run_id TEXT,
  gate_mode TEXT,
  gate_verdict TEXT,
  gate_result_json TEXT,
  gate_attempts INTEGER NOT NULL DEFAULT 0,
  linked_experiment_id TEXT,
  approval_status TEXT NOT NULL DEFAULT 'none',
  approval_requested_by TEXT,
  approved_by TEXT,
  published_by TEXT,
  created_at TEXT NOT NULL,
  published_at TEXT,
  rolled_back_at TEXT,
  PRIMARY KEY (tenant_id, ruleset_version),
  UNIQUE (tenant_id, ruleset_id, seq)
);

CREATE INDEX IF NOT EXISTS ruleset_releases_tenant_status_idx
ON ruleset_releases (tenant_id, status, created_at DESC);

CREATE TRIGGER IF NOT EXISTS ruleset_releases_immutable_content
BEFORE UPDATE OF ruleset_version, ruleset_id, seq, compiled_payload_json, created_at
ON ruleset_releases
BEGIN
  SELECT RAISE(ABORT, 'ruleset_releases content is immutable');
END;

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  direction TEXT NOT NULL,
  source TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  event TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, source, direction, delivery_id)
);

CREATE INDEX IF NOT EXISTS webhook_deliveries_tenant_created_idx
ON webhook_deliveries (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_suggestions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  source_type TEXT NOT NULL,
  source_cluster_id TEXT,
  source_case_id TEXT,
  source_case_ids_json TEXT,
  source_query TEXT,
  ruleset_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  confidence_max REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  rules_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  accepted_rules_json TEXT,
  accepted_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ai_suggestions_tenant_created_idx
ON ai_suggestions (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ai_suggestions_tenant_cluster_idx
ON ai_suggestions (tenant_id, source_cluster_id, created_at DESC);

CREATE TABLE IF NOT EXISTS autopilot_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  ruleset_id TEXT NOT NULL REFERENCES rule_sets(id),
  suggestion_id TEXT,
  status TEXT NOT NULL,
  current_step TEXT NOT NULL,
  steps_json TEXT NOT NULL DEFAULT '[]',
  source_ref_json TEXT NOT NULL DEFAULT '{}',
  preview_snapshot_json TEXT,
  ruleset_version TEXT,
  gate_run_id TEXT,
  experiment_id TEXT,
  error_json TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS autopilot_runs_tenant_idempotency_unique
ON autopilot_runs (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS autopilot_runs_tenant_status_idx
ON autopilot_runs (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS autopilot_runs_gate_run_idx
ON autopilot_runs (tenant_id, gate_run_id);

CREATE TABLE IF NOT EXISTS demo_seed_state (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  seed_version TEXT NOT NULL,
  seeded_at TEXT NOT NULL
);
`;

export async function runMigrations(db: Database): Promise<void> {
  await db.exec(MIGRATION_SQL);
}
