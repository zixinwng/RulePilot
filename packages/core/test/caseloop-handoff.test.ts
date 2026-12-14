import { describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../src/ai/provider.js';
import { searchlabSignature } from '../src/signing.js';
import { createTestContext, readData, readError } from './helpers.js';

const CASELOOP = 'https://caseloop.test';
const SECRET = 'caseloop-secret';

const handoff = {
  event: 'cluster.handoff',
  cluster_id: 'clu_01',
  title: '品牌英文缩写与中文型号未互通导致召回不足',
  root_cause_category: 'synonym',
  root_cause_summary: '用户搜 iphone16pro 时主词未扩展至苹果16 Pro',
  recommendation: '为 iphone16pro 与 苹果16 pro 建立双向同义词扩展',
  affected_pv: 1820,
  case_count: 14,
  representative_queries: [
    {
      case_id: 'cas_01',
      query: 'iphone16pro',
      query_hash: 'hash-01',
      affected_pv: 620,
      symptom_tags: ['category_mismatch'],
    },
  ],
  triggered_by: 'usr_01',
};

function providerWith(): AiProvider {
  return {
    name: 'workers_ai',
    model: 'stub-model',
    async generateStructured<T>(request: { schema: { parse: (value: unknown) => T } }) {
      return {
        data: request.schema.parse({
          rules: [
            {
              type: 'synonym',
              confidence: 0.88,
              reason: '为 iphone16pro 与 苹果16 pro 建立双向同义词扩展。',
              match: { mode: 'exact', pattern: 'iphone16pro' },
              priority: 100,
              payload: { direction: 'two_way', terms: ['iphone16pro', '苹果16 pro'] },
              source_case_id: 'cas_01',
            },
          ],
        }),
        latencyMs: 4,
      };
    },
  };
}

async function configure(ctx: Awaited<ReturnType<typeof createTestContext>>) {
  const response = await ctx.action('link.create', {
    type: 'caseloop',
    name: 'CaseLoop',
    endpoint: CASELOOP,
    token: SECRET,
  });
  expect(response.status).toBe(201);
}

async function postHandoff(
  ctx: Awaited<ReturnType<typeof createTestContext>>,
  body: Record<string, unknown> = handoff,
  options: { signature?: string; deliveryId?: string; event?: string } = {},
) {
  const raw = JSON.stringify(body);
  return ctx.app.request('/v1/webhooks/caseloop', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-caseloop-signature': options.signature ?? searchlabSignature(SECRET, raw),
      'x-caseloop-delivery-id': options.deliveryId ?? 'cl-delivery-1',
      'x-caseloop-event': options.event ?? 'cluster.handoff',
    },
    body: raw,
  });
}

describe('CaseLoop cluster.handoff webhook', () => {
  it('drafts AI rules when a provider is configured', async () => {
    const clusterCalls: string[] = [];
    const ctx = await createTestContext({
      ai: { providerImpl: providerWith() },
      fetchImpl: vi.fn(async (url: string | URL | Request) => {
        clusterCalls.push(String(url));
        return new Response(
          JSON.stringify({
            data: {
              cluster_id: 'clu_01',
              title: handoff.title,
              root_cause_category: 'synonym',
              root_cause_summary: handoff.root_cause_summary,
              representative_queries: handoff.representative_queries,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    });
    await configure(ctx);
    const response = await postHandoff(ctx);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      cluster_id: string;
      draft_task_id: string;
      redirect_url: string;
      warning?: string;
    };
    expect(body).toMatchObject({ ok: true, cluster_id: 'clu_01' });
    expect(body.draft_task_id).toMatch(/^ais_/);
    expect(body.redirect_url).toContain('/workbench?cluster_id=clu_01');
    expect(body.warning).toBeUndefined();
    expect(clusterCalls).toHaveLength(0);

    const row = await ctx.db.get<{ status: string; provider: string; source_cluster_id: string }>(
      'select status, provider, source_cluster_id from ai_suggestions where id = ?',
      [body.draft_task_id],
    );
    expect(row).toMatchObject({
      status: 'ready',
      provider: 'workers_ai',
      source_cluster_id: 'clu_01',
    });
    ctx.close();
  });

  it('falls back to a pending recommendation task when AI is not configured', async () => {
    const ctx = await createTestContext();
    await configure(ctx);
    const body = (await (await postHandoff(ctx)).json()) as {
      ok: boolean;
      draft_task_id: string;
      warning: string;
    };
    expect(body.ok).toBe(true);
    expect(body.warning).toBe('ai_not_configured');
    const row = await ctx.db.get<{ status: string; provider: string; warnings_json: string }>(
      'select status, provider, warnings_json from ai_suggestions where id = ?',
      [body.draft_task_id],
    );
    expect(row).toMatchObject({ status: 'draft', provider: 'none' });
    expect(JSON.parse(row!.warnings_json)).toContain('ai_not_configured');
    ctx.close();
  });

  it('deduplicates delivery ids and rejects invalid signatures or events', async () => {
    const ctx = await createTestContext();
    await configure(ctx);
    const first = await postHandoff(ctx);
    expect(first.status).toBe(200);
    const duplicate = await postHandoff(ctx);
    expect(duplicate.status).toBe(200);
    expect(((await duplicate.json()) as { duplicate: boolean }).duplicate).toBe(true);
    const suggestions = await ctx.db.all<{ id: string }>('select id from ai_suggestions');
    expect(suggestions).toHaveLength(1);

    const invalid = await postHandoff(ctx, handoff, {
      signature: 'sha256=deadbeef',
      deliveryId: 'cl-bad',
    });
    expect(invalid.status).toBe(401);
    expect((await readError(invalid)).code).toBe('invalid_signature');

    const wrongEvent = await postHandoff(ctx, handoff, {
      deliveryId: 'cl-wrong-event',
      event: 'cluster.updated',
    });
    expect(wrongEvent.status).toBe(400);
    ctx.close();
  });
});
