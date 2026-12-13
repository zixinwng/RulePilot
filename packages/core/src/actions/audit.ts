import type { Database } from '../db/types.js';
import { randomId } from '../ids.js';

export interface AuditInput {
  tenantId: string;
  actorType: 'user' | 'token' | 'system';
  actorId: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
  now: Date;
}

export interface AuditFilters {
  action?: string;
  target_type?: string;
  target_id?: string;
  actor_id?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

interface AuditRow {
  id: string;
  tenant_id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail_json: string;
  ip: string | null;
  created_at: string;
}

export function mapAudit(row: AuditRow) {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    actor_type: row.actor_type,
    actor_id: row.actor_id,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    detail: safeParse(row.detail_json),
    ip: row.ip,
    created_at: row.created_at,
  };
}

function safeParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export async function appendAudit(db: Database, input: AuditInput): Promise<void> {
  await db.run(
    `insert into audit_logs
      (id, tenant_id, actor_type, actor_id, action, target_type, target_id, detail_json, ip, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomId('aud'),
      input.tenantId,
      input.actorType,
      input.actorId,
      input.action,
      input.targetType ?? null,
      input.targetId ?? null,
      JSON.stringify(input.detail ?? {}),
      input.ip ?? null,
      input.now.toISOString(),
    ],
  );
}

export async function listAudit(
  db: Database,
  tenantId: string,
  filters: AuditFilters,
): Promise<{ items: ReturnType<typeof mapAudit>[]; total: number; limit: number; offset: number }> {
  const clauses = ['tenant_id = ?'];
  const params: unknown[] = [tenantId];
  if (filters.action) {
    clauses.push('action = ?');
    params.push(filters.action);
  }
  if (filters.target_type) {
    clauses.push('target_type = ?');
    params.push(filters.target_type);
  }
  if (filters.target_id) {
    clauses.push('target_id = ?');
    params.push(filters.target_id);
  }
  if (filters.actor_id) {
    clauses.push('actor_id = ?');
    params.push(filters.actor_id);
  }
  if (filters.from) {
    clauses.push('created_at >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push('created_at <= ?');
    params.push(filters.to);
  }
  const where = clauses.join(' and ');
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const countRow = await db.get<{ count: number }>(
    `select count(*) as count from audit_logs where ${where}`,
    params,
  );
  const rows = await db.all<AuditRow>(
    `select * from audit_logs where ${where} order by created_at desc, id desc limit ? offset ?`,
    [...params, limit, offset],
  );
  return { items: rows.map(mapAudit), total: countRow?.count ?? 0, limit, offset };
}
