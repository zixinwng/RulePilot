import { z } from 'zod';
import { MATCH_MODES, RULE_TYPES } from '../rules/schemas.js';

/** Envelope allows malformed individual rules so they can be rejected one by one. */
export const AiRulesEnvelopeSchema = z.object({
  rules: z.array(z.unknown()).min(1).max(10),
});

export type AiRulesEnvelope = z.infer<typeof AiRulesEnvelopeSchema>;

export const AiCandidateRuleSchema = z.object({
  type: z.enum(RULE_TYPES),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(500),
  match: z.object({
    mode: z.enum(MATCH_MODES),
    pattern: z.string().trim().max(512).optional().default(''),
  }),
  priority: z.number().int().min(-1_000_000).max(1_000_000).optional().default(0),
  payload: z.record(z.unknown()),
  source_case_id: z.string().trim().min(1).max(128).optional(),
});

export type AiCandidateRuleInput = z.infer<typeof AiCandidateRuleSchema>;
