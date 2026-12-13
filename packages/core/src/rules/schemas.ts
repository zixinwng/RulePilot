import { z } from 'zod';
import { invalidParams } from '../errors.js';

export const RULE_TYPES = [
  'rewrite',
  'synonym',
  'fallback',
  'boost',
  'bury',
  'pin',
  'block',
] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const MATCH_MODES = ['exact', 'contains', 'regex', 'any'] as const;
export type MatchMode = (typeof MATCH_MODES)[number];

export interface RewritePayload {
  target_query: string;
}
export interface SynonymPayload {
  direction: 'one_way' | 'two_way';
  terms: string[];
}
export interface FallbackPayload {
  min_results: number;
  strategy: 'inject_items' | 'fallback_query';
  item_ids?: string[];
  fallback_query?: string;
}
export interface BoostPayload {
  scope: 'items' | 'categories' | 'brands' | 'attr';
  values: string[];
  attr_key?: string;
  mode: 'multiply' | 'add';
  weight: number;
}
export interface BuryPayload {
  scope: 'items' | 'categories' | 'brands' | 'attr';
  values: string[];
  attr_key?: string;
  mode: 'multiply' | 'demote_to_bottom';
  weight?: number;
}
export interface PinPayload {
  pins: Array<{ item_id: string; position: number }>;
}
export interface BlockPayload {
  scope: 'items' | 'categories' | 'shops' | 'attr';
  values: string[];
  attr_key?: string;
}

export type AuthoringPayload =
  | RewritePayload
  | SynonymPayload
  | FallbackPayload
  | BoostPayload
  | BuryPayload
  | PinPayload
  | BlockPayload;

export interface RuleInput {
  type: RuleType;
  match: { mode: MatchMode; pattern: string };
  priority: number;
  payload: AuthoringPayload;
  starts_at: string | null;
  expires_at: string | null;
  enabled: boolean;
  source_cluster_id: string | null;
  source_case_id: string | null;
}

const text = z.string().trim().min(1).max(256);
const optionalText = z.string().trim().min(1).max(128).optional();
const values = z.array(text).min(1).max(100);

const baseSchema = z
  .object({
    type: z.enum(RULE_TYPES),
    match: z
      .object({
        mode: z.enum(MATCH_MODES),
        pattern: z.string().trim().max(512).optional().default(''),
      })
      .superRefine((match, ctx) => {
        if (match.mode === 'any') {
          if (match.pattern !== '') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['pattern'],
              message: 'any requires an empty pattern',
            });
          }
          return;
        }
        if (match.pattern.trim() === '') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['pattern'],
            message: 'pattern is required',
          });
        }
      }),
    priority: z.number().int().min(-1_000_000).max(1_000_000).optional().default(0),
    payload: z.record(z.unknown()).optional().default({}),
    starts_at: z.string().trim().min(1).nullable().optional().default(null),
    expires_at: z.string().trim().min(1).nullable().optional().default(null),
    enabled: z.boolean().optional().default(true),
    source_cluster_id: z.string().trim().min(1).max(128).nullable().optional().default(null),
    source_case_id: z.string().trim().min(1).max(128).nullable().optional().default(null),
  })
  .superRefine((rule, ctx) => {
    if (
      rule.starts_at &&
      rule.expires_at &&
      Date.parse(rule.starts_at) >= Date.parse(rule.expires_at)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expires_at'],
        message: 'expires_at must be after starts_at',
      });
    }
  });

const rewriteSchema = z.object({ target_query: text });

const synonymSchema = z
  .object({
    direction: z.enum(['one_way', 'two_way']),
    terms: z.array(text).min(2).max(20),
  })
  .superRefine((payload, ctx) => {
    const seen = new Set<string>();
    payload.terms.forEach((term, index) => {
      const key = term.normalize('NFKC').toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['terms', index],
          message: 'duplicate term',
        });
      }
      seen.add(key);
    });
  });

const fallbackSchema = z
  .object({
    min_results: z.number().int().min(1).max(100).optional().default(1),
    strategy: z.enum(['inject_items', 'fallback_query']),
    item_ids: z.array(text).max(100).optional(),
    fallback_query: text.optional(),
  })
  .superRefine((payload, ctx) => {
    if (payload.strategy === 'inject_items') {
      if (!payload.item_ids || payload.item_ids.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['item_ids'],
          message: 'item_ids is required',
        });
      }
    } else if (!payload.fallback_query) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fallback_query'],
        message: 'fallback_query is required',
      });
    }
  });

const adjustmentScope = z.enum(['items', 'categories', 'brands', 'attr']);

const boostSchema = z
  .object({
    scope: adjustmentScope,
    values,
    attr_key: optionalText,
    mode: z.enum(['multiply', 'add']),
    weight: z.number().finite(),
  })
  .superRefine((payload, ctx) => {
    if (payload.scope === 'attr' && !payload.attr_key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attr_key'],
        message: 'attr_key is required',
      });
    }
    if (payload.mode === 'multiply' && !(payload.weight > 1 && payload.weight <= 10)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['weight'],
        message: 'multiplier must be in (1.0, 10.0]',
      });
    }
    if (payload.mode === 'add' && !(payload.weight > 0 && payload.weight <= 1000)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['weight'],
        message: 'add must be in (0, 1000]',
      });
    }
  });

const burySchema = z
  .object({
    scope: adjustmentScope,
    values,
    attr_key: optionalText,
    mode: z.enum(['multiply', 'demote_to_bottom']),
    weight: z.number().finite().optional(),
  })
  .superRefine((payload, ctx) => {
    if (payload.scope === 'attr' && !payload.attr_key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attr_key'],
        message: 'attr_key is required',
      });
    }
    if (payload.mode === 'multiply') {
      if (payload.weight === undefined || !(payload.weight >= 0.01 && payload.weight < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['weight'],
          message: 'multiplier must be in [0.01, 1.0)',
        });
      }
    }
  });

const pinSchema = z.object({
  pins: z
    .array(z.object({ item_id: text, position: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(100),
});

const blockSchema = z
  .object({
    scope: z.enum(['items', 'categories', 'shops', 'attr']),
    values,
    attr_key: optionalText,
  })
  .superRefine((payload, ctx) => {
    if (payload.scope === 'attr' && !payload.attr_key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attr_key'],
        message: 'attr_key is required',
      });
    }
  });

const PAYLOAD_SCHEMAS: Record<RuleType, z.ZodTypeAny> = {
  rewrite: rewriteSchema,
  synonym: synonymSchema,
  fallback: fallbackSchema,
  boost: boostSchema,
  bury: burySchema,
  pin: pinSchema,
  block: blockSchema,
};

export function parseAuthoringPayload(type: RuleType, payload: unknown): AuthoringPayload {
  const parsed = PAYLOAD_SCHEMAS[type].safeParse(payload ?? {});
  if (!parsed.success) {
    throw invalidParams(`Invalid ${type} payload`, {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  return parsed.data as AuthoringPayload;
}

/** Validates base envelope + the primitive-specific authoring payload. */
export function parseRuleInput(raw: unknown): RuleInput {
  const base = baseSchema.safeParse(raw);
  if (!base.success) {
    throw invalidParams('Invalid rule', { fieldErrors: base.error.flatten().fieldErrors });
  }
  const payload = parseAuthoringPayload(base.data.type, base.data.payload);
  return { ...base.data, payload };
}
