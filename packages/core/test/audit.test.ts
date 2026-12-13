import { describe, expect, it } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

describe('immutable audit trail', () => {
  it('audits authentication-sensitive actions and connector changes', async () => {
    const ctx = await createTestContext();
    await ctx.action('connector.create', { name: 'Demo', type: 'demo' });
    const listed = await ctx.action('audit.list', { limit: 50 });
    expect(listed.status).toBe(200);
    const data = await readData<{ items: Array<{ action: string; target_type: string; detail: unknown }>; total: number }>(
      listed,
    );
    const actions = data.items.map((item) => item.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.setup', 'connector.create']));
    expect(data.total).toBeGreaterThanOrEqual(2);
    const connectorAudit = data.items.find((item) => item.action === 'connector.create');
    expect(connectorAudit?.target_type).toBe('connector');
    ctx.close();
  });

  it('filters audit records by action, target, actor, and time', async () => {
    const ctx = await createTestContext();
    await ctx.action('connector.create', { name: 'Demo', type: 'demo' });
    await ctx.action('link.create', { type: 'caseloop', name: 'CL', endpoint: 'https://cl.test' });

    const byAction = await readData<{ items: Array<{ action: string }> }>(
      await ctx.action('audit.list', { action: 'connector.create' }),
    );
    expect(byAction.items.every((item) => item.action === 'connector.create')).toBe(true);

    const byTarget = await readData<{ items: Array<{ target_type: string }> }>(
      await ctx.action('audit.list', { target_type: 'link' }),
    );
    expect(byTarget.items.every((item) => item.target_type === 'link')).toBe(true);

    const byActor = await readData<{ items: Array<{ actor_id: string }> }>(
      await ctx.action('audit.list', { actor_id: ctx.userId }),
    );
    expect(byActor.items.length).toBeGreaterThan(0);

    const fromFuture = await readData<{ items: unknown[] }>(
      await ctx.action('audit.list', { from: '2030-01-01T00:00:00.000Z' }),
    );
    expect(fromFuture.items).toHaveLength(0);
    ctx.close();
  });

  it('is append-only at the API and database layers', async () => {
    const ctx = await createTestContext();
    const update = await ctx.action('audit.update', { id: 'aud_1', action: 'tampered' });
    expect(update.status).toBe(404);
    expect((await readError(update)).code).toBe('not_found');

    const row = await ctx.db.get<{ id: string }>('select id from audit_logs limit 1');
    await expect(
      ctx.db.run('update audit_logs set action = ? where id = ?', ['tampered', row!.id]),
    ).rejects.toBeTruthy();
    await expect(ctx.db.run('delete from audit_logs where id = ?', [row!.id])).rejects.toBeTruthy();
    ctx.close();
  });
});
