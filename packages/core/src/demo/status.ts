import type { Database } from '../db/types.js';
import { DEMO_ACCOUNTS } from './config.js';
import type { DemoRuntime } from './guard.js';

export interface DemoStatus {
  enabled: boolean;
  tenant?: { slug: string; name: string };
  accounts?: Array<{ role: string; email: string; label: string }>;
  features?: string[];
  seed_version?: string;
  simulated_integrations?: string[];
}

export async function demoStatus(db: Database, demo: DemoRuntime): Promise<DemoStatus> {
  if (!demo.enabled) return { enabled: false };
  const tenant = await db.get<{ slug: string; name: string }>(
    'select slug, name from tenants where slug = ?',
    [demo.tenantSlug],
  );
  return {
    enabled: true,
    tenant: {
      slug: tenant?.slug ?? demo.tenantSlug,
      name: tenant?.name ?? 'RulePilot 演示空间',
    },
    accounts: DEMO_ACCOUNTS.map((account) => ({
      role: account.role,
      email: account.email,
      label: account.label,
    })),
    features: ['ai_suggest', 'batch_preview', 'gate', 'experiment'],
    seed_version: demo.seedVersion,
    simulated_integrations: ['caseloop', 'queryjudge', 'trafficlab'],
  };
}
