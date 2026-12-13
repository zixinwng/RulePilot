import { describe, expect, it, vi } from 'vitest';
import { ACTION_NAMES, ERROR_CODES, createApiClient } from '../src/index.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('api-client Batch 3 surface', () => {
  it('exposes the full Action catalogue and error codes', () => {
    expect(ACTION_NAMES).toEqual(
      expect.arrayContaining([
        'release.create',
        'release.submitGate',
        'release.refreshGate',
        'release.requestApproval',
        'release.approve',
        'release.reject',
        'release.publish',
        'release.rollback',
        'release.list',
        'release.get',
        'caseloop.listClusters',
        'caseloop.getCluster',
      ]),
    );
    expect(ERROR_CODES).toEqual(
      expect.arrayContaining([
        'invalid_transition',
        'self_approval_forbidden',
        'gate_not_passed',
        'invalid_signature',
        'no_active_release',
        'release_not_found',
        'no_rollback_target',
      ]),
    );
  });

  it('fetches delivery endpoints with bearer auth and query parameters', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).includes('/blocklist/active')) {
        return jsonResponse({ blocklist_version: 'gb-v0' });
      }
      if (String(url).includes('/active')) {
        return jsonResponse({ schema_version: '2.0', ruleset_version: 'rp-main-v1' });
      }
      if (String(url).includes('/v1/delivery/rulesets?')) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({ ruleset_version: 'rp-main-v1' });
    });
    const client = createApiClient({
      baseUrl: 'https://rp.test/',
      token: 'rpt_x',
      fetchImpl,
    });

    await expect(client.delivery.ruleset('rp-main-v1')).resolves.toMatchObject({
      ruleset_version: 'rp-main-v1',
    });
    await expect(client.delivery.active({ ruleset_slug: 'main' })).resolves.toMatchObject({
      ruleset_version: 'rp-main-v1',
    });
    await expect(client.delivery.rulesets(['active', 'published_experiment'])).resolves.toEqual({
      items: [],
    });
    await expect(client.delivery.blocklist()).resolves.toMatchObject({
      blocklist_version: 'gb-v0',
    });

    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls).toContain('https://rp.test/v1/delivery/rulesets/rp-main-v1');
    expect(urls).toContain('https://rp.test/v1/delivery/rulesets/active?ruleset_slug=main');
    expect(urls).toContain(
      'https://rp.test/v1/delivery/rulesets?status=active%2Cpublished_experiment',
    );
    expect(urls).toContain('https://rp.test/v1/delivery/blocklist/active');
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Headers).get('authorization')).toBe('Bearer rpt_x');
  });

  it('surfaces delivery errors as ApiClientError', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 'release_not_found', message: 'missing' } }, 404),
    );
    const client = createApiClient({ baseUrl: 'https://rp.test', fetchImpl });
    await expect(client.delivery.ruleset('rp-main-v9')).rejects.toMatchObject({
      code: 'release_not_found',
      status: 404,
    });
  });

  it('sends release actions through the Action endpoint', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ data: { status: 'draft' } }),
    );
    const client = createApiClient({ baseUrl: 'https://rp.test', token: 'rpt_x', fetchImpl });
    await expect(
      client.action('release.create', { ruleset_id: 'rs_main' }),
    ).resolves.toEqual({ status: 'draft' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://rp.test/api/actions/release.create');
    expect(JSON.parse(String(init?.body))).toEqual({ ruleset_id: 'rs_main' });
  });
});
