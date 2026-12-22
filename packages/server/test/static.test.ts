import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/index.js';

const KEY = Buffer.alloc(32, 9).toString('base64');

const tempDirs: string[] = [];

function fixtureStaticDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rulepilot-static-'));
  tempDirs.push(dir);
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><div id="app"></div></body></html>');
  writeFileSync(path.join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log("rulepilot");');
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('node server static hosting', () => {
  it('serves built web assets, SPA fallback routes, and keeps API routes intact', async () => {
    const staticDir = fixtureStaticDir();
    const server = await createServerApp({ dbPath: ':memory:', encryptionKey: KEY, staticDir });

    const root = await server.app.request('/');
    expect(root.status).toBe(200);
    expect(root.headers.get('content-type')).toContain('text/html');
    expect(await root.text()).toContain('id="app"');

    const spaRoute = await server.app.request('/workbench');
    expect(spaRoute.status).toBe(200);
    expect(spaRoute.headers.get('content-type')).toContain('text/html');
    expect(spaRoute.headers.get('cache-control')).toContain('no-cache');

    const asset = await server.app.request('/assets/app-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(asset.headers.get('cache-control')).toContain('immutable');

    const icon = await server.app.request('/favicon.svg');
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toContain('image/svg+xml');

    const missingAsset = await server.app.request('/assets/missing.js');
    expect(missingAsset.status).toBe(404);

    const health = await server.app.request('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('content-type')).toContain('application/json');

    server.close();
  });

  it('does not serve files outside the configured static directory', async () => {
    const staticDir = fixtureStaticDir();
    writeFileSync(path.join(path.dirname(staticDir), 'rulepilot-secret.txt'), 'TOP_SECRET_PAYLOAD');
    const server = await createServerApp({ dbPath: ':memory:', encryptionKey: KEY, staticDir });

    const traversal = await server.app.request('/..%2Frulepilot-secret.txt');
    expect(traversal.status).not.toBe(200);
    expect(await traversal.text()).not.toContain('TOP_SECRET_PAYLOAD');

    server.close();
  });
});
