import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, createApiClient, queryHash } from '../src/index.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('api-client', () => {
  it('unwraps data envelopes and injects the bearer token', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ data: { ok: true } }),
    );
    const client = createApiClient({ baseUrl: 'https://rp.test', token: 'rpt_x', fetchImpl });
    await expect(client.action('connector.list')).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://rp.test/api/actions/connector.list');
    expect((init?.headers as Headers).get('authorization')).toBe('Bearer rpt_x');
    expect(init?.credentials).toBe('include');
  });

  it('maps structured API errors to ApiClientError', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        { error: { code: 'forbidden_scope', message: 'nope', details: { scope: 'rules:write' } } },
        403,
      ),
    );
    const client = createApiClient({ baseUrl: 'https://rp.test', fetchImpl });
    await expect(client.action('audit.list')).rejects.toMatchObject({
      name: 'ApiClientError',
      code: 'forbidden_scope',
      status: 403,
      details: { scope: 'rules:write' },
    });
    await expect(client.action('audit.list')).rejects.toBeInstanceOf(ApiClientError);
  });

  it('surfaces invalid JSON as invalid_response', async () => {
    const fetchImpl = vi.fn(async () => new Response('not json', { status: 200 }));
    const client = createApiClient({ baseUrl: 'https://rp.test', fetchImpl });
    await expect(client.me()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('exposes typed AI, batch preview, autopilot and demo helpers', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') });
      if (String(url).endsWith('/api/demo/status')) {
        return jsonResponse({ data: { enabled: true, features: ['ai_suggest'] } });
      }
      return jsonResponse({ data: { ok: true } });
    });
    const client = createApiClient({ baseUrl: 'https://rp.test', fetchImpl });

    await client.ai.suggestRules({ query: 'iphone16pro', ruleset_id: 'rs_main' });
    await client.ai.acceptSuggestion({ suggestion_id: 'ais_1', rule_indexes: [0] });
    await client.workbench.batchPreview({
      ruleset_id: 'rs_main',
      queries: ['a', 'b'],
    });
    await client.autopilot.start({
      ruleset_id: 'rs_main',
      source: { type: 'query', query: 'iphone16pro' },
    });
    await client.autopilot.continue({ run_id: 'apr_1' });
    await client.autopilot.refreshGate({ run_id: 'apr_1' });
    await client.autopilot.retry({ run_id: 'apr_1' });
    await client.autopilot.cancel({ run_id: 'apr_1' });
    await client.autopilot.get({ run_id: 'apr_1' });
    await client.autopilot.list({ ruleset_id: 'rs_main' });
    await expect(client.demo.status()).resolves.toMatchObject({ enabled: true });
    await client.demo.session('approver');

    expect(calls.map((call) => call.url)).toEqual([
      'https://rp.test/api/actions/ai.suggestRules',
      'https://rp.test/api/actions/ai.acceptSuggestion',
      'https://rp.test/api/actions/workbench.batchPreview',
      'https://rp.test/api/actions/autopilot.start',
      'https://rp.test/api/actions/autopilot.continue',
      'https://rp.test/api/actions/autopilot.refreshGate',
      'https://rp.test/api/actions/autopilot.retry',
      'https://rp.test/api/actions/autopilot.cancel',
      'https://rp.test/api/actions/autopilot.get',
      'https://rp.test/api/actions/autopilot.list',
      'https://rp.test/api/demo/status',
      'https://rp.test/api/demo/session',
    ]);
    expect(calls[11]?.body).toBe(JSON.stringify({ role: 'approver' }));
  });

  it('re-exports the shared canonical query hash', () => {
    expect(queryHash('  iPhone   16 Pro  ')).toBe(
      'db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307',
    );
  });
});
