import type { Role, Scope } from './auth/types.js';

export { normalizeQuery, queryHash } from './query-hash.js';
export type { Role, Scope } from './auth/types.js';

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
  'ruleset.create',
  'ruleset.list',
  'ruleset.get',
  'ruleset.update',
  'ruleset.validate',
  'ruleset.compile',
  'rule.create',
  'rule.update',
  'rule.list',
  'rule.delete',
  'rule.batchEnable',
  'rule.batchDisable',
  'blocklist.list',
  'blocklist.add',
  'blocklist.remove',
  'blocklist.publishEmergency',
  'blocklist.rollback',
  'blocklist.versions',
  'workbench.searchPreview',
  'workbench.itemSearch',
  'workbench.batchPreview',
  'ai.suggestRules',
  'ai.acceptSuggestion',
  'autopilot.start',
  'autopilot.continue',
  'autopilot.refreshGate',
  'autopilot.retry',
  'autopilot.cancel',
  'autopilot.get',
  'autopilot.list',
  'release.create',
  'release.list',
  'release.get',
  'release.publish',
  'release.requestApproval',
  'release.approve',
  'release.reject',
  'release.rollback',
  'release.submitGate',
  'release.refreshGate',
  'caseloop.listClusters',
  'caseloop.getCluster',
  'tenant.getSettings',
  'tenant.updateSettings',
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
  'duplicate_ruleset_slug',
  'conflict_blocking',
  'integration_not_configured',
  'invalid_credentials',
  'upstream_error',
  'internal_error',
  'duplicate_ruleset_version',
  'invalid_transition',
  'approval_required',
  'self_approval_forbidden',
  'gate_not_passed',
  'gate_not_submitted',
  'llm_calibration_required',
  'invalid_signature',
  'no_active_release',
  'release_not_found',
  'no_rollback_target',
  'ai_not_configured',
  'ai_timeout',
  'ai_invalid_response',
  'ai_invalid_rule',
  'low_confidence_confirmation_required',
  'demo_read_only',
  'local_transition_failed',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
