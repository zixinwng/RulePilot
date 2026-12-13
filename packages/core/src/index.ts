export { createApp, type AppDependencies } from './app.js';
export { ActionRegistry, type ActionDefinition, type ActionContext } from './actions/registry.js';
export { runMigrations, MIGRATION_SQL } from './db/migrate.js';
export { createSqliteDatabase, type SqliteHandle } from './db/sqlite.js';
export { createD1Database } from './db/d1.js';
export type { Database, D1Like } from './db/types.js';
export {
  createEncryption,
  loadEncryptionKey,
  maskSecret,
  EncryptionKeyError,
  type Encryption,
} from './crypto.js';
export { AppError } from './errors.js';
export type { Actor, Role, Scope } from './auth/types.js';
export { ROLES, SCOPES } from './auth/types.js';
export {
  RELEASE_STATUSES,
  RELEASE_TARGETS,
  ALLOWED_TRANSITIONS,
  findRelease,
  listReleases,
  findActiveRelease,
  mapRelease,
  type ReleaseRow,
  type ReleaseStatus,
  type ReleaseTarget,
} from './releases/store.js';
export {
  verifySearchlabSignature,
  beginInboundDelivery,
  sendOutboundWebhook,
  WEBHOOK_DELIVERY_RETENTION_DAYS,
  type WebhookDeliveryRow,
} from './webhooks.js';
export {
  processQueryJudgeWebhook,
  processTrafficLabWebhook,
  type WebhookResult,
} from './integrations/webhook-handlers.js';
export { notifyCaseLoop } from './integrations/caseloop.js';
export { createAdapter } from './connectors/index.js';
export type {
  SearchRequest,
  SearchResponse,
  SearchItem,
  SearchAdapter,
  ConnectorType,
} from './connectors/types.js';
export { listAudit, appendAudit } from './actions/audit.js';
export * as schema from './db/schema.js';
export { normalizeQuery, queryHash, sha256HexUtf8 } from './query-hash.js';
export {
  RULE_TYPES,
  MATCH_MODES,
  parseRuleInput,
  parseAuthoringPayload,
  type RuleType,
  type MatchMode,
  type AuthoringPayload,
  type RuleInput,
} from './rules/schemas.js';
export {
  compileRule,
  compileRuleset,
  compilePayload,
  type CompiledRule,
  type CompiledRulesetEnvelope,
} from './rules/compiler.js';
export { detectConflicts, type ConflictEntry, type ConflictSummary } from './rules/conflicts.js';
export { inspectRegex } from './rules/regex-safety.js';
export {
  BLOCKLIST_DIMENSIONS,
  compileBlocklistEnvelope,
  emptyBlocklistEnvelope,
  getActiveBlocklistEnvelope,
  type BlocklistDimension,
  type CompiledBlocklistEnvelope,
} from './blocklist/delivery.js';
export { executeRuleset, type RuntimeResult, type RuntimeWarning } from './runtime/engine.js';
export { searchlabSignature } from './signing.js';
