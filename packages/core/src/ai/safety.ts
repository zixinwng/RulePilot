import { isAppError } from '../errors.js';
import { inspectRegex } from '../rules/regex-safety.js';
import { parseRuleInput, type MatchMode, type RuleType } from '../rules/schemas.js';
import { AiCandidateRuleSchema } from './schema.js';

export const MAX_AI_PAYLOAD_BYTES = 4000;

export interface AiRuleWarning {
  index: number;
  code: 'ai_invalid_rule';
  message: string;
  fieldErrors?: Record<string, string[]>;
}

export interface ValidatedAiRule {
  index: number;
  type: RuleType;
  match: { mode: MatchMode; pattern: string };
  priority: number;
  payload: Record<string, unknown>;
  confidence: number;
  needs_review: boolean;
  reason: string;
  source_case_id: string | null;
}

export interface ValidateAiRulesResult {
  rules: ValidatedAiRule[];
  warnings: AiRuleWarning[];
}

function payloadBytes(payload: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(payload)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Validates one model-provided rule against the same schema, ReDoS and field limits
 * that human-authored rules pass through. Bad rules are dropped individually.
 */
export function validateAiRules(
  rawRules: unknown[],
  options: { threshold: number },
): ValidateAiRulesResult {
  const rules: ValidatedAiRule[] = [];
  const warnings: AiRuleWarning[] = [];
  rawRules.forEach((raw, index) => {
    const candidate = AiCandidateRuleSchema.safeParse(raw);
    if (!candidate.success) {
      warnings.push({
        index,
        code: 'ai_invalid_rule',
        message: 'Rule does not match the candidate schema',
        fieldErrors: candidate.error.flatten().fieldErrors as Record<string, string[]>,
      });
      return;
    }
    const input = candidate.data;
    if (payloadBytes(input.payload) > MAX_AI_PAYLOAD_BYTES) {
      warnings.push({
        index,
        code: 'ai_invalid_rule',
        message: `Payload exceeds ${MAX_AI_PAYLOAD_BYTES} bytes`,
        fieldErrors: { payload: ['Payload is too large'] },
      });
      return;
    }
    let parsed;
    try {
      parsed = parseRuleInput({
        type: input.type,
        match: input.match,
        priority: input.priority,
        payload: input.payload,
        enabled: true,
        source_case_id: input.source_case_id ?? null,
      });
    } catch (error) {
      if (!isAppError(error)) throw error;
      warnings.push({
        index,
        code: 'ai_invalid_rule',
        message: error.message,
        fieldErrors: (error.details as { fieldErrors?: Record<string, string[]> } | undefined)
          ?.fieldErrors,
      });
      return;
    }
    if (parsed.match.mode === 'regex') {
      const inspection = inspectRegex(parsed.match.pattern);
      if (!inspection.safe) {
        warnings.push({
          index,
          code: 'ai_invalid_rule',
          message: 'Regex pattern is unsafe',
          fieldErrors: { 'match.pattern': [inspection.reason] },
        });
        return;
      }
    }
    rules.push({
      index,
      type: parsed.type,
      match: parsed.match,
      priority: parsed.priority,
      payload: parsed.payload as unknown as Record<string, unknown>,
      confidence: Math.round(input.confidence * 1000) / 1000,
      needs_review: input.confidence < options.threshold,
      reason: input.reason,
      source_case_id: input.source_case_id ?? null,
    });
  });
  return { rules, warnings };
}
