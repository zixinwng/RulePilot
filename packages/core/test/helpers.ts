import Database from 'better-sqlite3';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { createSqliteDatabase, type SqliteHandle } from '../src/db/sqlite.js';
import type { Database as Db } from '../src/db/types.js';

export const TEST_KEY = Buffer.alloc(32, 7).toString('base64');

export interface TestContext {
  app: Hono;
  db: Db;
  handle: SqliteHandle;
  cookie: string;
  tenantId: string;
  userId: string;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  action: (name: string, input?: unknown) => Promise<Response>;
  close: () => void;
}

export async function postJson(app: Hono, path: string, body: unknown, cookie?: string) {
  return app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
}

export function readCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) return '';
  return setCookie.split(';')[0] ?? '';
}

export async function createTestContext(
  options: {
    slug?: string;
    email?: string;
    fetchImpl?: typeof fetch;
    key?: string;
    /** Set to null to exercise the real TrafficLab request path. */
    trafficLabExperimentResponse?: unknown | null;
    ai?: import('../src/ai/provider.js').AiRuntimeConfig;
    demo?: import('../src/demo/config.js').DemoConfig;
  } = {},
): Promise<TestContext> {
  const handle = createSqliteDatabase(new Database(':memory:'));
  await runMigrations(handle.db);
  const innerFetch = options.fetchImpl ?? fetch;
  const trafficLabResponse =
    options.trafficLabExperimentResponse === undefined
      ? { experiment_id: 'exp_101' }
      : options.trafficLabExperimentResponse;
  const fetchImpl: typeof fetch =
    trafficLabResponse === null
      ? innerFetch
      : async (input, init) => {
          if (String(input).includes('/v1/experiments')) {
            return new Response(JSON.stringify(trafficLabResponse), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return innerFetch(input, init);
        };
  const app = createApp({
    db: handle.db,
    encryptionKey: options.key ?? TEST_KEY,
    fetchImpl,
    now: () => new Date('2026-12-13T00:00:00.000Z'),
    ai: options.ai,
    demo: options.demo,
  });

  const slug = options.slug ?? 'acme';
  const email = options.email ?? 'admin@acme.test';
  const setup = await postJson(app, '/api/auth/setup', {
    tenant_name: 'Acme',
    tenant_slug: slug,
    email,
    password: 'correct-horse-battery',
    display_name: 'Admin',
  });
  if (setup.status !== 201) {
    throw new Error(`setup failed: ${setup.status} ${await setup.text()}`);
  }
  const setupBody = (await setup.json()) as {
    data: { tenant: { id: string }; user: { id: string } };
  };
  const cookie = readCookie(setup);

  const request = async (path: string, init: RequestInit = {}): Promise<Response> =>
    app.request(path, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        ...(cookie ? { cookie } : {}),
      },
    });

  const action = (name: string, input: unknown = {}) =>
    postJson(app, `/api/actions/${name}`, input, cookie);

  return {
    app,
    db: handle.db,
    handle,
    cookie,
    tenantId: setupBody.data.tenant.id,
    userId: setupBody.data.user.id,
    request,
    action,
    close: () => handle.close(),
  };
}

export async function readData<T>(response: Response): Promise<T> {
  const body = (await response.json()) as { data: T };
  return body.data;
}

export async function readError(
  response: Response,
): Promise<{ code: string; message: string; details?: unknown }> {
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  return body.error;
}

export function cookieHeader(response: Response): string {
  return readCookie(response);
}

export async function loginAs(ctx: TestContext, email: string, role: string): Promise<string> {
  const register = await postJson(ctx.app, '/api/auth/register', {
    tenant_slug: 'acme',
    email,
    password: 'role-password',
    display_name: role,
  });
  if (register.status !== 201) {
    throw new Error(`register failed: ${register.status} ${await register.text()}`);
  }
  await ctx.db.run(
    'update memberships set role = ? where user_id = (select id from users where email = ?)',
    [role, email],
  );
  const login = await postJson(ctx.app, '/api/auth/login', {
    tenant_slug: 'acme',
    email,
    password: 'role-password',
  });
  return readCookie(login);
}

export function actionWith(app: Hono, cookie: string, name: string, input: unknown = {}) {
  return postJson(app, `/api/actions/${name}`, input, cookie);
}
