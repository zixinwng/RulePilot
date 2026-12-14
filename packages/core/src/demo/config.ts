export const DEFAULT_DEMO_TENANT_SLUG = 'demo';
export const DEFAULT_DEMO_SEED_VERSION = '2026-12-13.1';
export const DEMO_OWNER_EMAIL = 'demo-owner@rulepilot.demo';
export const DEMO_APPROVER_EMAIL = 'demo-approver@rulepilot.demo';
export const DEMO_PASSWORD = 'rulepilot-demo';

export interface DemoConfig {
  enabled: boolean;
  tenantSlug?: string;
  tenantName?: string;
  seedVersion?: string;
  sessionTtlMs?: number;
}

export const DEMO_ROLES = ['tenant_admin', 'approver'] as const;
export type DemoRole = (typeof DEMO_ROLES)[number];

export interface DemoAccount {
  role: DemoRole;
  email: string;
  label: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { role: 'tenant_admin', email: DEMO_OWNER_EMAIL, label: '演示管理员' },
  { role: 'approver', email: DEMO_APPROVER_EMAIL, label: '演示审批人' },
];
