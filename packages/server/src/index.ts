import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { serve } from '@hono/node-server';
import {
  createApp,
  createSqliteDatabase,
  runMigrations,
  type AiProviderName,
  type AiRuntimeConfig,
} from '@rulepilot/core';
import type { Hono } from 'hono';

export interface ServerOptions {
  dbPath?: string;
  encryptionKey?: string;
  fetchImpl?: typeof fetch;
  port?: number;
  publicBaseUrl?: string;
  ai?: AiRuntimeConfig;
}

function envAiConfig(fetchImpl?: typeof fetch): AiRuntimeConfig | undefined {
  const baseUrl = process.env.RULEPILOT_AI_BASE_URL;
  const apiKey = process.env.RULEPILOT_AI_API_KEY;
  const rawProvider = process.env.RULEPILOT_AI_PROVIDER;
  const provider =
    rawProvider === 'workers_ai' || rawProvider === 'openai_compatible'
      ? (rawProvider as AiProviderName)
      : undefined;
  if (!baseUrl && !apiKey) return undefined;
  return {
    provider,
    baseUrl,
    apiKey,
    model: process.env.RULEPILOT_AI_MODEL,
    fetchImpl,
  };
}

export interface ServerHandle {
  app: Hono;
  close: () => void;
}

export async function createServerApp(options: ServerOptions = {}): Promise<ServerHandle> {
  const dbPath = options.dbPath ?? process.env.RULEPILOT_DB_PATH ?? './data/rulepilot.db';
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const raw = new Database(dbPath);
  const handle = createSqliteDatabase(raw);
  await runMigrations(handle.db);
  const app = createApp({
    db: handle.db,
    encryptionKey: options.encryptionKey ?? process.env.RULEPILOT_ENCRYPTION_KEY ?? '',
    fetchImpl: options.fetchImpl,
    publicBaseUrl: options.publicBaseUrl ?? process.env.RULEPILOT_PUBLIC_BASE_URL,
    ai: options.ai ?? envAiConfig(options.fetchImpl),
  });
  return { app, close: () => handle.close() };
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 8787);
  const handle = await createServerApp({ port });
  serve({ fetch: handle.app.fetch, port });
  console.log(`RulePilot server listening on http://localhost:${port}`);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    console.error(`RulePilot server failed to start: ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
