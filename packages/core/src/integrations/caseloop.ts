import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { appendAudit } from '../actions/audit.js';
import type { ReleaseRow } from '../releases/store.js';
import { sendOutboundWebhook, type OutboundResult } from '../webhooks.js';

export interface IntegrationRuntime {
  db: Database;
  tenantId: string;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
}

interface CaseLoopLinkRow {
  id: string;
  endpoint: string;
  token_encrypted: string | null;
}

async function provenance(db: Database, tenantId: string, rulesetId: string) {
  const rows = await db.all<{ source_cluster_id: string | null; source_case_id: string | null }>(
    `select distinct source_cluster_id, source_case_id
       from rules
      where tenant_id = ? and ruleset_id = ?
        and (source_cluster_id is not null or source_case_id is not null)`,
    [tenantId, rulesetId],
  );
  const clusterIds = [
    ...new Set(rows.map((row) => row.source_cluster_id).filter((id): id is string => Boolean(id))),
  ];
  const caseIds = [
    ...new Set(rows.map((row) => row.source_case_id).filter((id): id is string => Boolean(id))),
  ];
  return { clusterIds, caseIds };
}

/**
 * Best-effort `ruleset.published` / `ruleset.rolled_back` notification to CaseLoop.
 * Local transactions are never rolled back on failure; failures are audited.
 */
export async function notifyCaseLoop(
  runtime: IntegrationRuntime,
  release: ReleaseRow,
  event: 'ruleset.published' | 'ruleset.rolled_back',
): Promise<OutboundResult | null> {
  const link = await runtime.db.get<CaseLoopLinkRow>(
    "select id, endpoint, token_encrypted from sister_links where tenant_id = ? and type = 'caseloop' and enabled = 1 limit 1",
    [runtime.tenantId],
  );
  if (!link) return null;
  let secret = '';
  if (link.token_encrypted && runtime.encryption) {
    try {
      secret = runtime.encryption.decrypt(link.token_encrypted);
    } catch {
      secret = '';
    }
  }
  const { clusterIds, caseIds } = await provenance(
    runtime.db,
    runtime.tenantId,
    release.ruleset_id,
  );
  const result = await sendOutboundWebhook(runtime.db, {
    tenantId: runtime.tenantId,
    source: 'caseloop',
    event,
    url: `${link.endpoint.replace(/\/+$/, '')}/v1/webhooks/rulepilot`,
    secret,
    body: {
      event,
      ruleset_id: release.ruleset_id,
      ruleset_version: release.ruleset_version,
      target: release.target,
      cluster_ids: clusterIds,
      case_ids: caseIds,
      published_at: release.published_at ?? runtime.now.toISOString(),
    },
    now: runtime.now,
    fetchImpl: runtime.fetchImpl,
  });
  if (result.status === 'failed') {
    await appendAudit(runtime.db, {
      tenantId: runtime.tenantId,
      actorType: 'system',
      actorId: 'system',
      action: 'caseloop.webhook_failed',
      targetType: 'sister_link',
      targetId: link.id,
      detail: {
        event,
        ruleset_version: release.ruleset_version,
        delivery_id: result.delivery_id,
        error: result.error,
      },
      now: runtime.now,
    });
  }
  return result;
}
