import { z } from 'zod';
import type { ActionRegistry } from './registry.js';
import { notFound } from '../errors.js';
import { callCaseLoop } from '../integrations/caseloop.js';
import { DEMO_CLUSTERS, demoClusterById } from '../demo/data.js';

const READ_ROLES = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'] as const;

const listSchema = z.object({
  status: z.string().trim().min(1).max(128).optional(),
  sort: z.string().trim().min(1).max(64).optional(),
  limit: z.number().int().min(1).max(100).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

const clusterSchema = z.object({ cluster_id: z.string().trim().min(1).max(128) });

export function registerCaseLoopActions(registry: ActionRegistry): void {
  registry.register({
    name: 'caseloop.listClusters',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'mcp:agent', 'delivery:read'],
    input: listSchema,
    async handler(input, ctx) {
      if (ctx.demo?.enabled) {
        const statuses = (input.status ?? 'open,attributed').split(',').map((s) => s.trim());
        const filtered = DEMO_CLUSTERS.filter((cluster) => statuses.includes(cluster.status));
        return {
          items: filtered.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 20)),
          total: filtered.length,
          limit: input.limit ?? 20,
          offset: input.offset ?? 0,
          demo_simulated: true,
        };
      }
      const params = new URLSearchParams();
      params.set('status', input.status ?? 'open,attributed');
      params.set('sort', input.sort ?? 'affected_pv_desc');
      params.set('limit', String(input.limit));
      params.set('offset', String(input.offset));
      return callCaseLoop(ctx, `/v1/clusters?${params.toString()}`);
    },
  });

  registry.register({
    name: 'caseloop.getCluster',
    roles: [...READ_ROLES],
    scopes: ['rules:write', 'mcp:agent', 'delivery:read'],
    input: clusterSchema,
    async handler(input, ctx) {
      if (ctx.demo?.enabled) {
        const cluster = demoClusterById(input.cluster_id);
        if (!cluster) throw notFound('Demo cluster not found');
        return { ...cluster, demo_simulated: true };
      }
      return callCaseLoop(ctx, `/v1/clusters/${encodeURIComponent(input.cluster_id)}`);
    },
  });
}
