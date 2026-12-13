import { describe, expect, it } from 'vitest';
import { createTestContext, postJson, readCookie, readData, readError } from './helpers.js';

describe('scoped API tokens', () => {
  it('returns plaintext only once and stores only a hash', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('token.create', { name: 'Gateway', scopes: ['delivery:read'] });
    expect(created.status).toBe(201);
    const data = await readData<{ token: string; item: { id: string; scopes: string[] } }>(created);
    expect(data.token.startsWith('rpt_')).toBe(true);
    expect(data.item.scopes).toEqual(['delivery:read']);

    const row = await ctx.db.get<{ token_hash: string }>('select token_hash from api_tokens where id = ?', [
      data.item.id,
    ]);
    expect(row?.token_hash).toBeTruthy();
    expect(row?.token_hash).not.toContain(data.token);

    const listed = await ctx.action('token.list');
    const listData = await readData<{ items: Array<Record<string, unknown>> }>(listed);
    expect(listData.items).toHaveLength(1);
    expect(JSON.stringify(listData.items[0])).not.toContain(data.token);
    expect(JSON.stringify(listData.items[0])).not.toContain('token_hash');
    ctx.close();
  });

  it('authenticates a token and updates last_used_at', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('token.create', { name: 'Agent', scopes: ['mcp:agent', 'rules:write'] });
    const data = await readData<{ token: string; item: { id: string } }>(created);

    const response = await ctx.app.request('/api/actions/connector.list', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${data.token}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(response.status).toBe(403);
    expect((await readError(response)).code).toBe('forbidden_scope');

    const me = await ctx.app.request('/api/auth/me', {
      headers: { authorization: `Bearer ${data.token}` },
    });
    expect(me.status).toBe(200);
    const meData = await readData<{ actor: { type: string; scopes: string[] } }>(me);
    expect(meData.actor.type).toBe('token');
    expect(meData.actor.scopes).toEqual(['mcp:agent', 'rules:write']);

    const row = await ctx.db.get<{ last_used_at: string | null }>('select last_used_at from api_tokens where id = ?', [
      data.item.id,
    ]);
    expect(row?.last_used_at).toBeTruthy();
    ctx.close();
  });

  it('rejects revoked tokens', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('token.create', { name: 'Agent', scopes: ['mcp:agent'] });
    const data = await readData<{ token: string; item: { id: string } }>(created);
    const revoked = await ctx.action('token.revoke', { id: data.item.id });
    expect(revoked.status).toBe(200);

    const me = await ctx.app.request('/api/auth/me', {
      headers: { authorization: `Bearer ${data.token}` },
    });
    expect(me.status).toBe(401);
    expect((await readError(me)).code).toBe('unauthorized');
    ctx.close();
  });

  it('keeps tokens scoped to the issuing tenant', async () => {
    const tenantA = await createTestContext({ slug: 'tenant-a', email: 'a@tenant.test' });
    const setupB = await postJson(tenantA.app, '/api/auth/setup', {
      tenant_name: 'Beta',
      tenant_slug: 'tenant-b',
      email: 'b@tenant.test',
      password: 'correct-horse-battery',
    });
    const cookieB = readCookie(setupB);
    const created = await postJson(
      tenantA.app,
      '/api/actions/token.create',
      { name: 'B', scopes: ['delivery:read'] },
      cookieB,
    );
    const data = await readData<{ token: string; item: { id: string } }>(created);

    const fetched = await tenantA.action('token.revoke', { id: data.item.id });
    expect(fetched.status).toBe(404);
    tenantA.close();
  });

  it('rejects invalid scopes and duplicate names', async () => {
    const ctx = await createTestContext();
    const invalid = await ctx.action('token.create', { name: 'x', scopes: ['admin:everything'] });
    expect(invalid.status).toBe(400);
    expect((await readError(invalid)).code).toBe('invalid_params');

    expect((await ctx.action('token.create', { name: 'Dup', scopes: ['delivery:read'] })).status).toBe(201);
    const dup = await ctx.action('token.create', { name: 'Dup', scopes: ['delivery:read'] });
    expect(dup.status).toBe(409);
    ctx.close();
  });
});
