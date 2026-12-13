import { describe, expect, it } from 'vitest';
import { createServerApp } from '../src/index.js';

const KEY = Buffer.alloc(32, 9).toString('base64');

describe('node server host', () => {
  it('boots better-sqlite3, migrates, and serves auth', async () => {
    const server = await createServerApp({ dbPath: ':memory:', encryptionKey: KEY });
    const setup = await server.app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenant_name: 'Acme',
        tenant_slug: 'acme',
        email: 'admin@acme.test',
        password: 'correct-horse-battery',
      }),
    });
    expect(setup.status).toBe(201);
    const health = await server.app.request('/api/health');
    expect(health.status).toBe(200);
    server.close();
  });

  it('fails fast without a valid encryption key', async () => {
    await expect(createServerApp({ dbPath: ':memory:', encryptionKey: '' })).rejects.toThrow(
      /RULEPILOT_ENCRYPTION_KEY/,
    );
  });
});
