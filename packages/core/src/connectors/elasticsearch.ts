import { AppError } from '../errors.js';
import type { ConnectionTarget, SearchAdapter, SearchItem, SearchRequest } from './types.js';
import { upstreamError } from './rest-json.js';

interface EngineConfig {
  index?: string;
  fields?: string[];
  timeout_ms?: number;
}

function engineHeaders(credentials: Record<string, unknown> | null): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (!credentials) return headers;
  const token = credentials.token ?? credentials.bearer_token;
  if (typeof token === 'string' && token) headers.authorization = `Bearer ${token}`;
  const apiKey = credentials.api_key;
  if (typeof apiKey === 'string' && apiKey) headers['x-api-key'] = apiKey;
  return headers;
}

function asNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function buildEngineRequest(
  target: ConnectionTarget,
  request: SearchRequest,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const config = target.config as EngineConfig;
  const index = config.index ?? 'products';
  const base = target.endpoint!.replace(/\/+$/, '');
  const url = `${base}/${index}/_search`;
  const fields = config.fields ?? ['title^3', 'category', 'brand'];
  const body = JSON.stringify({
    from: request.offset,
    size: request.top_k,
    query: {
      multi_match: {
        query: request.query,
        fields,
      },
    },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeout_ms ?? 5000);
  return fetchImpl(url, {
    method: 'POST',
    headers: engineHeaders(target.credentials),
    body,
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout));
}

export function engineAdapter(target: ConnectionTarget, fetchImpl: typeof fetch): SearchAdapter {
  return {
    async search(request) {
      let response: Response;
      try {
        response = await buildEngineRequest(target, request, fetchImpl);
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
      const body = payload as {
        took?: number;
        hits?: { total?: number | { value?: number }; hits?: Array<Record<string, unknown>> };
      };
      const hits = body.hits?.hits ?? [];
      const total =
        typeof body.hits?.total === 'number' ? body.hits.total : asNumber(body.hits?.total?.value, hits.length);
      const items: SearchItem[] = hits.map((hit, index) => {
        const source = (hit._source ?? {}) as Record<string, unknown>;
        return {
          item_id: String(hit._id ?? source.item_id ?? ''),
          title: String(source.title ?? ''),
          score: asNumber(hit._score),
          rank: request.offset + index + 1,
          category: String(source.category ?? ''),
          brand: String(source.brand ?? ''),
          shop_id: String(source.shop_id ?? ''),
          price: asNumber(source.price),
          image_url: String(source.image_url ?? ''),
          attributes: (source.attributes as Record<string, unknown>) ?? {},
          raw: hit,
        };
      });
      return { total, took_ms: asNumber(body.took), items };
    },
  };
}
