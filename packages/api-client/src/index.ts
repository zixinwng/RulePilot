export interface ApiClientOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  credentials?: RequestCredentials;
}

export { normalizeQuery, queryHash } from '@rulepilot/core/client';
export { ACTION_NAMES, ERROR_CODES } from '@rulepilot/core/client';
export type { ActionName, ErrorCode } from '@rulepilot/core/client';

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

interface Envelope<T> {
  data?: T;
  error?: { code: string; message: string; details?: unknown };
}

export interface LoginInput {
  tenant_slug: string;
  email: string;
  password: string;
}

export interface SetupInput extends LoginInput {
  tenant_name: string;
  display_name?: string;
}

export interface DeliveryActiveQuery {
  ruleset_id?: string;
  ruleset_slug?: string;
}

export interface CompiledRulesetRule {
  rule_id: string;
  type: string;
  match: { mode: string; pattern: string };
  priority: number;
  starts_at: string | null;
  expires_at: string | null;
  payload: Record<string, unknown>;
}

export interface CompiledRulesetEnvelope {
  schema_version: '2.0';
  ruleset_id: string;
  ruleset_slug: string;
  ruleset_version: string;
  status: string;
  compiled_at: string;
  rules: CompiledRulesetRule[];
}

export interface CompiledBlocklistEnvelope {
  schema_version: '2.0';
  blocklist_version: string;
  compiled_at: string;
  blocked_queries: Array<{ entry_id: string; mode: 'exact' | 'contains'; pattern: string }>;
  blocked_items: string[];
  blocked_categories: string[];
  blocked_shops: string[];
}

export interface DeliveryRulesetListItem {
  ruleset_id: string;
  ruleset_slug: string;
  ruleset_version: string;
  status: string;
  created_at: string;
}

export type AiProviderName = 'workers_ai' | 'openai_compatible';

export type AiSuggestionSource =
  | { type: 'cluster'; cluster_id: string; case_ids?: string[] }
  | { type: 'query'; query: string };

export interface AiSuggestRulesInput {
  cluster_id?: string;
  case_ids?: string[];
  query?: string;
  ruleset_id?: string;
  connector_id?: string;
  ai_provider?: AiProviderName;
}

export interface AiSuggestionRule {
  index: number;
  type: string;
  match: { mode: string; pattern: string };
  priority: number;
  payload: Record<string, unknown>;
  confidence: number;
  needs_review: boolean;
  reason: string;
  source_case_id: string | null;
}

export interface AiSuggestion {
  suggestion_id: string;
  source: AiSuggestionSource;
  model: { provider: string; name: string };
  rules: AiSuggestionRule[];
  warnings: string[];
  confidence_max: number;
  status: string;
  ruleset_id: string | null;
  created_at: string;
  provider_latency_ms?: number;
  provider_usage?: { input: number; output: number };
}

export interface AcceptSuggestionInput {
  suggestion_id: string;
  ruleset_id?: string;
  rule_indexes?: number[];
  confirm_low_confidence?: boolean;
}

export interface AcceptSuggestionResult {
  suggestion_id: string;
  ruleset_id: string;
  accepted_rule_ids: string[];
  rules: Array<Record<string, unknown>>;
  conflicts: unknown;
  duplicate: boolean;
}

export interface BatchPreviewItem {
  query: string;
  query_hash: string;
  simulated_mode: string;
  policy_blocked: boolean;
  effective_query: string;
  expanded_queries: string[];
  before_items: Array<Record<string, unknown>>;
  after_items: Array<Record<string, unknown>>;
  diff: Record<string, unknown>;
  conflicts: { blocking: unknown[]; warnings: unknown[] };
  warnings: unknown[];
}

export interface BatchPreviewResult {
  ruleset_id: string;
  ruleset_version: string;
  query_count: number;
  duplicate_count: number;
  simulated_mode: string;
  summary: {
    improved_queries: number;
    regressed_queries: number;
    unchanged_queries: number;
    zero_result_queries: number;
    avg_latency_ms: number;
  };
  items: BatchPreviewItem[];
  failures: Array<{ query: string; query_hash?: string; error?: { code: string; message: string } }>;
  conflicts: { blocking: unknown[]; warnings: unknown[] };
}

export interface BatchPreviewInput {
  ruleset_id: string;
  connector_id?: string;
  queries: string[];
  top_k?: number;
}

export interface AutopilotStep {
  name: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  started_at: string | null;
  finished_at: string | null;
  attempts: number;
  error_code?: string | null;
  error_message?: string | null;
  output_ref?: string | null;
}

export interface AutopilotRun {
  run_id: string;
  ruleset_id: string;
  suggestion_id: string | null;
  status: string;
  current_step: string;
  steps: AutopilotStep[];
  source: Record<string, unknown>;
  preview_snapshot: Record<string, unknown> | null;
  ruleset_version: string | null;
  gate_run_id: string | null;
  experiment_id: string | null;
  error: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AutopilotStartInput {
  ruleset_id: string;
  source: AiSuggestionSource;
  connector_id?: string;
  queries?: string[];
  top_k?: number;
  gate_mode?: 'fast_llm' | 'hybrid_async';
  ai_provider?: AiProviderName;
}

export interface AutopilotRunDetail {
  run: AutopilotRun;
  suggestion?: AiSuggestion;
  preview?: BatchPreviewResult | Record<string, unknown>;
  conflicts?: unknown;
  gate?: unknown;
  duplicate?: boolean;
}

export interface AutopilotContinueInput {
  run_id: string;
  rule_indexes?: number[];
  confirm_low_confidence?: boolean;
  gate_mode?: 'fast_llm' | 'hybrid_async';
}

export type DemoSessionRole = 'tenant_admin' | 'approver';

export interface DemoStatus {
  enabled: boolean;
  tenant?: { slug: string; name: string };
  accounts?: Array<{ role: DemoSessionRole; email: string; label: string }>;
  features?: string[];
  seed_version?: string;
  simulated_integrations?: string[];
}

export interface DemoSessionResult {
  role: DemoSessionRole;
  user: { id: string; email: string; display_name: string };
  tenant: { id: string; slug: string; name: string };
  redirect_url: string;
  expires_in_seconds: number;
}

export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, '');

  async function send<T>(path: string, init: RequestInit, unwrap: boolean): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('content-type') && init.body) headers.set('content-type', 'application/json');
    if (options.token) headers.set('authorization', `Bearer ${options.token}`);
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers,
      credentials: options.credentials ?? 'include',
    });
    const text = await response.text();
    let body: Envelope<T> = {};
    if (text) {
      try {
        body = JSON.parse(text) as Envelope<T>;
      } catch {
        throw new ApiClientError('invalid_response', response.status, 'API returned invalid JSON');
      }
    }
    if (!response.ok || body.error) {
      const error = body.error ?? {
        code: 'http_error',
        message: `Request failed with ${response.status}`,
      };
      throw new ApiClientError(error.code, response.status, error.message, error.details);
    }
    return (unwrap ? body.data : (body as unknown)) as T;
  }

  const request = <T>(path: string, init: RequestInit = {}) => send<T>(path, init, true);

  return {
    request,
    action<T = unknown>(name: string, input: unknown = {}): Promise<T> {
      return request<T>(`/api/actions/${name}`, { method: 'POST', body: JSON.stringify(input) });
    },
    ai: {
      suggestRules(input: AiSuggestRulesInput): Promise<AiSuggestion> {
        return request<AiSuggestion>('/api/actions/ai.suggestRules', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      acceptSuggestion(input: AcceptSuggestionInput): Promise<AcceptSuggestionResult> {
        return request<AcceptSuggestionResult>('/api/actions/ai.acceptSuggestion', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
    },
    workbench: {
      searchPreview(input: {
        ruleset_id: string;
        connector_id?: string;
        query: string;
        top_k?: number;
      }): Promise<BatchPreviewItem & Record<string, unknown>> {
        return request('/api/actions/workbench.searchPreview', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      itemSearch(input: {
        connector_id: string;
        query?: string;
        item_id?: string;
        limit?: number;
      }): Promise<{ items: Array<Record<string, unknown>> }> {
        return request('/api/actions/workbench.itemSearch', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      batchPreview(input: BatchPreviewInput): Promise<BatchPreviewResult> {
        return request<BatchPreviewResult>('/api/actions/workbench.batchPreview', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
    },
    autopilot: {
      start(input: AutopilotStartInput): Promise<AutopilotRunDetail> {
        return request<AutopilotRunDetail>('/api/actions/autopilot.start', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      continue(input: AutopilotContinueInput): Promise<AutopilotRunDetail> {
        return request<AutopilotRunDetail>('/api/actions/autopilot.continue', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      refreshGate(input: {
        run_id: string;
        gate_mode?: 'fast_llm' | 'hybrid_async';
      }): Promise<AutopilotRunDetail> {
        return request<AutopilotRunDetail>('/api/actions/autopilot.refreshGate', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      retry(input: { run_id: string }): Promise<AutopilotRunDetail> {
        return request<AutopilotRunDetail>('/api/actions/autopilot.retry', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      cancel(input: { run_id: string }): Promise<AutopilotRun> {
        return request<AutopilotRun>('/api/actions/autopilot.cancel', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      get(input: { run_id: string }): Promise<AutopilotRunDetail> {
        return request<AutopilotRunDetail>('/api/actions/autopilot.get', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
      list(input: {
        ruleset_id?: string;
        status?: string;
        limit?: number;
      } = {}): Promise<{ items: AutopilotRun[] }> {
        return request<{ items: AutopilotRun[] }>('/api/actions/autopilot.list', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      },
    },
    demo: {
      status(): Promise<DemoStatus> {
        return request<DemoStatus>('/api/demo/status', { method: 'GET' });
      },
      session(role: DemoSessionRole): Promise<DemoSessionResult> {
        return request<DemoSessionResult>('/api/demo/session', {
          method: 'POST',
          body: JSON.stringify({ role }),
        });
      },
    },
    delivery: {
      ruleset(rulesetVersion: string): Promise<CompiledRulesetEnvelope> {
        return send<CompiledRulesetEnvelope>(
          `/v1/delivery/rulesets/${encodeURIComponent(rulesetVersion)}`,
          { method: 'GET' },
          false,
        );
      },
      active(query: DeliveryActiveQuery): Promise<CompiledRulesetEnvelope> {
        const params = new URLSearchParams();
        if (query.ruleset_id) params.set('ruleset_id', query.ruleset_id);
        if (query.ruleset_slug) params.set('ruleset_slug', query.ruleset_slug);
        return send<CompiledRulesetEnvelope>(
          `/v1/delivery/rulesets/active?${params.toString()}`,
          { method: 'GET' },
          false,
        );
      },
      rulesets(
        statuses: string[] = ['published_experiment', 'active'],
      ): Promise<{ items: DeliveryRulesetListItem[] }> {
        const params = new URLSearchParams();
        params.set('status', statuses.join(','));
        return send<{ items: DeliveryRulesetListItem[] }>(
          `/v1/delivery/rulesets?${params.toString()}`,
          { method: 'GET' },
          false,
        );
      },
      blocklist(): Promise<CompiledBlocklistEnvelope> {
        return send<CompiledBlocklistEnvelope>('/v1/delivery/blocklist/active', { method: 'GET' }, false);
      },
    },
    me: () => request<unknown>('/api/auth/me'),
    setup: (input: SetupInput) =>
      request<unknown>('/api/auth/setup', { method: 'POST', body: JSON.stringify(input) }),
    register: (input: LoginInput & { display_name?: string }) =>
      request<unknown>('/api/auth/register', { method: 'POST', body: JSON.stringify(input) }),
    login: (input: LoginInput) =>
      request<unknown>('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }),
    logout: () => request<unknown>('/api/auth/logout', { method: 'POST', body: '{}' }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
