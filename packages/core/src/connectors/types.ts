export type ConnectorType = 'demo' | 'rest_json' | 'elasticsearch' | 'opensearch';

export interface SearchRequest {
  query: string;
  top_k: number;
  offset: number;
  filters: Record<string, string[]>;
  boost_clauses: unknown[];
  exclude_item_ids: string[];
  user_context: Record<string, unknown>;
  extra: Record<string, unknown>;
}

export interface SearchItem {
  item_id: string;
  title: string;
  score: number;
  rank: number;
  category: string;
  brand: string;
  shop_id: string;
  price: number;
  image_url: string;
  attributes: Record<string, unknown>;
  raw: Record<string, unknown>;
}

export interface SearchResponse {
  total: number;
  took_ms: number;
  items: SearchItem[];
}

export interface ConnectorConfig {
  type: ConnectorType;
  endpoint: string | null;
  config: Record<string, unknown>;
  credentials: Record<string, unknown> | null;
}

export type ConnectionTarget = ConnectorConfig;

export interface SearchAdapter {
  search: (request: SearchRequest) => Promise<SearchResponse>;
  /** Optional local metadata lookup used by sandbox pin/fallback resolution. */
  resolveItemIds?: (itemIds: string[]) => Promise<SearchItem[]>;
}

export interface AdapterOptions {
  fetchImpl?: typeof fetch;
}

export function normalizeSearchRequest(
  input: Partial<SearchRequest> & { query?: string },
): SearchRequest {
  return {
    query: input.query ?? '',
    top_k: input.top_k ?? 20,
    offset: input.offset ?? 0,
    filters: input.filters ?? {},
    boost_clauses: input.boost_clauses ?? [],
    exclude_item_ids: input.exclude_item_ids ?? [],
    user_context: input.user_context ?? {},
    extra: input.extra ?? {},
  };
}
