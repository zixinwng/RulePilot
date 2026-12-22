import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import {
  createApp,
  createSqliteDatabase,
  runMigrations,
  type AiProviderName,
  type AiRuntimeConfig,
} from '@rulepilot/core';

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

export interface ServerOptions {
  dbPath?: string;
  encryptionKey?: string;
  fetchImpl?: typeof fetch;
  port?: number;
  publicBaseUrl?: string;
  ai?: AiRuntimeConfig;
  /** Built web console directory; defaults to RULEPILOT_STATIC_DIR or packages/web/dist. */
  staticDir?: string;
}

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/v1' || pathname.startsWith('/v1/');
}

function staticFileResponse(
  root: string,
  pathname: string,
  method: string,
): Response | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(root, relative);
  const inRoot = candidate === root || candidate.startsWith(`${root}${path.sep}`);
  if (!inRoot) return null;
  const filePath = candidate === root ? path.join(root, 'index.html') : candidate;
  const ext = path.extname(filePath).toLowerCase();
  const hasExtension = ext !== '';
  const tryRead = (target: string, targetExt: string): Response | null => {
    try {
      const body = readFileSync(target);
      const isHtml = targetExt === '.html';
      const isHashedAsset = path.relative(root, target).startsWith(`assets${path.sep}`);
      const cacheControl = isHtml
        ? 'no-cache'
        : isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=300';
      return new Response(method === 'HEAD' ? null : body, {
        status: 200,
        headers: {
          'content-type': CONTENT_TYPES[targetExt] ?? 'application/octet-stream',
          'cache-control': cacheControl,
        },
      });
    } catch {
      return null;
    }
  };
  if (hasExtension) {
    return tryRead(filePath, ext);
  }
  // Unknown extensionless path: let the SPA router handle it.
  return tryRead(path.join(root, 'index.html'), '.html');
}

function withStaticAssets(app: Hono, staticDir: string | undefined): Hono {
  if (!staticDir) return app;
  const root = path.resolve(staticDir);
  const wrapper = new Hono();
  wrapper.all('*', (c) => {
    const pathname = new URL(c.req.url).pathname;
    if ((c.req.method === 'GET' || c.req.method === 'HEAD') && !isApiPath(pathname)) {
      const asset = staticFileResponse(root, pathname, c.req.method);
      if (asset) return asset;
    }
    return app.fetch(c.req.raw);
  });
  return wrapper;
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
  const staticDir = options.staticDir ?? process.env.RULEPILOT_STATIC_DIR ?? DEFAULT_STATIC_DIR;
  const servedApp = withStaticAssets(app, staticDir);
  return { app: servedApp, close: () => handle.close() };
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
