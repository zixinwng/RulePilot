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
  processCaseLoopWebhook,
  type WebhookResult,
} from './integrations/webhook-handlers.js';
export { notifyCaseLoop, fetchCaseLoopCluster } from './integrations/caseloop.js';
export {
  createTrafficLabExperiment,
  type CreateExperimentInput,
  type CreateExperimentResult,
} from './integrations/trafficlab.js';
export {
  resolveAiProvider,
  reviewThreshold,
  AiGenerationError,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_REVIEW_THRESHOLD,
  type AiProvider,
  type AiProviderName,
  type AiRuntimeConfig,
} from './ai/provider.js';
export type { WorkersAiBinding } from './ai/workers-ai.js';
export {
  buildSuggestionPrompt,
  SYSTEM_PROMPT,
} from './ai/prompt.js';
export { validateAiRules, MAX_AI_PAYLOAD_BYTES } from './ai/safety.js';
export { generateSuggestion, createPendingClusterSuggestion, type AiServiceRuntime } from './ai/suggest.js';
export type {
  AiSuggestionRecord,
  AiSuggestionResponse,
  AiSuggestionSource,
  AiSuggestionStatus,
  StoredAiRule,
  AcceptedAiRulesResult,
} from './ai/types.js';
export {
  DEMO_CLUSTERS,
  demoClusterById,
  type DemoCluster,
} from './demo/data.js';
export {
  DEFAULT_DEMO_SEED_VERSION,
  DEFAULT_DEMO_TENANT_SLUG,
  DEMO_ACCOUNTS,
  DEMO_OWNER_EMAIL,
  DEMO_APPROVER_EMAIL,
  DEMO_PASSWORD,
  DEMO_ROLES,
  type DemoConfig,
  type DemoRole,
  type DemoAccount,
} from './demo/config.js';
export { ensureDemoSeed, type DemoSeedResult } from './demo/seed.js';
export { demoStatus, type DemoStatus } from './demo/status.js';
export { resolveDemoRuntime, type DemoRuntime } from './demo/guard.js';
export {
  AUTOPILOT_STATUSES,
  AUTOPILOT_STEPS,
  TERMINAL_STATUSES,
  mapRun,
  type AutopilotRunRecord,
  type AutopilotStatus,
  type AutopilotStep,
} from './autopilot/store.js';
export { createExperimentAndPublish } from './autopilot/pipeline.js';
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
