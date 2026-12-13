export type Role = 'tenant_admin' | 'approver' | 'safety_operator' | 'operator' | 'viewer';

export interface SessionUser {
  id: string;
  email: string | null;
  display_name: string | null;
}

export interface SessionTenant {
  id: string;
  slug: string | null;
  name: string | null;
}

export interface MeResponse {
  actor: { type: 'user' | 'token'; id: string; role?: Role | null; scopes?: string[] };
  user: SessionUser | null;
  tenant: SessionTenant | null;
  role: Role | null;
}

export interface Ruleset {
  id: string;
  slug: string;
  name: string;
  connector_id: string | null;
  active_ruleset_version: string | null;
  next_seq: number;
  conflict_summary: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Rule {
  id: string;
  ruleset_id: string;
  type: string;
  match: { mode: string; pattern: string };
  priority: number;
  payload: Record<string, unknown>;
  starts_at: string | null;
  expires_at: string | null;
  enabled: boolean;
  source_cluster_id: string | null;
  source_case_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Connector {
  id: string;
  name: string;
  type: 'demo' | 'rest_json' | 'elasticsearch' | 'opensearch';
  endpoint: string | null;
  config: Record<string, unknown>;
  has_credentials: boolean;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SisterLink {
  id: string;
  type: 'caseloop' | 'queryjudge' | 'trafficlab' | 'searchgateway';
  name: string;
  endpoint: string;
  config: Record<string, unknown>;
  enabled: boolean;
  has_token: boolean;
  last_checked_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SearchItem {
  item_id: string;
  title: string;
  score?: number;
  rank?: number;
  category?: string;
  brand?: string;
  shop_id?: string;
  price?: number;
  image_url?: string;
  attributes?: Record<string, unknown>;
}

export interface DiffEntry {
  item_id: string;
  title: string;
  before_rank?: number;
  after_rank?: number;
  delta?: number;
}

export interface ConflictEntry {
  severity: 'blocking' | 'warning';
  code: string;
  rule_ids: string[];
  detail?: Record<string, unknown>;
}

export interface PreviewResult {
  ruleset_id: string;
  query: string;
  query_hash: string;
  ruleset_version: string;
  blocklist_version: string;
  simulated_mode: 'connector_query' | 'local_rerank';
  policy_blocked: boolean;
  effective_query: string;
  expanded_queries: string[];
  before_items: SearchItem[];
  after_items: SearchItem[];
  diff: {
    promoted: DiffEntry[];
    demoted: DiffEntry[];
    blocked: DiffEntry[];
    added: DiffEntry[];
    removed: DiffEntry[];
  };
  conflicts: { blocking: ConflictEntry[]; warnings: ConflictEntry[] };
  warnings: Array<Record<string, unknown>>;
}

export interface BlocklistEntry {
  id: string;
  dimension: 'blocked_query' | 'blocked_item' | 'blocked_shop' | 'blocked_category';
  value: string;
  match_mode: 'exact' | 'contains';
  reason: string;
  created_by: string;
  created_at: string;
}

export interface BlocklistVersion {
  blocklist_version: string;
  seq: number;
  reason: string;
  actor_id: string;
  entry_count: number;
  created_at: string;
}

export interface GateResult {
  mode?: string;
  status?: string;
  verdict?: string;
  metrics?: {
    k?: number;
    baseline_ndcg?: number;
    candidate_ndcg?: number;
    ndcg_delta?: number;
    zero_result_rate_delta?: number;
    target_improved_ratio?: number;
    regressed_query_count?: number;
  };
  failed_checks?: Array<{ code: string; detail?: Record<string, unknown> }>;
  regressed_queries?: Array<{ query: string; delta?: number; detail?: Record<string, unknown> }>;
}

export interface Release {
  ruleset_version: string;
  ruleset_id: string;
  seq: number;
  target: 'trafficlab' | 'production';
  status: 'draft' | 'pending_approval' | 'published_experiment' | 'active' | 'superseded' | 'rolled_back';
  compiled_payload: {
    rules?: Array<{
      rule_id: string;
      type: string;
      match?: { mode: string; pattern: string };
      priority?: number;
      payload?: Record<string, unknown>;
    }>;
  } | null;
  conflict_summary: { blocking?: ConflictEntry[]; warnings?: ConflictEntry[] };
  preview_snapshot: Record<string, unknown> | null;
  gate_run_id: string | null;
  gate_mode: 'fast_llm' | 'hybrid_async' | null;
  gate_verdict: 'pass' | 'fail' | 'inconclusive' | null;
  gate_result: GateResult | null;
  linked_experiment_id: string | null;
  approval_status: 'none' | 'pending' | 'approved' | 'rejected';
  approval_requested_by: string | null;
  approved_by: string | null;
  published_by: string | null;
  created_at: string;
  published_at: string | null;
  rolled_back_at: string | null;
}

export interface TenantSettings {
  require_qj_gate_for_production: boolean;
  require_two_person_approval: boolean;
}

export interface AuditEntry {
  id: string;
  tenant_id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: unknown;
  ip: string | null;
  created_at: string;
}

export interface ApiToken {
  id: string;
  name: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CaseLoopCluster {
  cluster_id: string;
  title: string;
  status?: string;
  root_cause_category?: string;
  root_cause_summary?: string;
  affected_pv?: number;
  case_count?: number;
  representative_queries?: Array<{
    case_id: string;
    query: string;
    query_hash?: string;
    affected_pv?: number;
    symptom_tags?: string[];
  }>;
}
