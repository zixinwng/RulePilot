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
