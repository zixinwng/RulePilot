export const ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const SCOPES = ['delivery:read', 'rules:write', 'mcp:agent'] as const;
export type Scope = (typeof SCOPES)[number];

export interface Actor {
  type: 'user' | 'token';
  id: string;
  tenantId: string;
  userId?: string;
  role?: Role;
  scopes?: Scope[];
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface TenantSummary {
  id: string;
  slug: string;
  name: string;
}
