import type { Role, Scope } from './auth/types.js';

export const ACTION_NAMES = [
  'connector.create',
  'connector.list',
  'connector.get',
  'connector.update',
  'connector.delete',
  'connector.test',
  'link.create',
  'link.list',
  'link.get',
  'link.update',
  'link.delete',
  'link.test',
  'token.create',
  'token.list',
  'token.revoke',
  'audit.list',
] as const;

export type ActionName = (typeof ACTION_NAMES)[number];

export interface ApiActor {
  type: 'user' | 'token';
  id: string;
  role?: Role;
  scopes?: Scope[];
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export const ERROR_CODES = [
  'unauthorized',
  'forbidden',
  'forbidden_scope',
  'production_publish_requires_human',
  'invalid_params',
  'not_found',
  'conflict',
  'duplicate_link_type',
  'integration_not_configured',
  'invalid_credentials',
  'upstream_error',
  'internal_error',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
