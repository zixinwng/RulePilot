import { describe, expect, it } from 'vitest';
import { normalizeQuery, queryHash } from '../src/query-hash.js';

describe('shared canonical query hash', () => {
  it('normalizes whitespace, case, and NFKC', () => {
    expect(normalizeQuery('  iPhone   16 Pro  ')).toBe('iphone 16 pro');
    expect(normalizeQuery('Ａpple  iPhone')).toBe('apple iphone');
    expect(normalizeQuery('iphone16pro')).toBe('iphone16pro');
  });

  it('matches the matrix golden vectors', () => {
    expect(queryHash('  iPhone   16 Pro  ')).toBe(
      'db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307',
    );
    expect(queryHash('iphone16pro')).toBe(
      'e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238',
    );
    expect(queryHash('Ａpple  iPhone')).toBe(
      '1c3eabff025cf8375cb8aa31d553722a53a3c76333f8eebce713b9756f12cd58',
    );
  });

  it('returns a 64-char lowercase hex digest for arbitrary input', () => {
    expect(queryHash('任意查询')).toMatch(/^[0-9a-f]{64}$/);
  });
});
