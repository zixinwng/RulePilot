import { integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  settingsJson: text('settings_json').notNull().default('{}'),
  nextBlocklistSeq: integer('next_blocklist_seq').notNull().default(0),
  activeBlocklistVersion: text('active_blocklist_version'),
  createdAt: text('created_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  createdAt: text('created_at').notNull(),
});

export const memberships = sqliteTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('memberships_tenant_user_unique').on(table.tenantId, table.userId)],
);

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  userId: text('user_id').notNull(),
  membershipId: text('membership_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    scopesJson: text('scopes_json').notNull(),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('api_tokens_tenant_name_unique').on(table.tenantId, table.name)],
);

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  actorType: text('actor_type').notNull(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  detailJson: text('detail_json').notNull().default('{}'),
  ip: text('ip'),
  createdAt: text('created_at').notNull(),
});

export const searchConnectors = sqliteTable('search_connectors', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  endpoint: text('endpoint'),
  configJson: text('config_json').notNull().default('{}'),
  credentialsEncrypted: text('credentials_encrypted'),
  status: text('status').notNull().default('unknown'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sisterLinks = sqliteTable(
  'sister_links',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    endpoint: text('endpoint').notNull(),
    tokenEncrypted: text('token_encrypted'),
    configJson: text('config_json').notNull().default('{}'),
    enabled: integer('enabled').notNull().default(1),
    lastCheckedAt: text('last_checked_at'),
    status: text('status').notNull().default('unknown'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('sister_links_tenant_type_enabled_unique')
      .on(table.tenantId, table.type)
      .where(sql`enabled = 1`),
  ],
);

export const ruleSets = sqliteTable(
  'rule_sets',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    connectorId: text('connector_id'),
    activeRulesetVersion: text('active_ruleset_version'),
    nextSeq: integer('next_seq').notNull().default(1),
    conflictSummaryJson: text('conflict_summary_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('rule_sets_tenant_slug_unique').on(table.tenantId, table.slug)],
);

export const rules = sqliteTable('rules', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id),
  rulesetId: text('ruleset_id')
    .notNull()
    .references(() => ruleSets.id),
  type: text('type').notNull(),
  matchMode: text('match_mode').notNull(),
  matchPattern: text('match_pattern').notNull().default(''),
  priority: integer('priority').notNull().default(0),
  payloadJson: text('payload_json').notNull().default('{}'),
  startsAt: text('starts_at'),
  expiresAt: text('expires_at'),
  enabled: integer('enabled').notNull().default(1),
  sourceClusterId: text('source_cluster_id'),
  sourceCaseId: text('source_case_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const globalBlocklistEntries = sqliteTable('global_blocklist_entries', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id),
  dimension: text('dimension').notNull(),
  value: text('value').notNull(),
  matchMode: text('match_mode').notNull(),
  reason: text('reason').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  removedAt: text('removed_at'),
  removedBy: text('removed_by'),
});

export const globalBlocklistReleases = sqliteTable(
  'global_blocklist_releases',
  {
    blocklistVersion: text('blocklist_version').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    seq: integer('seq').notNull(),
    compiledPayloadJson: text('compiled_payload_json').notNull(),
    entryIdsJson: text('entry_ids_json').notNull(),
    reason: text('reason').notNull(),
    actorId: text('actor_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('global_blocklist_releases_tenant_seq_unique').on(table.tenantId, table.seq),
  ],
);

export const rulesetReleases = sqliteTable(
  'ruleset_releases',
  {
    rulesetVersion: text('ruleset_version').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    rulesetId: text('ruleset_id')
      .notNull()
      .references(() => ruleSets.id),
    seq: integer('seq').notNull(),
    target: text('target').notNull().default('production'),
    status: text('status').notNull(),
    compiledPayloadJson: text('compiled_payload_json').notNull(),
    conflictSummaryJson: text('conflict_summary_json').notNull().default('{}'),
    previewSnapshotJson: text('preview_snapshot_json'),
    gateRunId: text('gate_run_id'),
    gateMode: text('gate_mode'),
    gateVerdict: text('gate_verdict'),
    gateResultJson: text('gate_result_json'),
    gateAttempts: integer('gate_attempts').notNull().default(0),
    linkedExperimentId: text('linked_experiment_id'),
    approvalStatus: text('approval_status').notNull().default('none'),
    approvalRequestedBy: text('approval_requested_by'),
    approvedBy: text('approved_by'),
    publishedBy: text('published_by'),
    createdAt: text('created_at').notNull(),
    publishedAt: text('published_at'),
    rolledBackAt: text('rolled_back_at'),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.rulesetVersion] }),
    uniqueIndex('ruleset_releases_tenant_ruleset_seq_unique').on(
      table.tenantId,
      table.rulesetId,
      table.seq,
    ),
  ],
);

export const aiSuggestions = sqliteTable('ai_suggestions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .notNull()
    .references(() => tenants.id),
  sourceType: text('source_type').notNull(),
  sourceClusterId: text('source_cluster_id'),
  sourceCaseId: text('source_case_id'),
  sourceCaseIdsJson: text('source_case_ids_json'),
  sourceQuery: text('source_query'),
  rulesetId: text('ruleset_id'),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  confidenceMax: real('confidence_max').notNull().default(0),
  status: text('status').notNull(),
  rulesJson: text('rules_json').notNull().default('[]'),
  warningsJson: text('warnings_json').notNull().default('[]'),
  acceptedRulesJson: text('accepted_rules_json'),
  acceptedAt: text('accepted_at'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
});

export const autopilotRuns = sqliteTable(
  'autopilot_runs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    rulesetId: text('ruleset_id')
      .notNull()
      .references(() => ruleSets.id),
    suggestionId: text('suggestion_id'),
    status: text('status').notNull(),
    currentStep: text('current_step').notNull(),
    stepsJson: text('steps_json').notNull().default('[]'),
    sourceRefJson: text('source_ref_json').notNull().default('{}'),
    previewSnapshotJson: text('preview_snapshot_json'),
    rulesetVersion: text('ruleset_version'),
    gateRunId: text('gate_run_id'),
    experimentId: text('experiment_id'),
    errorJson: text('error_json'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('autopilot_runs_tenant_idempotency_unique').on(
      table.tenantId,
      table.idempotencyKey,
    ),
    uniqueIndex('autopilot_runs_gate_run_idx').on(table.tenantId, table.gateRunId),
  ],
);

export const demoSeedState = sqliteTable('demo_seed_state', {
  tenantId: text('tenant_id')
    .primaryKey()
    .references(() => tenants.id),
  seedVersion: text('seed_version').notNull(),
  seededAt: text('seeded_at').notNull(),
});

export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    direction: text('direction').notNull(),
    source: text('source').notNull(),
    deliveryId: text('delivery_id').notNull(),
    event: text('event').notNull(),
    payloadSha256: text('payload_sha256').notNull(),
    status: text('status').notNull(),
    attempts: integer('attempts').notNull().default(1),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('webhook_deliveries_unique').on(
      table.tenantId,
      table.source,
      table.direction,
      table.deliveryId,
    ),
  ],
);
