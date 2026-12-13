import { describe, expect, it, vi } from 'vitest';
import { actionWith, createTestContext, loginAs, readData, readError } from './helpers.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('tenant release settings', () => {
  it('reads defaults and lets tenant admins toggle the QueryJudge gate requirement', async () => {
    const ctx = await createTestContext();
    const initial = await readData<{ require_qj_gate_for_production: boolean }>(
      await ctx.action('tenant.getSettings'),
    );
    expect(initial.require_qj_gate_for_production).toBe(false);

    const updated = await ctx.action('tenant.updateSettings', {
      require_qj_gate_for_production: true,
    });
    expect(updated.status).toBe(200);
    const settings = await readData<{
      require_qj_gate_for_production: boolean;
      require_two_person_approval: boolean;
    }>(updated);
    expect(settings.require_qj_gate_for_production).toBe(true);
    expect(settings.require_two_person_approval).toBe(true);

    const reread = await readData<{ require_qj_gate_for_production: boolean }>(
      await ctx.action('tenant.getSettings'),
    );
    expect(reread.require_qj_gate_for_production).toBe(true);
    ctx.close();
  });

  it('rejects non-admin roles', async () => {
    const ctx = await createTestContext();
    const cookie = await loginAs(ctx, 'operator@acme.test', 'operator');
    const response = await actionWith(ctx.app, cookie, 'tenant.updateSettings', {
      require_qj_gate_for_production: true,
    });
    expect(response.status).toBe(403);
    expect((await readError(response)).code).toBe('forbidden');
    ctx.close();
  });
});

describe('SearchGateway cache invalidation test', () => {
  it('fails with integration_not_configured when no SearchGateway link exists', async () => {
    const ctx = await createTestContext();
    const response = await ctx.action('link.testCacheInvalidation', {});
    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('integration_not_configured');
    ctx.close();
  });

  it('posts a signed invalidation payload and reports status and latency', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({ ok: true }),
    );
    const ctx = await createTestContext({ fetchImpl });
    const link = await ctx.action('link.create', {
      type: 'searchgateway',
      name: 'Gateway',
      endpoint: 'https://gateway.test',
      token: 'gateway-secret',
    });
    expect(link.status).toBe(201);

    const result = await readData<{
      ok: boolean;
      http_status: number;
      blocklist_version: string;
      latency_ms: number;
      delivery_id: string;
    }>(await ctx.action('link.testCacheInvalidation', {}));

    expect(result.ok).toBe(true);
    expect(result.http_status).toBe(200);
    expect(result.blocklist_version).toBe('gb-v0');
    expect(result.latency_ms).toBeGreaterThanOrEqual(0);
    expect(result.delivery_id).toMatch(/^whd/);

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://gateway.test/internal/cache/invalidate');
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-searchlab-signature']).toMatch(/^sha256=/);
    expect(headers['x-searchlab-delivery-id']).toBe(result.delivery_id);
    expect(JSON.parse(String(init?.body))).toMatchObject({
      event: 'blocklist.updated',
      blocklist_version: 'gb-v0',
    });
    ctx.close();
  });

  it('returns a failure result instead of throwing when the gateway rejects the call', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'nope' }, 503));
    const ctx = await createTestContext({ fetchImpl });
    await ctx.action('link.create', {
      type: 'searchgateway',
      name: 'Gateway',
      endpoint: 'https://gateway.test',
      token: 'gateway-secret',
    });
    const result = await readData<{ ok: boolean; http_status: number }>(
      await ctx.action('link.testCacheInvalidation', {}),
    );
    expect(result.ok).toBe(false);
    expect(result.http_status).toBe(503);
    ctx.close();
  });
});
