import { describe, expect, it } from 'vitest';
import { createTestContext, postJson, readCookie, type TestContext } from './helpers.js';

type Role = 'tenant_admin' | 'approver' | 'safety_operator' | 'operator' | 'viewer';

async function loginAs(ctx: TestContext, email: string, role: Role): Promise<string> {
  const register = await postJson(ctx.app, '/api/auth/register', {
    tenant_slug: 'acme',
    email,
    password: 'role-password',
    display_name: role,
  });
  if (register.status !== 201) {
    throw new Error(`register failed: ${register.status} ${await register.text()}`);
  }
  await ctx.db.run('update memberships set role = ? where user_id = (select id from users where email = ?)', [
    role,
    email,
  ]);
  const login = await postJson(ctx.app, '/api/auth/login', {
    tenant_slug: 'acme',
    email,
    password: 'role-password',
  });
  return readCookie(login);
}

function actionWith(app: TestContext['app'], cookie: string, name: string, input: unknown = {}) {
  return postJson(app, `/api/actions/${name}`, input, cookie);
}

describe('five-role RBAC matrix', () => {
  it('enforces viewer read-only access', async () => {
    const ctx = await createTestContext();
    const cookie = await loginAs(ctx, 'viewer@acme.test', 'viewer');
    expect((await actionWith(ctx.app, cookie, 'connector.list')).status).toBe(200);
    expect((await actionWith(ctx.app, cookie, 'connector.create', { name: 'x', type: 'demo' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'link.create', { type: 'caseloop', name: 'x', endpoint: 'https://x.test' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'token.create', { name: 'x', scopes: ['delivery:read'] })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'audit.list')).status).toBe(403);
    ctx.close();
  });

  it('keeps operators out of connector/link/token administration and audit', async () => {
    const ctx = await createTestContext();
    const cookie = await loginAs(ctx, 'operator@acme.test', 'operator');
    expect((await actionWith(ctx.app, cookie, 'connector.list')).status).toBe(200);
    expect((await actionWith(ctx.app, cookie, 'connector.create', { name: 'x', type: 'demo' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'link.create', { type: 'caseloop', name: 'x', endpoint: 'https://x.test' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'audit.list')).status).toBe(403);
    ctx.close();
  });

  it('lets approvers read audit but not manage connectors or tokens', async () => {
    const ctx = await createTestContext();
    const cookie = await loginAs(ctx, 'approver@acme.test', 'approver');
    expect((await actionWith(ctx.app, cookie, 'connector.create', { name: 'x', type: 'demo' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'link.create', { type: 'caseloop', name: 'x', endpoint: 'https://x.test' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'token.create', { name: 'x', scopes: ['delivery:read'] })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'audit.list')).status).toBe(200);
    ctx.close();
  });

  it('keeps safety operators on the blocklist/audit lane only', async () => {
    const ctx = await createTestContext();
    const cookie = await loginAs(ctx, 'safety@acme.test', 'safety_operator');
    expect((await actionWith(ctx.app, cookie, 'connector.list')).status).toBe(200);
    expect((await actionWith(ctx.app, cookie, 'connector.create', { name: 'x', type: 'demo' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'link.create', { type: 'caseloop', name: 'x', endpoint: 'https://x.test' })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'token.create', { name: 'x', scopes: ['delivery:read'] })).status).toBe(403);
    expect((await actionWith(ctx.app, cookie, 'audit.list')).status).toBe(200);
    ctx.close();
  });

  it('allows tenant admins to manage connectors, links, tokens, and audit', async () => {
    const ctx = await createTestContext();
    expect((await ctx.action('connector.create', { name: 'Demo', type: 'demo' })).status).toBe(201);
    expect((await ctx.action('link.create', { type: 'caseloop', name: 'CL', endpoint: 'https://cl.test' })).status).toBe(201);
    expect((await ctx.action('token.create', { name: 'Delivery', scopes: ['delivery:read'] })).status).toBe(201);
    expect((await ctx.action('audit.list')).status).toBe(200);
    ctx.close();
  });
});
