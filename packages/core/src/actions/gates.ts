import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { AppError, invalidParams } from '../errors.js';
import { findRelease, mapRelease } from '../releases/store.js';

const WRITE_ROLES = ['tenant_admin', 'approver', 'operator'] as const;

interface QueryJudgeLinkRow {
  id: string;
  endpoint: string;
  token_encrypted: string | null;
  config_json: string;
}

const gateMode = z.enum(['fast_llm', 'hybrid_async']);

const itemSchema = z
  .object({
    rank: z.number().int().min(1),
    item_id: z.string().trim().min(1).optional(),
    product_id: z.string().trim().min(1).optional(),
    title: z.string().trim().max(512).optional(),
    category: z.string().trim().max(128).optional(),
    price: z.number().optional(),
  })
  .refine((item) => Boolean(item.item_id ?? item.product_id), {
    message: 'item_id or product_id is required',
  });

const querySchema = z.object({
  query: z.string().trim().min(1).max(512),
  role: z.string().trim().min(1).max(32).default('target'),
  baseline_items: z.array(itemSchema).max(100).optional(),
  candidate_items: z.array(itemSchema).max(100).optional(),
});

const thresholdsSchema = z.object({
  max_ndcg_drop: z.number().min(0).max(1).default(0.01),
  max_single_query_drop: z.number().min(0).max(1).default(0.15),
  max_zero_result_rate_increase: z.number().min(0).max(1).default(0.005),
  min_improved_target_queries_ratio: z.number().min(0).max(1).default(0.5),
});

const submitSchema = z.object({
  ruleset_version: z.string().min(1).max(64),
  mode: gateMode,
  baseline_round_id: z.string().trim().min(1).max(128).optional(),
  idempotency_key: z.string().trim().min(1).max(256).optional(),
  callback_url: z.string().trim().min(1).max(1024).optional(),
  thresholds: thresholdsSchema.optional(),
  queries: z.array(querySchema).min(1).max(500).optional(),
});

const refreshSchema = z.object({ ruleset_version: z.string().min(1).max(64) });

function safeJson(value: string | null | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function mapItem(item: z.infer<typeof itemSchema>) {
  return {
    rank: item.rank,
    product_id: item.item_id ?? item.product_id,
    ...(item.title ? { title: item.title } : {}),
    ...(item.category ? { category: item.category } : {}),
    ...(item.price !== undefined ? { price: item.price } : {}),
  };
}

type QueryInput = {
  query: string;
  role?: string;
  baseline_items?: Array<z.infer<typeof itemSchema>>;
  candidate_items?: Array<z.infer<typeof itemSchema>>;
};

function requireQueries(input: { queries?: QueryInput[] }, preview: unknown) {
  if (input.queries && input.queries.length > 0) {
    return input.queries.map((query) => ({
      query: query.query,
      role: query.role ?? 'target',
      ...(query.baseline_items ? { baseline_items: query.baseline_items.map(mapItem) } : {}),
      ...(query.candidate_items ? { candidate_items: query.candidate_items.map(mapItem) } : {}),
    }));
  }
  const snapshot = preview as { queries?: unknown } | null;
  if (snapshot && Array.isArray(snapshot.queries)) {
    return snapshot.queries;
  }
  throw invalidParams('queries are required to submit a QueryJudge gate', {
    fieldErrors: { queries: ['Provide queries or a release preview_snapshot containing queries'] },
  });
}

async function findQueryJudgeLink(ctx: ActionContext): Promise<QueryJudgeLinkRow> {
  const link = await ctx.db.get<QueryJudgeLinkRow>(
    "select id, endpoint, token_encrypted, config_json from sister_links where tenant_id = ? and type = 'queryjudge' and enabled = 1 limit 1",
    [ctx.tenantId],
  );
  if (!link) {
    throw new AppError('integration_not_configured', 409, 'QueryJudge link is not configured');
  }
  return link;
}

function linkToken(ctx: ActionContext, link: QueryJudgeLinkRow): string {
  if (!link.token_encrypted) return '';
  try {
    return ctx.encryption ? ctx.encryption.decrypt(link.token_encrypted) : '';
  } catch {
    return '';
  }
}

async function callQueryJudge(
  ctx: ActionContext,
  link: QueryJudgeLinkRow,
  path: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  const url = `${link.endpoint.replace(/\/+$/, '')}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await (ctx.fetchImpl ?? fetch)(url, {
      ...init,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${linkToken(ctx, link)}`,
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let body: Record<string, unknown> = {};
    if (text) {
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new AppError('upstream_error', 502, 'QueryJudge returned invalid JSON');
      }
    }
    if (!response.ok) {
      const error = body.error as { code?: string; message?: string } | undefined;
      if (error?.code === 'llm_calibration_required') {
        throw new AppError(
          'llm_calibration_required',
          409,
          error.message ?? 'QueryJudge LLM calibration is required',
        );
      }
      throw new AppError('upstream_error', 502, 'QueryJudge request failed', {
        status: response.status,
        error: error ?? body,
      });
    }
    const data = body.data;
    return (data && typeof data === 'object' ? data : body) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AppError) throw error;
    const name = (error as { name?: string } | undefined)?.name;
    throw new AppError(
      'upstream_error',
      502,
      name === 'AbortError' ? 'QueryJudge request timed out' : 'QueryJudge request failed',
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function registerGateActions(registry: ActionRegistry): void {
  registry.register({
    name: 'release.submitGate',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: submitSchema,
    audit: {
      action: 'release.submitGate',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => {
        const body = result as {
          gate_run_id: string | null;
          gate_mode: string | null;
          gate_verdict: string | null;
        };
        return {
          gate_run_id: body.gate_run_id,
          gate_mode: body.gate_mode,
          gate_verdict: body.gate_verdict,
        };
      },
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      if (ctx.demo?.enabled) {
        const attempts = release.gate_attempts + 1;
        const gateRunId = `gate_demo_${release.ruleset_version}_${attempts}`;
        const result = {
          gate_run_id: gateRunId,
          status: 'completed',
          mode: input.mode,
          verdict: 'pass',
          metrics: { candidate_ndcg: 0.78, baseline_ndcg: 0.71 },
          failed_checks: [],
          regressed_queries: [],
          demo_simulated: true,
        };
        await ctx.db.run(
          `update ruleset_releases
              set gate_run_id = ?, gate_mode = ?, gate_attempts = ?, gate_verdict = ?, gate_result_json = ?
            where tenant_id = ? and ruleset_version = ?`,
          [gateRunId, input.mode, attempts, 'pass', JSON.stringify(result), ctx.tenantId, release.ruleset_version],
        );
        return {
          ...mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version)),
          idempotency_key: `${release.ruleset_version}-gate-${attempts}`,
          demo_simulated: true,
        };
      }
      const link = await findQueryJudgeLink(ctx);
      const config = safeJson(link.config_json);
      const projectId =
        typeof config.gate_project_id === 'string' ? config.gate_project_id.trim() : '';
      if (!projectId) {
        throw new AppError(
          'integration_not_configured',
          409,
          'QueryJudge link is missing gate_project_id',
        );
      }
      const queries = requireQueries(input, safeJson(release.preview_snapshot_json));
      const preview = safeJson(release.preview_snapshot_json);
      const clusterIds = Array.isArray(preview.cluster_ids)
        ? (preview.cluster_ids as string[])
        : null;
      const attempts = release.gate_attempts + 1;
      const idempotencyKey = input.idempotency_key ?? `${release.ruleset_version}-gate-${attempts}`;
      const body = {
        idempotency_key: idempotencyKey,
        source_ref: {
          system: 'rulepilot',
          ruleset_id: release.ruleset_id,
          ruleset_version: release.ruleset_version,
          ...(clusterIds ? { cluster_ids: clusterIds } : {}),
        },
        mode: input.mode,
        ...(input.baseline_round_id ? { baseline_round_id: input.baseline_round_id } : {}),
        thresholds: input.thresholds ?? {
          max_ndcg_drop: 0.01,
          max_single_query_drop: 0.15,
          max_zero_result_rate_increase: 0.005,
          min_improved_target_queries_ratio: 0.5,
        },
        callback_url:
          input.callback_url ??
          `${(ctx.publicBaseUrl ?? 'http://localhost:8787').replace(/\/+$/, '')}/v1/webhooks/queryjudge`,
        queries,
      };
      const result = await callQueryJudge(
        ctx,
        link,
        `/v1/projects/${encodeURIComponent(projectId)}/gates`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      const gateRunId = typeof result.gate_run_id === 'string' ? result.gate_run_id : '';
      if (!gateRunId) {
        throw new AppError('upstream_error', 502, 'QueryJudge did not return gate_run_id');
      }
      const verdict = typeof result.verdict === 'string' ? result.verdict : null;
      await ctx.db.run(
        `update ruleset_releases
            set gate_run_id = ?, gate_mode = ?, gate_attempts = ?, gate_verdict = ?, gate_result_json = ?
          where tenant_id = ? and ruleset_version = ?`,
        [
          gateRunId,
          input.mode,
          attempts,
          verdict,
          JSON.stringify(result),
          ctx.tenantId,
          release.ruleset_version,
        ],
      );
      return {
        ...mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version)),
        idempotency_key: idempotencyKey,
      };
    },
  });

  registry.register({
    name: 'release.refreshGate',
    roles: [...WRITE_ROLES],
    scopes: ['rules:write'],
    input: refreshSchema,
    audit: {
      action: 'release.refreshGate',
      targetType: 'ruleset_release',
      targetId: (result) => (result as { ruleset_version: string }).ruleset_version,
      detail: (result) => ({
        gate_run_id: (result as { gate_run_id: string | null }).gate_run_id,
        gate_verdict: (result as { gate_verdict: string | null }).gate_verdict,
      }),
    },
    async handler(input, ctx) {
      const release = await findRelease(ctx.db, ctx.tenantId, input.ruleset_version);
      if (!release.gate_run_id) {
        throw new AppError('gate_not_submitted', 409, 'This release has no QueryJudge gate');
      }
      if (ctx.demo?.enabled) {
        return {
          ...mapRelease(release),
          demo_simulated: true,
        };
      }
      const link = await findQueryJudgeLink(ctx);
      const result = await callQueryJudge(
        ctx,
        link,
        `/v1/gates/${encodeURIComponent(release.gate_run_id)}`,
        { method: 'GET' },
      );
      const verdict = typeof result.verdict === 'string' ? result.verdict : release.gate_verdict;
      await ctx.db.run(
        `update ruleset_releases set gate_verdict = ?, gate_result_json = ?
          where tenant_id = ? and ruleset_version = ?`,
        [verdict, JSON.stringify(result), ctx.tenantId, release.ruleset_version],
      );
      return mapRelease(await findRelease(ctx.db, ctx.tenantId, release.ruleset_version));
    },
  });
}
