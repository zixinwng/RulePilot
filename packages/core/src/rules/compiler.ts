import type {
  AuthoringPayload,
  BlockPayload,
  BoostPayload,
  BuryPayload,
  FallbackPayload,
  MatchMode,
  PinPayload,
  RewritePayload,
  RuleType,
  SynonymPayload,
} from './schemas.js';

export interface CompiledRule {
  rule_id: string;
  type: RuleType;
  match: { mode: MatchMode; pattern: string };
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
  rules: CompiledRule[];
}

export interface RuleSource {
  id: string;
  type: RuleType;
  match_mode: MatchMode;
  match_pattern: string;
  priority: number;
  payload: AuthoringPayload;
  starts_at: string | null;
  expires_at: string | null;
  enabled: boolean;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function attrMatch(attrKey: string | undefined, values: string[]): Record<string, unknown> {
  if (!attrKey) return {};
  const uniqueValues = unique(values);
  return { [attrKey]: uniqueValues.length === 1 ? uniqueValues[0] : uniqueValues };
}

export function compilePayload(type: RuleType, payload: AuthoringPayload): Record<string, unknown> {
  switch (type) {
    case 'rewrite': {
      const rewrite = payload as RewritePayload;
      return { target_query: rewrite.target_query };
    }
    case 'synonym': {
      const synonym = payload as SynonymPayload;
      return { direction: synonym.direction, terms: unique(synonym.terms) };
    }
    case 'fallback': {
      const fallback = payload as FallbackPayload;
      return fallback.strategy === 'inject_items'
        ? {
            min_results: fallback.min_results,
            strategy: fallback.strategy,
            fallback_item_ids: unique(fallback.item_ids ?? []),
          }
        : {
            min_results: fallback.min_results,
            strategy: fallback.strategy,
            fallback_query: fallback.fallback_query,
          };
    }
    case 'boost': {
      const boost = payload as BoostPayload;
      const compiled: Record<string, unknown> = {
        item_ids: boost.scope === 'items' ? unique(boost.values) : [],
        categories: boost.scope === 'categories' ? unique(boost.values) : [],
        brands: boost.scope === 'brands' ? unique(boost.values) : [],
        attr_match: boost.scope === 'attr' ? attrMatch(boost.attr_key, boost.values) : {},
        mode: boost.mode,
      };
      if (boost.mode === 'multiply') compiled.multiplier = boost.weight;
      else compiled.add = boost.weight;
      return compiled;
    }
    case 'bury': {
      const bury = payload as BuryPayload;
      const compiled: Record<string, unknown> = {
        item_ids: bury.scope === 'items' ? unique(bury.values) : [],
        categories: bury.scope === 'categories' ? unique(bury.values) : [],
        brands: bury.scope === 'brands' ? unique(bury.values) : [],
        attr_match: bury.scope === 'attr' ? attrMatch(bury.attr_key, bury.values) : {},
        mode: bury.mode,
      };
      if (bury.mode === 'multiply') compiled.multiplier = bury.weight;
      return compiled;
    }
    case 'pin': {
      const pin = payload as PinPayload;
      return {
        pins: pin.pins.map((entry) => ({ item_id: entry.item_id, position: entry.position })),
      };
    }
    case 'block': {
      const block = payload as BlockPayload;
      return {
        item_ids: block.scope === 'items' ? unique(block.values) : [],
        categories: block.scope === 'categories' ? unique(block.values) : [],
        shops: block.scope === 'shops' ? unique(block.values) : [],
        attr_match: block.scope === 'attr' ? attrMatch(block.attr_key, block.values) : {},
      };
    }
    default:
      return {};
  }
}

export function compileRule(source: RuleSource): CompiledRule {
  return {
    rule_id: source.id,
    type: source.type,
    match: { mode: source.match_mode, pattern: source.match_pattern },
    priority: source.priority,
    starts_at: source.starts_at,
    expires_at: source.expires_at,
    payload: compilePayload(source.type, source.payload),
  };
}

/** Stable order is priority desc, rule_id asc. Disabled rules never ship. */
export function compileRuleset(input: {
  ruleset_id: string;
  ruleset_slug: string;
  ruleset_version: string;
  status: string;
  compiled_at: string;
  rules: RuleSource[];
}): CompiledRulesetEnvelope {
  const rules = input.rules
    .filter((rule) => rule.enabled)
    .sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id))
    .map((rule) => compileRule(rule));
  return {
    schema_version: '2.0',
    ruleset_id: input.ruleset_id,
    ruleset_slug: input.ruleset_slug,
    ruleset_version: input.ruleset_version,
    status: input.status,
    compiled_at: input.compiled_at,
    rules,
  };
}
