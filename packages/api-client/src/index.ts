export interface ApiClientOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  credentials?: RequestCredentials;
}

export { normalizeQuery, queryHash } from '@rulepilot/core/client';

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

export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, '');

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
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
    return body.data as T;
  }

  return {
    request,
    action<T = unknown>(name: string, input: unknown = {}): Promise<T> {
      return request<T>(`/api/actions/${name}`, { method: 'POST', body: JSON.stringify(input) });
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
