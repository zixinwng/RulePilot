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

  it('re-exports the shared canonical query hash', () => {
    expect(queryHash('  iPhone   16 Pro  ')).toBe(
      'db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307',
    );
  });
});
