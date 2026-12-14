import { hashPassword } from '../auth/password.js';
import { compileBlocklistEnvelope, type BlocklistEntrySnapshot } from '../blocklist/delivery.js';
import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { randomId } from '../ids.js';
import { compileRuleset, type RuleSource } from '../rules/compiler.js';
import { parseRuleInput, type RuleInput } from '../rules/schemas.js';
import type { DemoRuntime } from './guard.js';
import {
  DEMO_ACCOUNTS,
  DEMO_APPROVER_EMAIL,
  DEMO_OWNER_EMAIL,
  DEMO_PASSWORD,
} from './config.js';

export interface DemoSeedRuntime {
  db: Database;
  now: Date;
  encryption?: Encryption;
  demo: DemoRuntime;
}

export interface DemoSeedResult {
  tenantId: string;
  seeded: boolean;
  seedVersion: string;
}

const DEMO_RULES: Array<Omit<RuleInput, 'starts_at' | 'expires_at' | 'enabled' | 'source_cluster_id' | 'source_case_id'>> = [
  {
    type: 'synonym',
    match: { mode: 'exact', pattern: 'iphone16pro' },
    priority: 120,
    payload: {
      direction: 'two_way',
      terms: ['iphone16pro', '苹果16 pro'],
    },
  },
  {
    type: 'rewrite',
    match: { mode: 'exact', pattern: 'iphone16pro' },
    priority: 110,
    payload: { target_query: '苹果16 pro' },
  },
  {
    type: 'fallback',
    match: { mode: 'exact', pattern: 'iphone 16 pro max 1tb 沙漠金' },
    priority: 90,
    payload: {
      min_results: 1,
      strategy: 'inject_items',
      item_ids: ['sku_16p', 'sku_16'],
    },
  },
  {
    type: 'boost',
    match: { mode: 'any', pattern: '' },
    priority: 60,
    payload: {
      scope: 'brands',
      values: ['Apple'],
      mode: 'multiply',
      weight: 1.2,
    },
  },
  {
    type: 'bury',
    match: { mode: 'any', pattern: '' },
    priority: 50,
    payload: {
      scope: 'categories',
      values: ['配件'],
      mode: 'multiply',
      weight: 0.5,
    },
  },
  {
    type: 'pin',
    match: { mode: 'exact', pattern: 'iphone16pro' },
    priority: 80,
    payload: { pins: [{ item_id: 'sku_16p', position: 1 }] },
  },
  {
    type: 'block',
    match: { mode: 'contains', pattern: '盗版' },
    priority: 40,
    payload: { scope: 'categories', values: ['图书'] },
  },
];

async function ensureUser(
  db: Database,
  email: string,
  displayName: string,
  now: Date,
): Promise<string> {
  const existing = await db.get<{ id: string }>('select id from users where email = ?', [email]);
  if (existing) return existing.id;
  const id = randomId('usr');
  await db.run(
    'insert into users (id, email, password_hash, display_name, created_at) values (?, ?, ?, ?, ?)',
    [id, email, await hashPassword(DEMO_PASSWORD), displayName, now.toISOString()],
  );
  return id;
}

async function ensureMembership(
  db: Database,
  tenantId: string,
  userId: string,
  role: string,
  now: Date,
): Promise<void> {
  const existing = await db.get<{ id: string }>(
    'select id from memberships where tenant_id = ? and user_id = ?',
    [tenantId, userId],
  );
  if (existing) return;
  await db.run(
    'insert into memberships (id, tenant_id, user_id, role, created_at) values (?, ?, ?, ?, ?)',
    [randomId('mem'), tenantId, userId, role, now.toISOString()],
  );
}

async function ensureRule(
  db: Database,
  tenantId: string,
  rulesetId: string,
  input: (typeof DEMO_RULES)[number],
  now: Date,
): Promise<void> {
  const existing = await db.get<{ id: string }>(
    'select id from rules where tenant_id = ? and ruleset_id = ? and type = ? and match_mode = ? and match_pattern = ? limit 1',
    [tenantId, rulesetId, input.type, input.match.mode, input.match.pattern],
  );
  if (existing) return;
  const parsed = parseRuleInput({
    ...input,
    starts_at: null,
    expires_at: null,
    enabled: true,
    source_cluster_id: null,
    source_case_id: null,
  });
  await db.run(
    `insert into rules
      (id, tenant_id, ruleset_id, type, match_mode, match_pattern, priority, payload_json,
       starts_at, expires_at, enabled, source_cluster_id, source_case_id, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, null, null, 1, null, null, ?, ?)`,
    [
      randomId('rul'),
      tenantId,
      rulesetId,
      parsed.type,
      parsed.match.mode,
      parsed.match.pattern,
      parsed.priority,
      JSON.stringify(parsed.payload),
      now.toISOString(),
      now.toISOString(),
    ],
  );
}

async function ensureDemoLinks(
  db: Database,
  tenantId: string,
  encryption: Encryption | undefined,
  now: Date,
): Promise<void> {
  for (const type of ['caseloop', 'queryjudge', 'trafficlab', 'searchgateway'] as const) {
    const existing = await db.get<{ id: string }>(
      'select id from sister_links where tenant_id = ? and type = ? limit 1',
      [tenantId, type],
    );
    if (existing) continue;
    const token = encryption
      ? encryption.encrypt(`demo-simulated-${type}-secret`)
      : null;
    await db.run(
      `insert into sister_links
        (id, tenant_id, type, name, endpoint, token_encrypted, config_json, enabled, status, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, 1, 'connected', ?, ?)`,
      [
        randomId('lnk'),
        tenantId,
        type,
        `演示 ${type} 替身`,
        `https://demo-simulated.invalid/${type}`,
        token,
        type === 'queryjudge' ? JSON.stringify({ gate_project_id: 'demo' }) : '{}',
        now.toISOString(),
        now.toISOString(),
      ],
    );
  }
}

async function ensureBlocklist(db: Database, tenantId: string, now: Date): Promise<void> {
  const existing = await db.get<{ blocklist_version: string }>(
    'select blocklist_version from global_blocklist_releases where tenant_id = ? and blocklist_version = ?',
    [tenantId, 'gb-v1'],
  );
  if (existing) return;
  const entry: BlocklistEntrySnapshot = {
    id: randomId('gbe'),
    dimension: 'blocked_query',
    value: '演示屏蔽词',
    match_mode: 'exact',
    reason: '演示空间敏感词紧急屏蔽',
    created_by: 'demo-seed',
    created_at: now.toISOString(),
  };
  const compiled = compileBlocklistEnvelope({
    blocklist_version: 'gb-v1',
    compiled_at: now.toISOString(),
    entries: [entry],
  });
  await db.run(
    `insert into global_blocklist_releases
      (blocklist_version, tenant_id, seq, compiled_payload_json, entry_ids_json, reason, actor_id, created_at)
     values ('gb-v1', ?, 1, ?, ?, '演示空间敏感词紧急屏蔽', 'demo-seed', ?)`,
    [tenantId, JSON.stringify({ entries: [entry], compiled }), JSON.stringify([entry.id]), now.toISOString()],
  );
  await db.run(
    'update tenants set active_blocklist_version = ?, next_blocklist_seq = max(next_blocklist_seq, 1) where id = ?',
    ['gb-v1', tenantId],
  );
}

function ruleSourcesOf(rows: Array<{
  id: string;
  type: string;
  match_mode: string;
  match_pattern: string;
  priority: number;
  payload_json: string;
  starts_at: string | null;
  expires_at: string | null;
  enabled: number;
}>): RuleSource[] {
  return rows.map((row) => ({
    id: row.id,
    type: row.type as RuleSource['type'],
    match_mode: row.match_mode as RuleSource['match_mode'],
    match_pattern: row.match_pattern,
    priority: row.priority,
    starts_at: row.starts_at,
    expires_at: row.expires_at,
    payload: JSON.parse(row.payload_json) as RuleSource['payload'],
    enabled: row.enabled === 1,
  }));
}

async function ensureRelease(
  db: Database,
  tenantId: string,
  rulesetId: string,
  rulesetSlug: string,
  version: string,
  seq: number,
  status: string,
  gate: { verdict: string; runId: string; mode?: string } | null,
  options: { linkedExperimentId?: string; approvalStatus?: string; requestedBy?: string } = {},
  now: Date,
): Promise<void> {
  const existing = await db.get<{ ruleset_version: string }>(
    'select ruleset_version from ruleset_releases where tenant_id = ? and ruleset_version = ?',
    [tenantId, version],
  );
  if (existing) return;
  const rows = await db.all<Parameters<typeof ruleSourcesOf>[0][number]>(
    'select * from rules where tenant_id = ? and ruleset_id = ? order by priority desc, id asc',
    [tenantId, rulesetId],
  );
  const envelope = compileRuleset({
    ruleset_id: rulesetId,
    ruleset_slug: rulesetSlug,
    ruleset_version: version,
    status: status as 'draft' | 'active' | 'published_experiment',
    compiled_at: now.toISOString(),
    rules: ruleSourcesOf(rows),
  });
  const gateResult = gate
    ? {
        gate_run_id: gate.runId,
        status: 'completed',
        verdict: gate.verdict,
        mode: gate.mode ?? 'fast_llm',
        metrics: { candidate_ndcg: 0.78, baseline_ndcg: 0.71 },
        demo_simulated: true,
      }
    : null;
  await db.run(
    `insert into ruleset_releases
      (ruleset_version, tenant_id, ruleset_id, seq, target, status, compiled_payload_json,
       conflict_summary_json, preview_snapshot_json, gate_run_id, gate_mode, gate_verdict,
       gate_result_json, gate_attempts, linked_experiment_id, approval_status,
       approval_requested_by, approved_by, published_by, created_at, published_at, rolled_back_at)
     values (?, ?, ?, ?, 'trafficlab', ?, ?, '{"blocking":[],"warnings":[],"conflicts":[]}', null,
             ?, ?, ?, ?, ?, ?, ?, ?, null, null, ?, ?, null)`,
    [
      version,
      tenantId,
      rulesetId,
      seq,
      status,
      JSON.stringify(envelope),
      gate?.runId ?? null,
      gate ? gate.mode ?? 'fast_llm' : null,
      gate?.verdict ?? null,
      gateResult ? JSON.stringify(gateResult) : null,
      gate ? 1 : 0,
      options.linkedExperimentId ?? null,
      options.approvalStatus ?? 'none',
      options.requestedBy ?? null,
      now.toISOString(),
      status === 'active' || status === 'published_experiment' ? now.toISOString() : null,
    ],
  );
}

export async function ensureDemoSeed(runtime: DemoSeedRuntime): Promise<DemoSeedResult> {
  const { db, now, demo } = runtime;
  const marker = await db.get<{ tenant_id: string; seed_version: string }>(
    'select tenant_id, seed_version from demo_seed_state where tenant_id = (select id from tenants where slug = ?)',
    [demo.tenantSlug],
  );
  let tenant = await db.get<{ id: string; name: string }>('select id, name from tenants where slug = ?', [
    demo.tenantSlug,
  ]);
  if (marker && tenant && marker.seed_version === demo.seedVersion) {
    return { tenantId: tenant.id, seeded: false, seedVersion: demo.seedVersion };
  }

  if (!tenant) {
    const tenantId = randomId('ten');
    await db.run(
      `insert into tenants (id, slug, name, settings_json, next_blocklist_seq, created_at)
       values (?, ?, ?, ?, 0, ?)`,
      [
        tenantId,
        demo.tenantSlug,
        demo.tenantSlug === 'demo' ? 'RulePilot 演示空间' : demo.tenantSlug,
        JSON.stringify({
          require_qj_gate_for_production: false,
          require_two_person_approval: true,
        }),
        now.toISOString(),
      ],
    );
    tenant = { id: tenantId, name: 'RulePilot 演示空间' };
  }
  const tenantId = tenant.id;

  const ownerId = await ensureUser(db, DEMO_OWNER_EMAIL, '演示管理员', now);
  const approverId = await ensureUser(db, DEMO_APPROVER_EMAIL, '演示审批人', now);
  await ensureMembership(db, tenantId, ownerId, 'tenant_admin', now);
  await ensureMembership(db, tenantId, approverId, 'approver', now);

  let connector = await db.get<{ id: string }>(
    "select id from search_connectors where tenant_id = ? and type = 'demo' limit 1",
    [tenantId],
  );
  if (!connector) {
    connector = { id: randomId('con') };
    await db.run(
      `insert into search_connectors
        (id, tenant_id, name, type, endpoint, config_json, credentials_encrypted, status, created_at, updated_at)
       values (?, ?, '演示搜索连接器', 'demo', null, '{}', null, 'connected', ?, ?)`,
      [connector.id, tenantId, now.toISOString(), now.toISOString()],
    );
  }

  let ruleset = await db.get<{ id: string; slug: string }>(
    'select id, slug from rule_sets where tenant_id = ? and slug = ?',
    [tenantId, 'main'],
  );
  if (!ruleset) {
    ruleset = { id: randomId('rs'), slug: 'main' };
    await db.run(
      `insert into rule_sets
        (id, tenant_id, slug, name, connector_id, active_ruleset_version, next_seq, conflict_summary_json, created_at, updated_at)
       values (?, ?, 'main', '演示规则集', ?, null, 1, '{}', ?, ?)`,
      [ruleset.id, tenantId, connector.id, now.toISOString(), now.toISOString()],
    );
  }

  for (const rule of DEMO_RULES) {
    await ensureRule(db, tenantId, ruleset.id, rule, now);
  }
  await ensureDemoLinks(db, tenantId, runtime.encryption, now);
  await ensureBlocklist(db, tenantId, now);

  await ensureRelease(
    db,
    tenantId,
    ruleset.id,
    ruleset.slug,
    'rp-main-v1',
    1,
    'active',
    { verdict: 'pass', runId: 'gate_demo_pass_1' },
    {},
    now,
  );
  await ensureRelease(
    db,
    tenantId,
    ruleset.id,
    ruleset.slug,
    'rp-main-v2',
    2,
    'published_experiment',
    { verdict: 'pass', runId: 'gate_demo_pass_2' },
    { linkedExperimentId: 'exp_demo_1' },
    now,
  );
  await ensureRelease(
    db,
    tenantId,
    ruleset.id,
    ruleset.slug,
    'rp-main-v3',
    3,
    'draft',
    { verdict: 'fail', runId: 'gate_demo_fail_1' },
    {},
    now,
  );
  await ensureRelease(
    db,
    tenantId,
    ruleset.id,
    ruleset.slug,
    'rp-main-v4',
    4,
    'pending_approval',
    { verdict: 'pass', runId: 'gate_demo_pass_3' },
    { approvalStatus: 'pending', requestedBy: ownerId },
    now,
  );

  await db.run(
    `update rule_sets
        set active_ruleset_version = 'rp-main-v1', next_seq = max(next_seq, 5), updated_at = ?
      where id = ? and tenant_id = ?`,
    [now.toISOString(), ruleset.id, tenantId],
  );
  await db.run(
    `insert into demo_seed_state (tenant_id, seed_version, seeded_at)
     values (?, ?, ?)
     on conflict(tenant_id) do update set seed_version = excluded.seed_version, seeded_at = excluded.seeded_at`,
    [tenantId, demo.seedVersion, now.toISOString()],
  );
  return { tenantId, seeded: true, seedVersion: demo.seedVersion };
}

export { DEMO_ACCOUNTS, DEMO_APPROVER_EMAIL, DEMO_OWNER_EMAIL };
