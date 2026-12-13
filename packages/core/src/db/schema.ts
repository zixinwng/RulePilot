import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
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
