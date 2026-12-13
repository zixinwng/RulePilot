import { describe, expect, it } from 'vitest';
import { parseRuleInput } from '../src/rules/schemas.js';
import { inspectRegex } from '../src/rules/regex-safety.js';

function input(
  type: string,
  payload: Record<string, unknown>,
  match = { mode: 'any', pattern: '' },
) {
  return { type, match, payload };
}

function expectInvalid(fn: () => unknown, field?: string) {
  try {
    fn();
  } catch (error) {
    const appError = error as {
      code?: string;
      details?: { fieldErrors?: Record<string, string[]> };
    };
    expect(appError.code).toBe('invalid_params');
    if (field) {
      expect(Object.keys(appError.details?.fieldErrors ?? {})).toContain(field);
    }
    return;
  }
  throw new Error('expected validation to fail');
}

describe('seven primitive authoring schemas', () => {
  it('accepts valid authoring payloads for every primitive', () => {
    expect(parseRuleInput(input('rewrite', { target_query: 'iphone 16 pro' })).type).toBe(
      'rewrite',
    );
    expect(parseRuleInput(input('synonym', { direction: 'one_way', terms: ['a', 'b'] })).type).toBe(
      'synonym',
    );
    expect(
      parseRuleInput(
        input('fallback', { min_results: 2, strategy: 'inject_items', item_ids: ['sku_1'] }),
      ).type,
    ).toBe('fallback');
    expect(
      parseRuleInput(
        input('boost', { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 2.5 }),
      ).type,
    ).toBe('boost');
    expect(
      parseRuleInput(input('bury', { scope: 'items', values: ['sku_1'], mode: 'demote_to_bottom' }))
        .type,
    ).toBe('bury');
    expect(parseRuleInput(input('pin', { pins: [{ item_id: 'sku_1', position: 1 }] })).type).toBe(
      'pin',
    );
    expect(parseRuleInput(input('block', { scope: 'shops', values: ['shop_bad'] })).type).toBe(
      'block',
    );
  });

  it('rejects missing mandatory fields and invalid ranges', () => {
    expectInvalid(() => parseRuleInput(input('rewrite', {})), 'target_query');
    expectInvalid(
      () => parseRuleInput(input('block', { scope: 'attr', values: ['x'] })),
      'attr_key',
    );
    expectInvalid(
      () =>
        parseRuleInput(
          input('boost', { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 12 }),
        ),
      'weight',
    );
    expectInvalid(
      () =>
        parseRuleInput(
          input('bury', { scope: 'brands', values: ['Apple'], mode: 'multiply', weight: 1 }),
        ),
      'weight',
    );
    expectInvalid(
      () => parseRuleInput(input('pin', { pins: [{ item_id: 'sku_1', position: 0 }] })),
      'pins',
    );
    expectInvalid(
      () => parseRuleInput(input('synonym', { direction: 'two_way', terms: ['iphone', 'iPhone'] })),
      'terms',
    );
    expectInvalid(
      () => parseRuleInput(input('fallback', { min_results: 1, strategy: 'inject_items' })),
      'item_ids',
    );
    expectInvalid(
      () => parseRuleInput(input('fallback', { min_results: 1, strategy: 'fallback_query' })),
      'fallback_query',
    );
  });

  it('requires an empty pattern for any and a pattern for other modes', () => {
    expect(
      parseRuleInput(input('boost', { scope: 'items', values: ['a'], mode: 'add', weight: 1 }))
        .match.pattern,
    ).toBe('');
    expectInvalid(() =>
      parseRuleInput({
        type: 'boost',
        match: { mode: 'any', pattern: 'x' },
        payload: { scope: 'items', values: ['a'], mode: 'add', weight: 1 },
      }),
    );
    expectInvalid(() =>
      parseRuleInput({
        type: 'boost',
        match: { mode: 'exact' },
        payload: { scope: 'items', values: ['a'], mode: 'add', weight: 1 },
      }),
    );
  });

  it('normalizes trimmed values and defaults', () => {
    const parsed = parseRuleInput({
      type: 'boost',
      match: { mode: 'exact', pattern: '  iPhone 16  ' },
      payload: { scope: 'brands', values: [' Apple '], mode: 'add', weight: 5 },
    });
    expect(parsed.match).toEqual({ mode: 'exact', pattern: 'iPhone 16' });
    expect(parsed.payload).toMatchObject({ values: ['Apple'], weight: 5 });
    expect(parsed.priority).toBe(0);
    expect(parsed.enabled).toBe(true);
  });
});

describe('regex safety', () => {
  it('accepts simple expressions', () => {
    expect(inspectRegex('^iphone[0-9]+$')).toEqual({ safe: true });
  });

  it('rejects overlong expressions', () => {
    expect(inspectRegex('a'.repeat(257))).toMatchObject({ safe: false, code: 'redos_risk' });
  });

  it('rejects backreferences and lookbehind', () => {
    expect(inspectRegex('(a)\\1')).toMatchObject({ safe: false, code: 'redos_risk' });
    expect(inspectRegex('(?<=a)b')).toMatchObject({ safe: false, code: 'redos_risk' });
  });

  it('rejects nested quantifiers and overlapping alternation', () => {
    expect(inspectRegex('(a+)+$')).toMatchObject({ safe: false, code: 'redos_risk' });
    expect(inspectRegex('(a|aa)+$')).toMatchObject({ safe: false, code: 'redos_risk' });
  });

  it('reports syntactically invalid expressions', () => {
    expect(inspectRegex('(a')).toMatchObject({ safe: false, code: 'invalid_regex' });
  });
});
