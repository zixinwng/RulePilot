export type AiSuggestionSource =
  | {
      type: 'cluster';
      cluster_id: string;
      case_ids?: string[];
      query?: string;
    }
  | {
      type: 'query';
      query: string;
      cluster_id?: never;
      case_ids?: never;
    };

export type AiSuggestionStatus = 'draft' | 'ready' | 'accepted' | 'dismissed' | 'failed';

export interface StoredAiRule {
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

export interface AiSuggestionRecord {
  suggestion_id: string;
  source: AiSuggestionSource;
  model: { provider: string; name: string };
  rules: StoredAiRule[];
  warnings: string[];
  confidence_max: number;
  status: AiSuggestionStatus;
  ruleset_id: string | null;
  created_at: string;
}

export interface AiSuggestionResponse extends AiSuggestionRecord {
  provider_latency_ms?: number;
  provider_usage?: { input: number; output: number };
}

export interface AcceptedAiRulesResult {
  suggestion_id: string;
  ruleset_id: string;
  accepted_rule_ids: string[];
  rules: Array<Record<string, unknown>>;
  conflicts: unknown;
  duplicate: boolean;
}
