import { Hono } from 'hono';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { ActionRegistry } from './actions/registry.js';
import { registerConnectorActions } from './actions/connectors.js';
import { registerLinkActions } from './actions/links.js';
import { registerTokenActions } from './actions/tokens.js';
import { registerRulesetActions } from './actions/rulesets.js';
import { registerRuleActions } from './actions/rules.js';
import { registerBlocklistActions } from './actions/blocklist.js';
import { registerWorkbenchActions } from './actions/workbench.js';
import { registerReleaseActions } from './actions/releases.js';
import { registerGateActions } from './actions/gates.js';
import { registerCaseLoopActions } from './actions/caseloop.js';
import { registerTenantActions } from './actions/settings.js';
import { registerAiActions } from './actions/ai.js';
import { registerAutopilotActions } from './actions/autopilot.js';
import { appendAudit } from './actions/audit.js';
import type { AiRuntimeConfig } from './ai/provider.js';
import { getActiveBlocklistEnvelope } from './blocklist/delivery.js';
import {
  DEMO_APPROVER_EMAIL,
  DEMO_OWNER_EMAIL,
  DEMO_ROLES,
  type DemoConfig,
} from './demo/config.js';
import { resolveDemoRuntime } from './demo/guard.js';
import { ensureDemoSeed } from './demo/seed.js';
import { demoStatus } from './demo/status.js';
import {
  processCaseLoopWebhook,
  processQueryJudgeWebhook,
  processTrafficLabWebhook,
} from './integrations/webhook-handlers.js';
import type { ReleaseRow } from './releases/store.js';
import { hashPassword, verifyPassword } from './auth/password.js';
import type { Actor, Role, Scope } from './auth/types.js';
import { createEncryption, type Encryption } from './crypto.js';
import type { Database } from './db/types.js';
import { AppError, isAppError } from './errors.js';
import { randomId, randomToken, sha256Hex } from './ids.js';

const COOKIE_NAME = 'rp_session';

const setupSchema = z.object({
  tenant_name: z.string().trim().min(1).max(128),
  tenant_slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'slug must be lowercase alphanumeric with dashes'),
  email: z.string().trim().email(),
  password: z.string().min(8).max(256),
  display_name: z.string().trim().min(1).max(128).optional(),
});

const registerSchema = z.object({
  tenant_slug: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(8).max(256),
  display_name: z.string().trim().min(1).max(128).optional(),
});

const loginSchema = z.object({
  tenant_slug: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(1).max(256),
});

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  settings_json: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  created_at: string;
}

interface SessionRow {
  id: string;
  tenant_id: string;
  user_id: string;
  membership_id: string;
  role: Role;
  tenant_slug: string;
  tenant_name: string;
  email: string;
  display_name: string;
  expires_at: string;
}

export interface AppDependencies {
  db: Database;
  encryptionKey: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  sessionTtlMs?: number;
  secureCookies?: boolean;
  publicBaseUrl?: string;
  ai?: AiRuntimeConfig;
  demo?: boolean | DemoConfig;
}

interface AppVariables {
  actor: Actor | null;
  sessionHash: string | null;
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError('invalid_params', 400, 'Invalid parameters', {
      fieldErrors: result.error.flatten().fieldErrors,
    });
  }
  return result.data;
}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new AppError('invalid_params', 400, 'Request body must be valid JSON');
  }
}

async function loadSessionActor(
  db: Database,
  token: string,
  now: Date,
): Promise<{ actor: Actor; session: SessionRow } | null> {
  const session = await db.get<SessionRow>(
    `select s.id, s.tenant_id, s.user_id, s.membership_id, s.expires_at,
            m.role, t.slug as tenant_slug, t.name as tenant_name,
            u.email, u.display_name
       from sessions s
       join memberships m on m.id = s.membership_id
       join tenants t on t.id = s.tenant_id
       join users u on u.id = s.user_id
      where s.token_hash = ? and s.expires_at > ?`,
    [sha256Hex(token), now.toISOString()],
  );
  if (!session) return null;
  return {
    actor: {
      type: 'user',
      id: session.user_id,
      userId: session.user_id,
      tenantId: session.tenant_id,
      role: session.role,
    },
    session,
  };
}

async function loadTokenActor(db: Database, token: string, now: Date): Promise<Actor | null> {
  const row = await db.get<{
    id: string;
    tenant_id: string;
    scopes_json: string;
    revoked_at: string | null;
  }>('select id, tenant_id, scopes_json, revoked_at from api_tokens where token_hash = ?', [
    sha256Hex(token),
  ]);
  if (!row || row.revoked_at) return null;
  await db.run('update api_tokens set last_used_at = ? where id = ?', [now.toISOString(), row.id]);
  let scopes: Scope[] = [];
  try {
    const parsed = JSON.parse(row.scopes_json);
    if (Array.isArray(parsed)) scopes = parsed as Scope[];
  } catch {
    scopes = [];
  }
  return { type: 'token', id: row.id, tenantId: row.tenant_id, scopes };
}

async function resolveActor(
  db: Database,
  authorization: string | undefined,
  cookieToken: string | undefined,
  now: Date,
): Promise<{ actor: Actor | null; sessionHash: string | null }> {
  if (authorization?.startsWith('Bearer ')) {
    const token = authorization.slice('Bearer '.length).trim();
    if (token) return { actor: await loadTokenActor(db, token, now), sessionHash: null };
  }
  if (cookieToken) {
    const loaded = await loadSessionActor(db, cookieToken, now);
    if (loaded) return { actor: loaded.actor, sessionHash: sha256Hex(cookieToken) };
  }
  return { actor: null, sessionHash: null };
}

export function createApp(deps: AppDependencies): Hono {
  const encryption: Encryption = createEncryption(deps.encryptionKey);
  const now = () => (deps.now ? deps.now() : new Date());
  const db = deps.db;
  const demo = resolveDemoRuntime(deps.demo);
  const app = new Hono<{ Variables: AppVariables }>();
  const registry = new ActionRegistry();
  registerConnectorActions(registry);
  registerLinkActions(registry);
  registerTokenActions(registry);
  registerRulesetActions(registry);
  registerRuleActions(registry);
  registerBlocklistActions(registry);
  registerWorkbenchActions(registry);
  registerReleaseActions(registry);
  registerGateActions(registry);
  registerCaseLoopActions(registry);
  registerTenantActions(registry);
  registerAiActions(registry);
  registerAutopilotActions(registry);

  const setSessionCookie = (c: Context, token: string, ttlMs?: number) => {
    setCookie(c, COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure: deps.secureCookies ?? false,
      maxAge: Math.floor((ttlMs ?? deps.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000) / 1000),
    });
  };

  const issueSession = async (
    tenantId: string,
    userId: string,
    membershipId: string,
    ttlMs?: number,
  ) => {
    const token = randomToken('rps');
    const issuedAt = now();
    const expiresAt = new Date(
      issuedAt.getTime() + (ttlMs ?? deps.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000),
    );
    await db.run(
      `insert into sessions (id, tenant_id, user_id, membership_id, token_hash, expires_at, created_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
      [
        randomId('ses'),
        tenantId,
        userId,
        membershipId,
        sha256Hex(token),
        expiresAt.toISOString(),
        issuedAt.toISOString(),
      ],
    );
    return token;
  };

  const authActor = async (c: Context): Promise<Actor> => {
    const authHeader = c.req.header('authorization');
    const cookieToken = getCookie(c, COOKIE_NAME);
    const { actor } = await resolveActor(db, authHeader, cookieToken, now());
    if (!actor) throw new AppError('unauthorized', 401, 'Authentication required');
    return actor;
  };

  app.get('/api/health', (c) => c.json({ data: { status: 'ok' } }));

  const demoRoleSchema = z.object({ role: z.enum(DEMO_ROLES) });

  app.get('/api/demo/status', async (c) => {
    if (!demo) return c.json({ data: { enabled: false } });
    await ensureDemoSeed({ db, now: now(), encryption, demo });
    return c.json({ data: await demoStatus(db, demo) });
  });

  app.post('/api/demo/session', async (c) => {
    if (!demo) throw new AppError('not_found', 404, 'Demo mode is not enabled');
    const input = parseInput(demoRoleSchema, await readJson(c));
    await ensureDemoSeed({ db, now: now(), encryption, demo });
    const email = input.role === 'tenant_admin' ? DEMO_OWNER_EMAIL : DEMO_APPROVER_EMAIL;
    const tenant = await db.get<{ id: string; slug: string; name: string }>(
      'select id, slug, name from tenants where slug = ?',
      [demo.tenantSlug],
    );
    const user = await db.get<{ id: string; email: string; display_name: string }>(
      'select id, email, display_name from users where email = ?',
      [email],
    );
    const membership = tenant && user
      ? await db.get<{ id: string; role: Role }>(
          'select id, role from memberships where tenant_id = ? and user_id = ?',
          [tenant.id, user.id],
        )
      : undefined;
    if (!tenant || !user || !membership || membership.role !== input.role) {
      throw new AppError('internal_error', 500, 'Demo account is not seeded');
    }
    const token = await issueSession(tenant.id, user.id, membership.id, demo.sessionTtlMs);
    setSessionCookie(c, token, demo.sessionTtlMs);
    await appendAudit(db, {
      tenantId: tenant.id,
      actorType: 'user',
      actorId: user.id,
      action: 'demo.session',
      targetType: 'user',
      targetId: user.id,
      detail: { role: input.role },
      now: now(),
    });
    return c.json({
      data: {
        role: input.role,
        user: { id: user.id, email: user.email, display_name: user.display_name },
        tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
        redirect_url: '/workbench',
        expires_in_seconds: Math.floor(demo.sessionTtlMs / 1000),
      },
    });
  });

  app.post('/api/auth/setup', async (c) => {
    const input = parseInput(setupSchema, await readJson(c));
    const slug = input.tenant_slug.toLowerCase();
    const email = input.email.toLowerCase();
    const existingTenant = await db.get<{ id: string }>('select id from tenants where slug = ?', [
      slug,
    ]);
    if (existingTenant) throw new AppError('tenant_exists', 409, 'Tenant slug is already in use');
    const existingUser = await db.get<{ id: string }>('select id from users where email = ?', [
      email,
    ]);
    if (existingUser) throw new AppError('email_taken', 409, 'Email is already registered');

    const at = now().toISOString();
    const tenantId = randomId('ten');
    const userId = randomId('usr');
    const membershipId = randomId('mem');
    await db.run(
      `insert into tenants (id, slug, name, settings_json, next_blocklist_seq, created_at)
       values (?, ?, ?, ?, 0, ?)`,
      [
        tenantId,
        slug,
        input.tenant_name,
        JSON.stringify({
          require_qj_gate_for_production: false,
          require_two_person_approval: true,
        }),
        at,
      ],
    );
    await db.run(
      'insert into users (id, email, password_hash, display_name, created_at) values (?, ?, ?, ?, ?)',
      [
        userId,
        email,
        await hashPassword(input.password),
        input.display_name ?? input.email.split('@')[0],
        at,
      ],
    );
    await db.run(
      'insert into memberships (id, tenant_id, user_id, role, created_at) values (?, ?, ?, ?, ?)',
      [membershipId, tenantId, userId, 'tenant_admin', at],
    );
    await appendAudit(db, {
      tenantId,
      actorType: 'user',
      actorId: userId,
      action: 'auth.setup',
      targetType: 'tenant',
      targetId: tenantId,
      detail: { tenant_slug: slug, email },
      now: now(),
    });
    const token = await issueSession(tenantId, userId, membershipId);
    setSessionCookie(c, token);
    return c.json(
      {
        data: {
          user: {
            id: userId,
            email,
            display_name: input.display_name ?? input.email.split('@')[0],
          },
          tenant: { id: tenantId, slug, name: input.tenant_name },
          role: 'tenant_admin',
        },
      },
      201,
    );
  });

  app.post('/api/auth/register', async (c) => {
    const input = parseInput(registerSchema, await readJson(c));
    const slug = input.tenant_slug.toLowerCase();
    const email = input.email.toLowerCase();
    const tenant = await db.get<TenantRow>('select * from tenants where slug = ?', [slug]);
    if (!tenant) throw new AppError('not_found', 404, 'Tenant not found');
    const existingUser = await db.get<{ id: string }>('select id from users where email = ?', [
      email,
    ]);
    if (existingUser) throw new AppError('email_taken', 409, 'Email is already registered');

    const at = now().toISOString();
    const userId = randomId('usr');
    const membershipId = randomId('mem');
    const displayName = input.display_name ?? input.email.split('@')[0];
    await db.run(
      'insert into users (id, email, password_hash, display_name, created_at) values (?, ?, ?, ?, ?)',
      [userId, email, await hashPassword(input.password), displayName, at],
    );
    await db.run(
      'insert into memberships (id, tenant_id, user_id, role, created_at) values (?, ?, ?, ?, ?)',
      [membershipId, tenant.id, userId, 'viewer', at],
    );
    await appendAudit(db, {
      tenantId: tenant.id,
      actorType: 'user',
      actorId: userId,
      action: 'auth.register',
      targetType: 'user',
      targetId: userId,
      detail: { email, role: 'viewer' },
      now: now(),
    });
    return c.json(
      {
        data: {
          user: { id: userId, email, display_name: displayName },
          tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
          role: 'viewer',
        },
      },
      201,
    );
  });

  app.post('/api/auth/login', async (c) => {
    const input = parseInput(loginSchema, await readJson(c));
    const slug = input.tenant_slug.toLowerCase();
    const email = input.email.toLowerCase();
    const tenant = await db.get<TenantRow>('select * from tenants where slug = ?', [slug]);
    const user = await db.get<UserRow>('select * from users where email = ?', [email]);
    const membership = tenant
      ? await db.get<{ id: string; role: Role }>(
          'select id, role from memberships where tenant_id = ? and user_id = ?',
          [tenant.id, user?.id ?? ''],
        )
      : undefined;
    const passwordOk = user ? await verifyPassword(input.password, user.password_hash) : false;
    if (!tenant || !user || !membership || !passwordOk) {
      await appendAudit(db, {
        tenantId: tenant?.id ?? 'unknown',
        actorType: 'system',
        actorId: 'anonymous',
        action: 'auth.login_failed',
        targetType: 'user',
        detail: { email, tenant_slug: slug },
        now: now(),
      });
      throw new AppError('invalid_credentials', 401, 'Invalid credentials');
    }

    const token = await issueSession(tenant.id, user.id, membership.id);
    setSessionCookie(c, token);
    await appendAudit(db, {
      tenantId: tenant.id,
      actorType: 'user',
      actorId: user.id,
      action: 'auth.login',
      targetType: 'user',
      targetId: user.id,
      detail: { email },
      now: now(),
    });
    return c.json({
      data: {
        user: { id: user.id, email: user.email, display_name: user.display_name },
        tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
        role: membership.role,
      },
    });
  });

  app.post('/api/auth/logout', async (c) => {
    const authHeader = c.req.header('authorization');
    const cookieToken = getCookie(c, COOKIE_NAME);
    const { actor, sessionHash } = await resolveActor(db, authHeader, cookieToken, now());
    if (sessionHash) {
      await db.run('delete from sessions where token_hash = ?', [sessionHash]);
    }
    if (actor && actor.type === 'user') {
      await appendAudit(db, {
        tenantId: actor.tenantId,
        actorType: 'user',
        actorId: actor.id,
        action: 'auth.logout',
        targetType: 'user',
        targetId: actor.id,
        now: now(),
      });
    }
    deleteCookie(c, COOKIE_NAME, { path: '/' });
    return c.json({ data: { ok: true } });
  });

  app.get('/api/auth/me', async (c) => {
    const actor = await authActor(c);
    if (actor.type === 'token') {
      const tenant = await db.get<TenantRow>('select * from tenants where id = ?', [
        actor.tenantId,
      ]);
      return c.json({
        data: {
          actor: {
            type: 'token',
            id: actor.id,
            tenant_id: actor.tenantId,
            scopes: actor.scopes ?? [],
          },
          user: null,
          tenant: tenant ? { id: tenant.id, slug: tenant.slug, name: tenant.name } : null,
          role: null,
        },
      });
    }
    const session = await db.get<SessionRow>(
      `select s.id, s.tenant_id, s.user_id, s.membership_id, s.expires_at,
              m.role, t.slug as tenant_slug, t.name as tenant_name,
              u.email, u.display_name
         from sessions s
         join memberships m on m.id = s.membership_id
         join tenants t on t.id = s.tenant_id
         join users u on u.id = s.user_id
        where s.token_hash = ?`,
      [sha256Hex(getCookie(c, COOKIE_NAME) ?? '')],
    );
    return c.json({
      data: {
        actor: { type: 'user', id: actor.id, role: actor.role, scopes: [] },
        user: session
          ? { id: session.user_id, email: session.email, display_name: session.display_name }
          : { id: actor.id, email: null, display_name: null },
        tenant: session
          ? { id: session.tenant_id, slug: session.tenant_slug, name: session.tenant_name }
          : { id: actor.tenantId, slug: null, name: null },
        role: actor.role,
      },
    });
  });

  const deliveryActor = async (c: Context): Promise<Actor> => {
    const { actor } = await resolveActor(
      db,
      c.req.header('authorization'),
      getCookie(c, COOKIE_NAME),
      now(),
    );
    if (!actor) throw new AppError('unauthorized', 401, 'Authentication required');
    if (actor.type !== 'token') {
      throw new AppError('forbidden_scope', 403, 'Delivery API requires a scoped API token');
    }
    if (!(actor.scopes ?? []).includes('delivery:read')) {
      throw new AppError('forbidden_scope', 403, 'Token scope does not permit this action');
    }
    return actor;
  };

  const deliveryHeaders = (etag: string, maxAge: number, immutable = false) => ({
    ETag: etag,
    Vary: 'Authorization',
    'Cache-Control': `private, max-age=${maxAge}${immutable ? ', immutable' : ''}`,
  });

  const deliveryEtag = (value: string) => `"${sha256Hex(value)}"`;

  const parseEnvelope = (row: ReleaseRow): Record<string, unknown> => {
    let compiled: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.compiled_payload_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        compiled = parsed as Record<string, unknown>;
      }
    } catch {
      compiled = {};
    }
    return { ...compiled, status: row.status };
  };

  const activeReleaseFor = async (rulesetId: string, tenantId: string) => {
    const ruleset = await db.get<{ id: string; active_ruleset_version: string | null }>(
      'select id, active_ruleset_version from rule_sets where id = ? and tenant_id = ?',
      [rulesetId, tenantId],
    );
    if (!ruleset?.active_ruleset_version) return null;
    const row = await db.get<ReleaseRow>(
      'select * from ruleset_releases where tenant_id = ? and ruleset_version = ?',
      [tenantId, ruleset.active_ruleset_version],
    );
    return row && row.status === 'active' ? row : null;
  };

  const webhookRuntime = () => ({
    db,
    now: now(),
    encryption,
    fetchImpl: deps.fetchImpl,
    ai: deps.ai,
    demo: demo?.enabled,
    publicBaseUrl: deps.publicBaseUrl,
  });

  app.post('/v1/webhooks/trafficlab', async (c) => {
    const raw = await c.req.text();
    const result = await processTrafficLabWebhook(
      webhookRuntime(),
      (name) => c.req.header(name),
      raw,
    );
    return c.json(result.body, result.status as ContentfulStatusCode);
  });

  app.post('/v1/webhooks/queryjudge', async (c) => {
    const raw = await c.req.text();
    const result = await processQueryJudgeWebhook(
      webhookRuntime(),
      (name) => c.req.header(name),
      raw,
    );
    return c.json(result.body, result.status as ContentfulStatusCode);
  });

  app.post('/v1/webhooks/caseloop', async (c) => {
    const raw = await c.req.text();
    const result = await processCaseLoopWebhook(
      webhookRuntime(),
      (name) => c.req.header(name),
      raw,
    );
    // CONTRACTS §3.3 direction C freezes a top-level `{ ok, cluster_id, draft_task_id }` body.
    return c.json(result.body.data ?? result.body, result.status as ContentfulStatusCode);
  });

  app.get('/v1/delivery/rulesets/active', async (c) => {
    const actor = await deliveryActor(c);
    const rulesetId = c.req.query('ruleset_id');
    const rulesetSlug = c.req.query('ruleset_slug');
    if (!rulesetId && !rulesetSlug) {
      throw new AppError('invalid_params', 400, 'ruleset_id or ruleset_slug is required');
    }
    const ruleset = await db.get<{ id: string }>(
      rulesetId
        ? 'select id from rule_sets where id = ? and tenant_id = ?'
        : 'select id from rule_sets where slug = ? and tenant_id = ?',
      [rulesetId ?? rulesetSlug, actor.tenantId],
    );
    const release = ruleset ? await activeReleaseFor(ruleset.id, actor.tenantId) : null;
    if (!release) {
      throw new AppError('no_active_release', 404, 'No active release for this Rule Set');
    }
    const envelope = parseEnvelope(release);
    const etag = deliveryEtag(`${release.ruleset_version}:${release.compiled_payload_json}`);
    const headers = deliveryHeaders(etag, 60);
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, headers);
    }
    return c.json(envelope, 200, headers);
  });

  app.get('/v1/delivery/rulesets', async (c) => {
    const actor = await deliveryActor(c);
    const rawStatus = c.req.query('status');
    const requested = rawStatus
      ? rawStatus
          .split(',')
          .map((status) => status.trim())
          .filter(Boolean)
      : ['published_experiment', 'active'];
    const allowed = new Set(['published_experiment', 'active']);
    if (requested.length === 0 || requested.some((status) => !allowed.has(status))) {
      throw new AppError('invalid_params', 400, 'status must be published_experiment or active', {
        fieldErrors: { status: ['Allowed: published_experiment, active'] },
      });
    }
    const placeholders = requested.map(() => '?').join(', ');
    const rows = await db.all<ReleaseRow & { ruleset_slug: string }>(
      `select r.*, s.slug as ruleset_slug
         from ruleset_releases r
         join rule_sets s on s.id = r.ruleset_id and s.tenant_id = r.tenant_id
        where r.tenant_id = ? and r.status in (${placeholders})
        order by r.created_at desc, r.seq desc`,
      [actor.tenantId, ...requested],
    );
    const items = rows.map((row) => ({
      ruleset_id: row.ruleset_id,
      ruleset_slug: row.ruleset_slug,
      ruleset_version: row.ruleset_version,
      status: row.status,
      created_at: row.created_at,
    }));
    const etag = deliveryEtag(JSON.stringify(items));
    const headers = deliveryHeaders(etag, 60);
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, headers);
    }
    return c.json({ items }, 200, headers);
  });

  app.get('/v1/delivery/rulesets/:ruleset_version', async (c) => {
    const actor = await deliveryActor(c);
    const rulesetVersion = c.req.param('ruleset_version');
    const release = await db.get<ReleaseRow>(
      'select * from ruleset_releases where tenant_id = ? and ruleset_version = ?',
      [actor.tenantId, rulesetVersion],
    );
    if (
      !release ||
      (release.status !== 'active' && release.status !== 'published_experiment')
    ) {
      throw new AppError('release_not_found', 404, 'Ruleset release not found');
    }
    const envelope = parseEnvelope(release);
    const etag = deliveryEtag(`${release.ruleset_version}:${release.compiled_payload_json}`);
    const headers = deliveryHeaders(etag, 31536000, true);
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, headers);
    }
    return c.json(envelope, 200, headers);
  });

  app.get('/v1/delivery/blocklist/active', async (c) => {
    const actor = await deliveryActor(c);
    const envelope = await getActiveBlocklistEnvelope(db, actor.tenantId, now());
    const etag = deliveryEtag(JSON.stringify(envelope));
    const headers = deliveryHeaders(etag, 5);
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, headers);
    }
    return c.json(envelope, 200, headers);
  });

  app.post('/api/actions/:name', async (c) => {
    const actor = await authActor(c);
    const name = c.req.param('name');
    const input = await readJson(c);
    const result = await registry.dispatch(name, actor, input, {
      db,
      now: now(),
      encryption,
      fetchImpl: deps.fetchImpl,
      publicBaseUrl: deps.publicBaseUrl ?? 'http://localhost:8787',
      ai: deps.ai,
      demo,
    });
    const status = name.endsWith('.create') ? 201 : 200;
    return c.json({ data: result }, status as ContentfulStatusCode);
  });

  app.notFound((c) =>
    c.json(
      { error: { code: 'not_found', message: `Route not found: ${c.req.method} ${c.req.path}` } },
      404,
    ),
  );

  app.onError((error, c) => {
    if (process.env.RULEPILOT_DEBUG === '1' && !isAppError(error)) {
      console.error('RulePilot request failed:', error);
    }
    if (isAppError(error)) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {}),
          },
        },
        error.status as ContentfulStatusCode,
      );
    }
    return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500);
  });

  return app as unknown as Hono;
}
