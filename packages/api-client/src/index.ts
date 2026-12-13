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
