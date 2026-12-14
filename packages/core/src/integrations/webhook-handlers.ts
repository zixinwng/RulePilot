import { z } from 'zod';
import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import type { AiRuntimeConfig } from '../ai/provider.js';
import { appendAudit } from '../actions/audit.js';
import { createPendingClusterSuggestion, generateSuggestion } from '../ai/suggest.js';
import { resumeAutopilotAfterGate } from '../actions/autopilot.js';
import { AppError, isAppError, invalidParams } from '../errors.js';
import { notifyCaseLoop } from './caseloop.js';
import {
  findPreviousStableRelease,
  findRelease,
  supersedeActive,
  transitionRelease,
  type ReleaseRow,
} from '../releases/store.js';
import {
  beginInboundDelivery,
  findLinkBySignature,
  finishInboundDelivery,
  parseLinkConfig,
} from '../webhooks.js';

export interface WebhookRuntime {
  db: Database;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
  ai?: AiRuntimeConfig;
  demo?: boolean;
  publicBaseUrl?: string;
}

export type HeaderReader = (name: string) => string | undefined;

export interface WebhookResult {
  status: number;
  body: { data: Record<string, unknown> };
}

const trafficLabSchema = z.object({
  event: z.string().optional(),
  experiment_id: z.string().min(1),
  experiment_name: z.string().optional(),
  status: z.string().optional(),
  decision: z.string().min(1),
  variant_key: z.string().optional(),
  ruleset_version: z.string().min(1).max(64),
  reason: z.string().optional(),
  config_version: z.number().int().optional(),
  human_confirmed: z.boolean().optional(),
  concluded_at: z.string().optional(),
});

const queryJudgeSchema = z.object({
  event: z.string().optional(),
  gate_run_id: z.string().min(1),
  round_id: z.string().optional(),
  status: z.string().optional(),
  mode: z.string().optional(),
  verdict: z.enum(['pass', 'fail', 'inconclusive']).optional(),
  source_ref: z.record(z.unknown()).optional(),
  metrics: z.record(z.unknown()).optional(),
  failed_checks: z.array(z.unknown()).optional(),
  regressed_queries: z.array(z.unknown()).optional(),
  completed_at: z.string().optional(),
});

const caseLoopHandoffSchema = z.object({
  event: z.string().optional(),
  cluster_id: z.string().min(1).max(128),
  title: z.string().max(512).optional(),
  root_cause_category: z.string().max(128).optional(),
  root_cause_summary: z.string().max(2000).optional(),
  recommendation: z.string().max(2000).optional(),
  affected_pv: z.number().optional(),
  case_count: z.number().optional(),
  representative_queries: z
    .array(
      z.object({
        case_id: z.string().min(1).max(128),
        query: z.string().max(512),
        query_hash: z.string().max(128).optional(),
        affected_pv: z.number().optional(),
        symptom_tags: z.array(z.string()).optional(),
      }),
    )
    .max(100)
    .optional(),
  triggered_by: z.string().max(128).optional(),
  triggered_at: z.string().optional(),
});

function parseBody(rawBody: string): Record<string, unknown> {
  if (!rawBody) throw invalidParams('Request body must be valid JSON');
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw invalidParams('Request body must be a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalidParams('Request body must be valid JSON');
  }
}

export async function processTrafficLabWebhook(
  runtime: WebhookRuntime,
  getHeader: HeaderReader,
  rawBody: string,
): Promise<WebhookResult> {
  const signature =
    getHeader('x-trafficlab-signature') ?? getHeader('x-searchlab-signature');
  const deliveryId =
    getHeader('x-trafficlab-delivery-id') ?? getHeader('x-searchlab-delivery-id');
  if (!signature) {
    throw new AppError('invalid_signature', 401, 'Missing webhook signature');
  }
  if (!deliveryId) {
    throw invalidParams('Missing delivery id header');
  }
  const match = await findLinkBySignature(
    runtime.db,
    runtime.encryption,
    'trafficlab',
    rawBody,
    signature,
  );
  if (!match) {
    throw new AppError('invalid_signature', 401, 'Webhook signature is invalid');
  }
  const body = parseBody(rawBody);
  const eventHeader = getHeader('x-trafficlab-event') ?? getHeader('x-searchlab-event');
  const event = eventHeader ?? (typeof body.event === 'string' ? body.event : '');
  if (event !== 'experiment.concluded') {
    throw invalidParams('Unsupported TrafficLab event', { event });
  }
  const parsed = trafficLabSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidParams('Invalid TrafficLab payload', {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  const payload = parsed.data;
  const tenantId = match.link.tenant_id;

  const delivery = await beginInboundDelivery(runtime.db, {
    tenantId,
    source: 'trafficlab',
    deliveryId,
    event,
    rawBody,
    now: runtime.now,
  });
  if (delivery.duplicate) {
    return { status: 200, body: { data: { duplicate: true, ignored: true } } };
  }

  const release = await runtime.db.get<ReleaseRow>(
    'select * from ruleset_releases where tenant_id = ? and ruleset_version = ?',
    [tenantId, payload.ruleset_version],
  );
  if (!release) {
    await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'trafficlab',
      action: 'webhook.trafficlab_unknown_release',
      targetType: 'ruleset_release',
      targetId: payload.ruleset_version,
      detail: {
        tenant_id: tenantId,
        delivery_id: deliveryId,
        experiment_id: payload.experiment_id,
        decision: payload.decision,
      },
      now: runtime.now,
    });
    return { status: 200, body: { data: { ignored: true } } };
  }

  if (payload.human_confirmed !== true) {
    await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'trafficlab',
      action: 'webhook.trafficlab_unconfirmed',
      targetType: 'ruleset_release',
      targetId: release.ruleset_version,
      detail: { tenant_id: tenantId, delivery_id: deliveryId, experiment_id: payload.experiment_id },
      now: runtime.now,
    });
    return { status: 200, body: { data: { ignored: true } } };
  }

  if (payload.decision !== 'rollout' && payload.decision !== 'rollback') {
    await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
    const config = parseLinkConfig(match.link);
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'trafficlab',
      action: 'webhook.trafficlab_non_terminal',
      targetType: 'ruleset_release',
      targetId: release.ruleset_version,
      detail: {
        tenant_id: tenantId,
        delivery_id: deliveryId,
        experiment_id: payload.experiment_id,
        decision: payload.decision,
        all_decisions: config.all_decisions === true,
      },
      now: runtime.now,
    });
    return { status: 200, body: { data: { ignored: true } } };
  }

  if (payload.decision === 'rollout') {
    if (release.status !== 'published_experiment') {
      await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
      await appendAudit(runtime.db, {
        tenantId,
        actorType: 'system',
        actorId: 'trafficlab',
        action: 'webhook.trafficlab_ignored_transition',
        targetType: 'ruleset_release',
        targetId: release.ruleset_version,
        detail: {
          tenant_id: tenantId,
          delivery_id: deliveryId,
          from: release.status,
          to: 'active',
          reason: 'not_published_experiment',
        },
        now: runtime.now,
      });
      return { status: 200, body: { data: { ignored: true } } };
    }
    const promoted = await transitionRelease(runtime.db, release, 'active', {
      published_at: runtime.now.toISOString(),
    });
    await supersedeActive(runtime.db, tenantId, release.ruleset_id, release.ruleset_version);
    await runtime.db.run(
      'update rule_sets set active_ruleset_version = ?, updated_at = ? where id = ? and tenant_id = ?',
      [release.ruleset_version, runtime.now.toISOString(), release.ruleset_id, tenantId],
    );
    await notifyCaseLoop({ ...runtime, tenantId }, promoted, 'ruleset.published');
    await finishInboundDelivery(runtime.db, delivery.id, 'processed');
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'trafficlab',
      action: 'webhook.trafficlab_rollout',
      targetType: 'ruleset_release',
      targetId: release.ruleset_version,
      detail: {
        tenant_id: tenantId,
        delivery_id: deliveryId,
        experiment_id: payload.experiment_id,
        from: 'published_experiment',
        to: 'active',
      },
      now: runtime.now,
    });
    return {
      status: 200,
      body: {
        data: {
          ruleset_version: release.ruleset_version,
          status: 'active',
          experiment_id: payload.experiment_id,
        },
      },
    };
  }

  if (release.status !== 'published_experiment' && release.status !== 'active') {
    await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'trafficlab',
      action: 'webhook.trafficlab_ignored_transition',
      targetType: 'ruleset_release',
      targetId: release.ruleset_version,
      detail: {
        tenant_id: tenantId,
        delivery_id: deliveryId,
        from: release.status,
        to: 'rolled_back',
        reason: 'not_live',
      },
      now: runtime.now,
    });
    return { status: 200, body: { data: { ignored: true } } };
  }

  const wasActive = release.status === 'active';
  const rolled = await transitionRelease(runtime.db, release, 'rolled_back', {
    rolled_back_at: runtime.now.toISOString(),
  });
  if (wasActive) {
    const previous = await findPreviousStableRelease(
      runtime.db,
      tenantId,
      release.ruleset_id,
      release.seq,
    );
    if (previous) {
      if (previous.status !== 'active') {
        await transitionRelease(runtime.db, previous, 'active', {
          published_at: runtime.now.toISOString(),
        });
      }
      await runtime.db.run(
        'update rule_sets set active_ruleset_version = ?, updated_at = ? where id = ? and tenant_id = ?',
        [previous.ruleset_version, runtime.now.toISOString(), release.ruleset_id, tenantId],
      );
    } else {
      await runtime.db.run(
        'update rule_sets set active_ruleset_version = null, updated_at = ? where id = ? and tenant_id = ?',
        [runtime.now.toISOString(), release.ruleset_id, tenantId],
      );
      await appendAudit(runtime.db, {
        tenantId,
        actorType: 'system',
        actorId: 'trafficlab',
        action: 'webhook.trafficlab_no_previous_active',
        targetType: 'ruleset_release',
        targetId: release.ruleset_version,
        detail: { tenant_id: tenantId, delivery_id: deliveryId },
        now: runtime.now,
      });
    }
  }
  await notifyCaseLoop({ ...runtime, tenantId }, rolled, 'ruleset.rolled_back');
  await finishInboundDelivery(runtime.db, delivery.id, 'processed');
  await appendAudit(runtime.db, {
    tenantId,
    actorType: 'system',
    actorId: 'trafficlab',
    action: 'webhook.trafficlab_rollback',
    targetType: 'ruleset_release',
    targetId: release.ruleset_version,
    detail: {
      tenant_id: tenantId,
      delivery_id: deliveryId,
      experiment_id: payload.experiment_id,
      from: release.status,
      to: 'rolled_back',
    },
    now: runtime.now,
  });
  return {
    status: 200,
    body: {
      data: {
        ruleset_version: release.ruleset_version,
        status: 'rolled_back',
        experiment_id: payload.experiment_id,
      },
    },
  };
}

export async function processQueryJudgeWebhook(
  runtime: WebhookRuntime,
  getHeader: HeaderReader,
  rawBody: string,
): Promise<WebhookResult> {
  const signature = getHeader('x-searchlab-signature') ?? getHeader('x-qj-signature');
  const deliveryId = getHeader('x-searchlab-delivery-id') ?? getHeader('x-qj-delivery-id');
  if (!signature) {
    throw new AppError('invalid_signature', 401, 'Missing webhook signature');
  }
  if (!deliveryId) {
    throw invalidParams('Missing delivery id header');
  }
  const match = await findLinkBySignature(
    runtime.db,
    runtime.encryption,
    'queryjudge',
    rawBody,
    signature,
  );
  if (!match) {
    throw new AppError('invalid_signature', 401, 'Webhook signature is invalid');
  }
  const body = parseBody(rawBody);
  const eventHeader = getHeader('x-searchlab-event') ?? getHeader('x-qj-event');
  const event = eventHeader ?? (typeof body.event === 'string' ? body.event : '');
  if (event !== 'gate.completed') {
    throw invalidParams('Unsupported QueryJudge event', { event });
  }
  const parsed = queryJudgeSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidParams('Invalid QueryJudge payload', {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  const payload = parsed.data;
  const tenantId = match.link.tenant_id;
  const delivery = await beginInboundDelivery(runtime.db, {
    tenantId,
    source: 'queryjudge',
    deliveryId,
    event,
    rawBody,
    now: runtime.now,
  });
  if (delivery.duplicate) {
    return { status: 200, body: { data: { duplicate: true } } };
  }

  const release = await runtime.db.get<ReleaseRow>(
    'select * from ruleset_releases where tenant_id = ? and gate_run_id = ? order by created_at desc limit 1',
    [tenantId, payload.gate_run_id],
  );
  if (!release) {
    await finishInboundDelivery(runtime.db, delivery.id, 'ignored');
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'queryjudge',
      action: 'webhook.queryjudge_unknown_gate',
      targetType: 'gate_run',
      targetId: payload.gate_run_id,
      detail: { tenant_id: tenantId, delivery_id: deliveryId },
      now: runtime.now,
    });
    return { status: 200, body: { data: { ignored: true } } };
  }

  await runtime.db.run(
    `update ruleset_releases set gate_verdict = ?, gate_result_json = ?
      where tenant_id = ? and ruleset_version = ?`,
    [
      payload.verdict ?? release.gate_verdict,
      JSON.stringify(body),
      tenantId,
      release.ruleset_version,
    ],
  );
  await finishInboundDelivery(runtime.db, delivery.id, 'processed');
  await appendAudit(runtime.db, {
    tenantId,
    actorType: 'system',
    actorId: 'queryjudge',
    action: 'webhook.queryjudge_gate_completed',
    targetType: 'ruleset_release',
    targetId: release.ruleset_version,
    detail: {
      tenant_id: tenantId,
      delivery_id: deliveryId,
      gate_run_id: payload.gate_run_id,
      verdict: payload.verdict,
      round_id: payload.round_id,
    },
    now: runtime.now,
  });
  const autopilot = await resumeAutopilotAfterGate(
    {
      db: runtime.db,
      tenantId,
      now: runtime.now,
      encryption: runtime.encryption,
      fetchImpl: runtime.fetchImpl,
      demo: runtime.demo,
    },
    payload.gate_run_id,
    payload.verdict ?? null,
  );
  return {
    status: 200,
    body: {
      data: {
        gate_run_id: payload.gate_run_id,
        verdict: payload.verdict,
        status: 'processed',
        ...(autopilot ? { autopilot: { run_id: autopilot.run_id, status: autopilot.status } } : {}),
      },
    },
  };
}

/**
 * Handles CaseLoop `cluster.handoff`: verifies HMAC, deduplicates by delivery id,
 * then drafts AI rules (or a pending recommendation task when no LLM is configured).
 */
export async function processCaseLoopWebhook(
  runtime: WebhookRuntime,
  getHeader: HeaderReader,
  rawBody: string,
): Promise<WebhookResult> {
  const signature =
    getHeader('x-caseloop-signature') ?? getHeader('x-searchlab-signature');
  const deliveryId =
    getHeader('x-caseloop-delivery-id') ?? getHeader('x-searchlab-delivery-id');
  if (!signature) {
    throw new AppError('invalid_signature', 401, 'Missing webhook signature');
  }
  if (!deliveryId) {
    throw invalidParams('Missing delivery id header');
  }
  const match = await findLinkBySignature(
    runtime.db,
    runtime.encryption,
    'caseloop',
    rawBody,
    signature,
  );
  if (!match) {
    throw new AppError('invalid_signature', 401, 'Webhook signature is invalid');
  }
  const body = parseBody(rawBody);
  const eventHeader = getHeader('x-caseloop-event') ?? getHeader('x-searchlab-event');
  const event = eventHeader ?? (typeof body.event === 'string' ? body.event : '');
  if (event !== 'cluster.handoff') {
    throw invalidParams('Unsupported CaseLoop event', { event });
  }
  const parsed = caseLoopHandoffSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidParams('Invalid CaseLoop handoff payload', {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  const payload = parsed.data;
  const tenantId = match.link.tenant_id;
  const delivery = await beginInboundDelivery(runtime.db, {
    tenantId,
    source: 'caseloop',
    deliveryId,
    event,
    rawBody,
    now: runtime.now,
  });
  if (delivery.duplicate) {
    return {
      status: 200,
      body: { data: { ok: true, cluster_id: payload.cluster_id, duplicate: true } },
    };
  }

  const config = parseLinkConfig(match.link);
  const rulesetId =
    typeof config.default_ruleset_id === 'string' ? config.default_ruleset_id : undefined;
  const caseIds = (payload.representative_queries ?? [])
    .map((query) => query.case_id)
    .slice(0, 20);
  let draftTaskId = '';
  let warning: string | undefined;
  try {
    const suggestion = await generateSuggestion(
      {
        db: runtime.db,
        tenantId,
        now: runtime.now,
        encryption: runtime.encryption,
        fetchImpl: runtime.fetchImpl,
        ai: runtime.ai,
        demo: runtime.demo,
        actorType: 'system',
        actorId: 'caseloop',
      },
      {
        source: {
          type: 'cluster',
          cluster_id: payload.cluster_id,
          ...(caseIds.length > 0 ? { case_ids: caseIds } : {}),
        },
        rulesetId,
        clusterContext: {
          cluster_id: payload.cluster_id,
          title: payload.title,
          root_cause_category: payload.root_cause_category,
          root_cause_summary: payload.root_cause_summary,
          recommendation: payload.recommendation,
          affected_pv: payload.affected_pv,
          case_count: payload.case_count,
          representative_queries: payload.representative_queries,
        },
      },
    );
    draftTaskId = suggestion.suggestion_id;
    await appendAudit(runtime.db, {
      tenantId,
      actorType: 'system',
      actorId: 'caseloop',
      action: 'ai.suggestRules',
      targetType: 'ai_suggestion',
      targetId: suggestion.suggestion_id,
      detail: {
        source_type: 'cluster',
        source_cluster_id: payload.cluster_id,
        provider: suggestion.model.provider,
        model: suggestion.model.name,
        rule_count: suggestion.rules.length,
        latency_ms: suggestion.provider_latency_ms ?? null,
        usage: suggestion.provider_usage ?? null,
        delivery_id: deliveryId,
      },
      now: runtime.now,
    });
  } catch (error) {
    warning = isAppError(error) ? error.code : 'ai_generation_failed';
    const pending = await createPendingClusterSuggestion(
      {
        db: runtime.db,
        tenantId,
        now: runtime.now,
        encryption: runtime.encryption,
        fetchImpl: runtime.fetchImpl,
        ai: runtime.ai,
        demo: runtime.demo,
        actorType: 'system',
        actorId: 'caseloop',
      },
      {
        clusterId: payload.cluster_id,
        rulesetId,
        warning,
      },
    );
    draftTaskId = pending.suggestion_id;
  }

  await finishInboundDelivery(runtime.db, delivery.id, 'processed');
  await appendAudit(runtime.db, {
    tenantId,
    actorType: 'system',
    actorId: 'caseloop',
    action: 'webhook.caseloop_handoff',
    targetType: 'ai_suggestion',
    targetId: draftTaskId,
    detail: {
      tenant_id: tenantId,
      delivery_id: deliveryId,
      cluster_id: payload.cluster_id,
      draft_task_id: draftTaskId,
      warning: warning ?? null,
    },
    now: runtime.now,
  });
  const redirectUrl = `${(runtime.publicBaseUrl ?? 'http://localhost:8787').replace(/\/+$/, '')}/workbench?cluster_id=${encodeURIComponent(payload.cluster_id)}`;
  return {
    status: 200,
    body: {
      data: {
        ok: true,
        cluster_id: payload.cluster_id,
        draft_task_id: draftTaskId,
        redirect_url: redirectUrl,
        ...(warning ? { warning } : {}),
      },
    },
  };
}
