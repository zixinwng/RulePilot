import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/ids.js';
import { searchlabSignature } from '../src/signing.js';
import { WEBHOOK_DELIVERY_RETENTION_DAYS } from '../src/webhooks.js';
import { createTestContext, readData } from './helpers.js';

const SECRET = 'trafficlab-secret';

async function configure(ctx: Awaited<ReturnType<typeof createTestContext>>) {
  await ctx.action('link.create', {
    type: 'trafficlab',
    name: 'TrafficLab',
    endpoint: 'https://trafficlab.test',
    token: SECRET,
  });
  const ruleset = await readData<{ id: string }>(
    await ctx.action('ruleset.create', { slug: 'main', name: 'Main' }),
  );
  const release = await readData<{ ruleset_version: string }>(
    await ctx.action('release.create', { ruleset_id: ruleset.id }),
  );
  await ctx.action('release.publish', {
    ruleset_version: release.ruleset_version,
    target: 'trafficlab',
  });
  return release.ruleset_version;
}

describe('webhook delivery records', () => {
  it('retains inbound deliveries with a payload hash and a seven day retention policy', async () => {
    const ctx = await createTestContext();
    const version = await configure(ctx);
    const payload = JSON.stringify({
      event: 'experiment.concluded',
      experiment_id: 'exp_101',
      decision: 'rollout',
      variant_key: 'treatment_a',
      ruleset_version: version,
      human_confirmed: true,
    });
    const response = await ctx.app.request('/v1/webhooks/trafficlab', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-trafficlab-signature': searchlabSignature(SECRET, payload),
        'x-trafficlab-delivery-id': 'tl-1',
        'x-trafficlab-event': 'experiment.concluded',
      },
      body: payload,
    });
    expect(response.status).toBe(200);

    const row = await ctx.db.get<{
      direction: string;
      source: string;
      delivery_id: string;
      event: string;
      payload_sha256: string;
      status: string;
      attempts: number;
      created_at: string;
    }>('select * from webhook_deliveries where delivery_id = ?', ['tl-1']);
    expect(row).toMatchObject({
      direction: 'inbound',
      source: 'trafficlab',
      delivery_id: 'tl-1',
      event: 'experiment.concluded',
      payload_sha256: sha256Hex(payload),
      status: 'processed',
      attempts: 1,
    });
    expect(row?.created_at).toBe('2026-12-13T00:00:00.000Z');
    expect(WEBHOOK_DELIVERY_RETENTION_DAYS).toBe(7);
    ctx.close();
  });

  it('enforces the unique delivery key for inbound and outbound rows', async () => {
    const ctx = await createTestContext();
    const version = await configure(ctx);
    const payload = JSON.stringify({
      event: 'experiment.concluded',
      experiment_id: 'exp_101',
      decision: 'rollout',
      ruleset_version: version,
      human_confirmed: true,
    });
    await ctx.app.request('/v1/webhooks/trafficlab', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-trafficlab-signature': searchlabSignature(SECRET, payload),
        'x-trafficlab-delivery-id': 'tl-dup',
        'x-trafficlab-event': 'experiment.concluded',
      },
      body: payload,
    });
    await expect(
      ctx.db.run(
        `insert into webhook_deliveries
          (id, tenant_id, direction, source, delivery_id, event, payload_sha256, status, attempts, last_error, created_at)
         values ('whd_dup', ?, 'inbound', 'trafficlab', 'tl-dup', 'experiment.concluded', 'hash', 'processed', 1, null, ?)`,
        [ctx.tenantId, '2026-12-13T00:00:00.000Z'],
      ),
    ).rejects.toBeTruthy();
    ctx.close();
  });
});
