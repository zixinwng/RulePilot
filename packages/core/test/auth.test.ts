import { describe, expect, it } from 'vitest';
import { createTestContext, postJson, readCookie, readData, readError } from './helpers.js';

describe('authentication and sessions', () => {
  it('bootstraps a tenant with the first user as tenant_admin', async () => {
    const ctx = await createTestContext();
    const me = await ctx.request('/api/auth/me');
    expect(me.status).toBe(200);
    const data = await readData<{ user: { email: string }; tenant: { slug: string }; role: string }>(me);
    expect(data.user.email).toBe('admin@acme.test');
    expect(data.tenant.slug).toBe('acme');
    expect(data.role).toBe('tenant_admin');
    ctx.close();
  });

  it('sets an HttpOnly SameSite=Lax session cookie', async () => {
    const ctx = await createTestContext();
    const login = await postJson(ctx.app, '/api/auth/login', {
      tenant_slug: 'acme',
      email: 'admin@acme.test',
      password: 'correct-horse-battery',
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('rp_session=');
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
    ctx.close();
  });

  it('registers a viewer, logs in, and logs out', async () => {
    const ctx = await createTestContext();
    const register = await postJson(ctx.app, '/api/auth/register', {
      tenant_slug: 'acme',
      email: 'viewer@acme.test',
      password: 'viewer-password',
      display_name: 'Viewer',
    });
    expect(register.status).toBe(201);

    const login = await postJson(ctx.app, '/api/auth/login', {
      tenant_slug: 'acme',
      email: 'viewer@acme.test',
      password: 'viewer-password',
    });
    expect(login.status).toBe(200);
    const cookie = readCookie(login);
    const me = await ctx.app.request('/api/auth/me', { headers: { cookie } });
    const data = await readData<{ role: string }>(me);
    expect(data.role).toBe('viewer');

    const logout = await postJson(ctx.app, '/api/auth/logout', {}, cookie);
    expect(logout.status).toBe(200);
    const after = await ctx.app.request('/api/auth/me', { headers: { cookie } });
    expect(after.status).toBe(401);
    ctx.close();
  });

  it('rejects bad credentials and unauthenticated requests', async () => {
    const ctx = await createTestContext();
    const bad = await postJson(ctx.app, '/api/auth/login', {
      tenant_slug: 'acme',
      email: 'admin@acme.test',
      password: 'wrong',
    });
    expect(bad.status).toBe(401);
    expect((await readError(bad)).code).toBe('invalid_credentials');

    const me = await ctx.app.request('/api/auth/me');
    expect(me.status).toBe(401);
    expect((await readError(me)).code).toBe('unauthorized');
    ctx.close();
  });

  it('returns 404 rather than leaking another tenant resource', async () => {
    const tenantA = await createTestContext({ slug: 'tenant-a', email: 'a@tenant.test' });
    const setupB = await postJson(tenantA.app, '/api/auth/setup', {
      tenant_name: 'Beta',
      tenant_slug: 'tenant-b',
      email: 'b@tenant.test',
      password: 'correct-horse-battery',
    });
    expect(setupB.status).toBe(201);
    const cookieB = readCookie(setupB);

    const created = await postJson(
      tenantA.app,
      '/api/actions/connector.create',
      { name: 'B Demo', type: 'demo' },
      cookieB,
    );
    expect(created.status).toBe(201);
    const connector = await readData<{ id: string }>(created);

    const fetched = await tenantA.action('connector.get', { id: connector.id });
    expect(fetched.status).toBe(404);
    expect((await readError(fetched)).code).toBe('not_found');
    tenantA.close();
  });
});
