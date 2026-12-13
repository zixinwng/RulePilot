import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';
import { AppError } from '../errors.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;

interface CaseLoopLinkRow {
  endpoint: string;
  token_encrypted: string | null;
}

const listSchema = z.object({
  status: z.string().trim().min(1).max(128).optional(),
  sort: z.string().trim().min(1).max(64).optional(),
  limit: z.number().int().min(1).max(100).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

const clusterSchema = z.object({ cluster_id: z.string().trim().min(1).max(128) });

async function findCaseLoopLink(ctx: ActionContext): Promise<CaseLoopLinkRow> {
  const link = await ctx.db.get<CaseLoopLinkRow>(
    "select endpoint, token_encrypted from sister_links where tenant_id = ? and type = 'caseloop' and enabled = 1 limit 1",
    [ctx.tenantId],
  );
  if (!link) {
    throw new AppError('integration_not_configured', 409, 'CaseLoop link is not configured');
  }
  return link;
}

function token(ctx: ActionContext, link: CaseLoopLinkRow): string {
  if (!link.token_encrypted) return '';
  try {
    return ctx.encryption ? ctx.encryption.decrypt(link.token_encrypted) : '';
  } catch {
    return '';
  }
}

async function callCaseLoop(
  ctx: ActionContext,
  link: CaseLoopLinkRow,
  path: string,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await (ctx.fetchImpl ?? fetch)(
      `${link.endpoint.replace(/\/+$/, '')}${path}`,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token(ctx, link)}`,
        },
        signal: controller.signal,
      },
    );
    const text = await response.text();
    let body: Record<string, unknown> = {};
    if (text) {
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new AppError('upstream_error', 502, 'CaseLoop returned invalid JSON');
      }
    }
    if (!response.ok) {
      throw new AppError('upstream_error', 502, 'CaseLoop request failed', {
        status: response.status,
      });
    }
    const data = body.data;
    return data && typeof data === 'object' ? data : body;
  } catch (error) {
    if (error instanceof AppError) throw error;
    const name = (error as { name?: string } | undefined)?.name;
    throw new AppError(
      'upstream_error',
      502,
      name === 'AbortError' ? 'CaseLoop request timed out' : 'CaseLoop request failed',
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function registerCaseLoopActions(registry: ActionRegistry): void {
  registry.register({
    name: 'caseloop.listClusters',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'mcp:agent', 'delivery:read'],
    input: listSchema,
    async handler(input, ctx) {
      const link = await findCaseLoopLink(ctx);
      const params = new URLSearchParams();
      params.set('status', input.status ?? 'open,attributed');
      params.set('sort', input.sort ?? 'affected_pv_desc');
      params.set('limit', String(input.limit));
      params.set('offset', String(input.offset));
      return callCaseLoop(ctx, link, `/v1/clusters?${params.toString()}`);
    },
  });

  registry.register({
    name: 'caseloop.getCluster',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'mcp:agent', 'delivery:read'],
    input: clusterSchema,
    async handler(input, ctx) {
      const link = await findCaseLoopLink(ctx);
      return callCaseLoop(ctx, link, `/v1/clusters/${encodeURIComponent(input.cluster_id)}`);
    },
  });
}
