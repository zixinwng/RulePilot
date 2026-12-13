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
import { appendAudit } from './actions/audit.js';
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
  const app = new Hono<{ Variables: AppVariables }>();
  const registry = new ActionRegistry();
  registerConnectorActions(registry);
  registerLinkActions(registry);
  registerTokenActions(registry);
  registerRulesetActions(registry);
  registerRuleActions(registry);
  registerBlocklistActions(registry);
  registerWorkbenchActions(registry);

  const setSessionCookie = (c: Context, token: string) => {
    setCookie(c, COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure: deps.secureCookies ?? false,
      maxAge: Math.floor((deps.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000) / 1000),
    });
  };

  const issueSession = async (tenantId: string, userId: string, membershipId: string) => {
    const token = randomToken('rps');
    const issuedAt = now();
    const expiresAt = new Date(issuedAt.getTime() + (deps.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000));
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

  app.post('/api/actions/:name', async (c) => {
    const actor = await authActor(c);
    const name = c.req.param('name');
    const input = await readJson(c);
    const result = await registry.dispatch(name, actor, input, {
      db,
      now: now(),
      encryption,
      fetchImpl: deps.fetchImpl,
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
