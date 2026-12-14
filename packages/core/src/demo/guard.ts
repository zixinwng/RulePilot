import type { Database } from '../db/types.js';
import type { Actor } from '../auth/types.js';
import { AppError } from '../errors.js';
import type { DemoConfig } from './config.js';
import { DEFAULT_DEMO_SEED_VERSION, DEFAULT_DEMO_TENANT_SLUG } from './config.js';

export interface DemoRuntime {
  enabled: boolean;
  tenantSlug: string;
  seedVersion: string;
  sessionTtlMs: number;
}

export function resolveDemoRuntime(config?: DemoConfig | boolean): DemoRuntime | undefined {
  if (!config) return undefined;
  const resolved = typeof config === 'boolean' ? { enabled: config } : config;
  if (!resolved.enabled) return undefined;
  return {
    enabled: true,
    tenantSlug: resolved.tenantSlug ?? DEFAULT_DEMO_TENANT_SLUG,
    seedVersion: resolved.seedVersion ?? DEFAULT_DEMO_SEED_VERSION,
    sessionTtlMs: resolved.sessionTtlMs ?? 2 * 60 * 60 * 1000,
  };
}

const BLOCKED_ACTIONS = new Set([
  'tenant.updateSettings',
  'token.create',
  'token.revoke',
  'connector.create',
  'connector.update',
  'connector.delete',
  'link.create',
  'link.update',
  'link.delete',
  'blocklist.add',
  'blocklist.remove',
  'blocklist.rollback',
  'blocklist.publishEmergency',
  'release.rollback',
]);

export async function isDemoTenant(
  db: Database,
  tenantId: string,
  demo: DemoRuntime,
): Promise<boolean> {
  const row = await db.get<{ slug: string }>('select slug from tenants where id = ?', [tenantId]);
  return row?.slug === demo.tenantSlug;
}

export async function assertDemoActionAllowed(
  db: Database,
  demo: DemoRuntime | undefined,
  actor: Actor,
  action: string,
  input: unknown,
): Promise<void> {
  if (!demo?.enabled) return;
  if (!(await isDemoTenant(db, actor.tenantId, demo))) return;
  const blocked =
    BLOCKED_ACTIONS.has(action) ||
    action.endsWith('.delete') ||
    (action === 'release.publish' &&
      Boolean(input && typeof input === 'object' && (input as { target?: unknown }).target === 'production'));
  if (!blocked) return;
  throw new AppError(
    'demo_read_only',
    403,
    'The shared demo space cannot change system configuration or publish to production',
    { action },
  );
}
