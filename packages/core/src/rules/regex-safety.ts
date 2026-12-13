import { invalidParams } from '../errors.js';

export type RegexInspection =
  { safe: true } | { safe: false; code: 'invalid_regex' | 'redos_risk'; reason: string };

const MAX_LENGTH = 256;
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
const OVERLAPPING_ALTERNATION = /\(([^()|]+)\|([^()|]+)\)[+*{]/;

function overlaps(left: string, right: string): boolean {
  return left.startsWith(right) || right.startsWith(left);
}

/** Validation-time and runtime-time ReDoS guard, intentionally conservative. */
export function inspectRegex(pattern: string): RegexInspection {
  if (pattern.length > MAX_LENGTH) {
    return { safe: false, code: 'redos_risk', reason: `regex exceeds ${MAX_LENGTH} characters` };
  }
  try {
    new RegExp(pattern);
  } catch (error) {
    return { safe: false, code: 'invalid_regex', reason: (error as Error).message };
  }
  if (/\\[1-9]/.test(pattern)) {
    return { safe: false, code: 'redos_risk', reason: 'backreferences are not allowed' };
  }
  if (/\(\?<[=!]/.test(pattern)) {
    return { safe: false, code: 'redos_risk', reason: 'lookbehind assertions are not allowed' };
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    return { safe: false, code: 'redos_risk', reason: 'nested quantifiers are not allowed' };
  }
  const alternation = OVERLAPPING_ALTERNATION.exec(pattern);
  if (alternation && overlaps(alternation[1] ?? '', alternation[2] ?? '')) {
    return { safe: false, code: 'redos_risk', reason: 'overlapping alternation is not allowed' };
  }
  return { safe: true };
}

export function assertRegexSafe(pattern: string): void {
  const inspection = inspectRegex(pattern);
  if (inspection.safe) return;
  throw invalidParams('Regex is not allowed', {
    fieldErrors: { pattern: [inspection.reason] },
    code: inspection.code,
  });
}
