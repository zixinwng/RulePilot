import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ActionRegistry } from '../src/actions/registry.js';
import { AppError } from '../src/errors.js';
import type { Database } from '../src/db/types.js';
import type { Actor } from '../src/auth/types.js';

const db = {} as Database;
const now = new Date('2026-12-13T00:00:00.000Z');
const userActor: Actor = {
  type: 'user',
  id: 'usr_1',
  tenantId: 'ten_1',
  role: 'operator',
};
const tokenActor: Actor = {
  type: 'token',
  id: 'tok_1',
  tenantId: 'ten_1',
  scopes: ['mcp:agent'],
};

function makeRegistry() {
  const registry = new ActionRegistry();
  registry.register({
    name: 'demo.echo',
    roles: ['operator'],
    scopes: ['rules:write'],
    input: z.object({ value: z.string().min(1) }),
    handler: async (input, ctx) => ({ echoed: input.value, tenantId: ctx.tenantId }),
  });
  registry.register({
    name: 'demo.humanOnly',
    roles: ['approver'],
    scopes: ['rules:write'],
    requiresHuman: true,
    input: z.object({}),
    handler: async () => ({ ok: true }),
  });
  return registry;
}

describe('Action registry', () => {
  it('dispatches an action with injected tenant and actor context', async () => {
    const registry = makeRegistry();
    const result = await registry.dispatch('demo.echo', userActor, { value: 'hello' }, { db, now });
    expect(result).toEqual({ echoed: 'hello', tenantId: 'ten_1' });
  });

  it('rejects unknown actions with a structured not_found error', async () => {
    const registry = makeRegistry();
    await expect(registry.dispatch('missing.action', userActor, {}, { db, now })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });

  it('rejects roles that are not allowed', async () => {
    const registry = makeRegistry();
    await expect(
      registry.dispatch('demo.echo', { ...userActor, role: 'viewer' }, { value: 'x' }, { db, now }),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  });

  it('rejects token actors without a matching scope', async () => {
    const registry = makeRegistry();
    await expect(
      registry.dispatch('demo.echo', { ...tokenActor, scopes: ['delivery:read'] }, { value: 'x' }, { db, now }),
    ).rejects.toMatchObject({ code: 'forbidden_scope', status: 403 });
  });

  it('rejects agent tokens from human-only actions', async () => {
    const registry = makeRegistry();
    await expect(
      registry.dispatch('demo.humanOnly', tokenActor, {}, { db, now }),
    ).rejects.toMatchObject({ code: 'production_publish_requires_human', status: 403 });
  });

  it('validates input before the handler runs', async () => {
    const registry = makeRegistry();
    await expect(
      registry.dispatch('demo.echo', userActor, { value: '' }, { db, now }),
    ).rejects.toMatchObject({ code: 'invalid_params', status: 400 });
  });

  it('normalizes handler AppError and unknown failures', async () => {
    const registry = new ActionRegistry();
    registry.register({
      name: 'demo.boom',
      input: z.object({}),
      handler: async () => {
        throw new AppError('conflict', 409, 'nope');
      },
    });
    await expect(registry.dispatch('demo.boom', userActor, {}, { db, now })).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
    });

    registry.register({
      name: 'demo.unknown',
      input: z.object({}),
      handler: async () => {
        throw new Error('secret internals');
      },
    });
    await expect(registry.dispatch('demo.unknown', userActor, {}, { db, now })).rejects.toMatchObject({
      code: 'internal_error',
      status: 500,
    });
  });
});
