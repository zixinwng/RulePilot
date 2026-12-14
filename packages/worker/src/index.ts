import {
  createApp,
  createD1Database,
  runMigrations,
  type AiProviderName,
  type AiRuntimeConfig,
  type D1Like,
  type Database,
  type DemoConfig,
  type WorkersAiBinding,
} from '@rulepilot/core';

export interface WorkerEnv {
  DB: D1Like;
  RULEPILOT_ENCRYPTION_KEY: string;
  AI?: WorkersAiBinding;
  RULEPILOT_AI_PROVIDER?: string;
  RULEPILOT_AI_MODEL?: string;
  RULEPILOT_AI_BASE_URL?: string;
  RULEPILOT_AI_API_KEY?: string;
  RULEPILOT_DEMO_MODE?: string;
  RULEPILOT_DEMO_TENANT_SLUG?: string;
  RULEPILOT_DEMO_SEED_VERSION?: string;
  RULEPILOT_PUBLIC_BASE_URL?: string;
}

export function workerAiConfig(env: WorkerEnv): AiRuntimeConfig | undefined {
  const provider =
    env.RULEPILOT_AI_PROVIDER === 'workers_ai' ||
    env.RULEPILOT_AI_PROVIDER === 'openai_compatible'
      ? (env.RULEPILOT_AI_PROVIDER as AiProviderName)
      : undefined;
  if (!provider && !env.AI && !env.RULEPILOT_AI_BASE_URL) return undefined;
  return {
    provider,
    model: env.RULEPILOT_AI_MODEL,
    baseUrl: env.RULEPILOT_AI_BASE_URL,
    apiKey: env.RULEPILOT_AI_API_KEY,
    binding: env.AI,
    fetchImpl: fetch,
  };
}

export function workerDemoConfig(env: WorkerEnv): DemoConfig | undefined {
  if (env.RULEPILOT_DEMO_MODE !== 'true' && env.RULEPILOT_DEMO_MODE !== '1') return undefined;
  return {
    enabled: true,
    tenantSlug: env.RULEPILOT_DEMO_TENANT_SLUG ?? 'demo',
    seedVersion: env.RULEPILOT_DEMO_SEED_VERSION,
    sessionTtlMs: 2 * 60 * 60 * 1000,
  };
}

const migrations = new WeakMap<object, Promise<void>>();

async function ensureMigrated(d1: D1Like, db: Database): Promise<void> {
  const existing = migrations.get(d1 as object);
  if (existing) return existing;
  const pending = runMigrations(db);
  migrations.set(d1 as object, pending);
  return pending;
}

export async function createWorkerApp(env: WorkerEnv) {
  const db = createD1Database(env.DB);
  await ensureMigrated(env.DB, db);
  return createApp({
    db,
    encryptionKey: env.RULEPILOT_ENCRYPTION_KEY,
    ai: workerAiConfig(env),
    demo: workerDemoConfig(env),
    publicBaseUrl: env.RULEPILOT_PUBLIC_BASE_URL,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const app = await createWorkerApp(env);
    return app.fetch(request);
  },
};
