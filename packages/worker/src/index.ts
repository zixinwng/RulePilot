import {
  createApp,
  createD1Database,
  runMigrations,
  type D1Like,
  type Database,
} from '@rulepilot/core';

export interface WorkerEnv {
  DB: D1Like;
  RULEPILOT_ENCRYPTION_KEY: string;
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
  return createApp({ db, encryptionKey: env.RULEPILOT_ENCRYPTION_KEY });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const app = await createWorkerApp(env);
    return app.fetch(request);
  },
};
