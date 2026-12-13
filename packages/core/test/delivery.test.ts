import { describe, expect, it } from 'vitest';
import { createTestContext, postJson, readCookie, readData, readError, type TestContext } from './helpers.js';

async function setTwoPerson(ctx: TestContext, enabled: boolean) {
  const row = await ctx.db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [ctx.tenantId],
  );
  const settings = JSON.parse(row!.settings_json) as Record<string, unknown>;
  await ctx.db.run('update tenants set settings_json = ? where id = ?', [
    JSON.stringify({ ...settings, require_two_person_approval: enabled }),
    ctx.tenantId,
  ]);
}

async function createActiveRelease(ctx: TestContext, slug = 'main') {
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug, name: `Ruleset ${slug}` }),
  );
  await ctx.action('rule.create', {
    ruleset_id: ruleset.id,
    type: 'rewrite',
    match: { mode: 'exact', pattern: 'iphone16pro' },
    priority: 100,
    payload: { target_query: '苹果16 pro' },
  });
  const release = await readData<{ ruleset_version: string }>(
    await ctx.action('release.create', { ruleset_id: ruleset.id }),
  );
  const published = await ctx.action('release.publish', {
    ruleset_version: release.ruleset_version,
    target: 'production',
  });
  expect(published.status).toBe(200);
  return release.ruleset_version;
}

async function createToken(ctx: TestContext, scopes: string[] = ['delivery:read']) {
  const response = await ctx.action('token.create', { name: `Token ${scopes.join(',')}`, scopes });
  return readData<{ token: string }>(response);
}

describe('ruleset Delivery API', () => {
  it('serves the immutable compiled envelope with immutable cache headers and ETag revalidation', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    const version = await createActiveRelease(ctx);
    const token = await createToken(ctx);

    const response = await ctx.app.request(`/v1/delivery/rulesets/${version}`, {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(response.headers.get('vary')).toBe('Authorization');
    const etag = response.headers.get('etag');
    expect(etag).toBeTruthy();

    const envelope = (await response.json()) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      schema_version: '2.0',
      ruleset_id: 'rs_main',
      ruleset_slug: 'main',
      ruleset_version: version,
      status: 'active',
    });
    expect(envelope.compiled_at).toBeTruthy();
    const rules = envelope.rules as Array<Record<string, unknown>>;
    expect(rules[0]).toMatchObject({
      type: 'rewrite',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      payload: { target_query: '苹果16 pro' },
    });

    const notModified = await ctx.app.request(`/v1/delivery/rulesets/${version}`, {
      headers: { authorization: `Bearer ${token.token}`, 'if-none-match': etag! },
    });
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe('');
    ctx.close();
  });

  it('returns 404 release_not_found for unknown or unpublished versions', async () => {
    const ctx = await createTestContext();
    const token = await createToken(ctx);
    const missing = await ctx.app.request('/v1/delivery/rulesets/rp-main-v99', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(missing.status).toBe(404);
    expect((await readError(missing)).code).toBe('release_not_found');

    const ruleset = await readData<{ id: string }>(
      await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
    );
    const draft = await readData<{ ruleset_version: string }>(
      await ctx.action('release.create', { ruleset_id: ruleset.id }),
    );
    const unpublished = await ctx.app.request(`/v1/delivery/rulesets/${draft.ruleset_version}`, {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(unpublished.status).toBe(404);
    ctx.close();
  });

  it('resolves the active pointer by ruleset_id and by ruleset_slug alias', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    const version = await createActiveRelease(ctx);
    const token = await createToken(ctx);

    const byId = await ctx.app.request('/v1/delivery/rulesets/active?ruleset_id=rs_main', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(byId.status).toBe(200);
    expect(byId.headers.get('cache-control')).toBe('private, max-age=60');
    expect(byId.headers.get('vary')).toBe('Authorization');
    const idBody = (await byId.json()) as Record<string, unknown>;
    expect(idBody).toMatchObject({ ruleset_version: version, status: 'active', schema_version: '2.0' });

    const bySlug = await ctx.app.request('/v1/delivery/rulesets/active?ruleset_slug=main', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(bySlug.status).toBe(200);
    expect(await bySlug.json()).toEqual(idBody);

    const both = await ctx.app.request(
      '/v1/delivery/rulesets/active?ruleset_id=rs_main&ruleset_slug=missing',
      { headers: { authorization: `Bearer ${token.token}` } },
    );
    expect(both.status).toBe(200);
    ctx.close();
  });

  it('returns 404 no_active_release when the Rule Set has no active release', async () => {
    const ctx = await createTestContext();
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main' });
    const token = await createToken(ctx);
    const response = await ctx.app.request('/v1/delivery/rulesets/active?ruleset_id=rs_main', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('no_active_release');
    ctx.close();
  });

  it('lists available versions with a validated status filter', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    const active = await createActiveRelease(ctx);
    const token = await createToken(ctx);

    const listed = await ctx.app.request('/v1/delivery/rulesets', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(listed.status).toBe(200);
    expect(listed.headers.get('cache-control')).toBe('private, max-age=60');
    expect(listed.headers.get('vary')).toBe('Authorization');
    const body = (await listed.json()) as {
      items: Array<{ ruleset_id: string; ruleset_slug: string; ruleset_version: string; status: string; created_at: string }>;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      ruleset_id: 'rs_main',
      ruleset_slug: 'main',
      ruleset_version: active,
      status: 'active',
    });
    expect(body.items[0]?.created_at).toBeTruthy();

    const filtered = await ctx.app.request('/v1/delivery/rulesets?status=active', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(filtered.status).toBe(200);

    const invalid = await ctx.app.request('/v1/delivery/rulesets?status=draft', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(invalid.status).toBe(400);
    expect((await readError(invalid)).code).toBe('invalid_params');
    ctx.close();
  });

  it('requires authentication and the delivery:read scope, and isolates tenants', async () => {
    const ctx = await createTestContext();
    await setTwoPerson(ctx, false);
    const version = await createActiveRelease(ctx);

    const anonymous = await ctx.app.request(`/v1/delivery/rulesets/${version}`);
    expect(anonymous.status).toBe(401);

    const other = await createToken(ctx, ['rules:write']);
    const forbidden = await ctx.app.request(`/v1/delivery/rulesets/${version}`, {
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(forbidden.status).toBe(403);
    expect((await readError(forbidden)).code).toBe('forbidden_scope');

    const setupB = await postJson(ctx.app, '/api/auth/setup', {
      tenant_name: 'Beta',
      tenant_slug: 'beta',
      email: 'admin@beta.test',
      password: 'correct-horse-battery',
    });
    const cookieB = readCookie(setupB);
    const tokenB = await readData<{ token: string }>(
      await postJson(ctx.app, '/api/actions/token.create', { name: 'B', scopes: ['delivery:read'] }, cookieB),
    );
    const crossTenant = await ctx.app.request(`/v1/delivery/rulesets/${version}`, {
      headers: { authorization: `Bearer ${tokenB.token}` },
    });
    expect(crossTenant.status).toBe(404);
    ctx.close();
  });
});

describe('blocklist Delivery API', () => {
  it('serves the frozen blocklist envelope with a 5 second cache and no audit fields', async () => {
    const ctx = await createTestContext();
    const token = await createToken(ctx);

    const empty = await ctx.app.request('/v1/delivery/blocklist/active', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(empty.status).toBe(200);
    expect(empty.headers.get('cache-control')).toBe('private, max-age=5');
    expect(empty.headers.get('vary')).toBe('Authorization');
    expect(await empty.json()).toMatchObject({
      schema_version: '2.0',
      blocklist_version: 'gb-v0',
      blocked_queries: [],
      blocked_items: [],
      blocked_categories: [],
      blocked_shops: [],
    });

    await ctx.action('blocklist.add', {
      dimension: 'blocked_query',
      value: '违禁测试词',
      match_mode: 'contains',
      reason: '敏感词紧急拦截',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_item',
      value: 'sku_bad_1',
      reason: '违禁商品紧急下架',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_category',
      value: '违禁类目',
      reason: '违禁类目紧急下架',
    });
    await ctx.action('blocklist.add', {
      dimension: 'blocked_shop',
      value: 'shop_bad_1',
      reason: '违禁店铺紧急下架',
    });

    const response = await ctx.app.request('/v1/delivery/blocklist/active', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(response.status).toBe(200);
    const etag = response.headers.get('etag');
    expect(etag).toBeTruthy();
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      schema_version: '2.0',
      blocklist_version: 'gb-v4',
      blocked_queries: [{ mode: 'contains', pattern: '违禁测试词' }],
      blocked_items: ['sku_bad_1'],
      blocked_categories: ['违禁类目'],
      blocked_shops: ['shop_bad_1'],
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('reason');
    expect(serialized).not.toContain('created_by');

    const notModified = await ctx.app.request('/v1/delivery/blocklist/active', {
      headers: { authorization: `Bearer ${token.token}`, 'if-none-match': etag! },
    });
    expect(notModified.status).toBe(304);
    ctx.close();
  });

  it('enforces delivery:read on the blocklist endpoint', async () => {
    const ctx = await createTestContext();
    const token = await createToken(ctx, ['rules:write']);
    const response = await ctx.app.request('/v1/delivery/blocklist/active', {
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(response.status).toBe(403);
    ctx.close();
  });
});
