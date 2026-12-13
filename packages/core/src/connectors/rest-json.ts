import { AppError, invalidParams } from '../errors.js';
import type { ConnectionTarget, SearchAdapter, SearchItem, SearchRequest } from './types.js';

export const DEFAULT_REST_FIELDS: Record<string, string> = {
  item_id: 'item_id',
  title: 'title',
  score: 'score',
  rank: 'rank',
  category: 'category',
  brand: 'brand',
  shop_id: 'shop_id',
  price: 'price',
  image_url: 'image_url',
  attributes: 'attributes',
};

function jsonPath(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object') return (current as Record<string, unknown>)[key];
    return undefined;
  }, value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function authHeaders(credentials: Record<string, unknown> | null): Record<string, string> {
  if (!credentials) return {};
  const headers: Record<string, string> = {};
  const token = credentials.token ?? credentials.bearer_token;
  if (typeof token === 'string' && token) headers.authorization = `Bearer ${token}`;
  const apiKey = credentials.api_key;
  if (typeof apiKey === 'string' && apiKey) headers['x-api-key'] = apiKey;
  return headers;
}

export function buildRestRequest(
  target: ConnectionTarget,
  request: SearchRequest,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const config = target.config as {
    method?: string;
    headers?: Record<string, string>;
    timeout_ms?: number;
  };
  const method = (config.method ?? 'POST').toUpperCase();
  const endpoint = new URL(target.endpoint!);
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...(config.headers ?? {}),
    ...authHeaders(target.credentials),
  };
  let body: string | undefined;
  if (method === 'GET') {
    endpoint.searchParams.set('q', request.query);
    endpoint.searchParams.set('top_k', String(request.top_k));
    endpoint.searchParams.set('offset', String(request.offset));
  } else {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeout_ms ?? 5000);
  return fetchImpl(endpoint.toString(), { method, headers, body, signal: controller.signal }).finally(() =>
    clearTimeout(timeout),
  );
}

export function normalizeRestResponse(
  payload: unknown,
  request: SearchRequest,
  fields: Record<string, string>,
): { total: number; took_ms: number; items: SearchItem[] } {
  const config = payload as { response_path?: string; items_path?: string; total?: number; took_ms?: number };
  const root = jsonPath(payload, config.response_path) ?? payload;
  const rawItems = jsonPath(root, config.items_path) ?? (Array.isArray(root) ? root : []);
  const items = Array.isArray(rawItems) ? rawItems : [];
  const mapped = items.map((rawItem, index) => {
    const source = asRecord(rawItem);
    const mappedAttributes = jsonPath(source, fields.attributes);
    return {
      item_id: String(jsonPath(source, fields.item_id) ?? ''),
      title: String(jsonPath(source, fields.title) ?? ''),
      score: asNumber(jsonPath(source, fields.score), 0),
      rank: asNumber(jsonPath(source, fields.rank), request.offset + index + 1),
      category: String(jsonPath(source, fields.category) ?? ''),
      brand: String(jsonPath(source, fields.brand) ?? ''),
      shop_id: String(jsonPath(source, fields.shop_id) ?? ''),
      price: asNumber(jsonPath(source, fields.price), 0),
      image_url: String(jsonPath(source, fields.image_url) ?? ''),
      attributes: asRecord(mappedAttributes),
      raw: source,
    } satisfies SearchItem;
  });
  const total = asNumber(jsonPath(root, 'total'), asNumber(config.total, mapped.length));
  const took = jsonPath(root, 'took_ms') ?? jsonPath(root, 'took') ?? jsonPath(root, 'elapsed') ?? config.took_ms;
  return { total, took_ms: asNumber(took, 0), items: mapped };
}

export function restAdapter(target: ConnectionTarget, fetchImpl: typeof fetch): SearchAdapter {
  return {
    async search(request) {
      let response: Response;
      try {
        response = await buildRestRequest(target, request, fetchImpl);
      } catch (error) {
        throw upstreamError(error);
      }
      if (!response.ok) {
        throw new AppError('upstream_error', 502, `Upstream search returned ${response.status}`);
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new AppError('upstream_error', 502, 'Upstream search returned invalid JSON');
      }
      const config = target.config as { response_path?: string; items_path?: string; fields?: Record<string, string> };
      const fields = { ...DEFAULT_REST_FIELDS, ...(config.fields ?? {}) };
      const normalized = normalizeRestResponse(
        { ...(payload as Record<string, unknown>), response_path: config.response_path, items_path: config.items_path },
        request,
        fields,
      );
      return normalized;
    },
  };
}

export function upstreamError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const name = (error as { name?: string } | undefined)?.name;
  const message = name === 'AbortError' ? 'Upstream search timed out' : 'Upstream search failed';
  return new AppError('upstream_error', 502, message);
}

export function assertEndpoint(endpoint: string | null | undefined): string {
  if (!endpoint) {
    throw invalidParams('A non-demo connector requires an endpoint', { endpoint: ['required'] });
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw invalidParams('Endpoint must be a valid HTTP(S) URL', { endpoint: ['invalid url'] });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw invalidParams('Endpoint must use http or https', { endpoint: ['invalid protocol'] });
  }
  return endpoint;
}
