import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { AppError, isAppError } from '../errors.js';

export interface TrafficLabRuntime {
  db: Database;
  tenantId: string;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
  demo?: boolean;
}

interface TrafficLabLinkRow {
  id: string;
  endpoint: string;
  token_encrypted: string | null;
  config_json: string;
}

export interface CreateExperimentInput {
  rulesetId: string;
  rulesetVersion: string;
  runId: string;
  clusterIds?: string[];
  name?: string;
  trafficPercentage?: number;
}

export interface CreateExperimentResult {
  experiment_id: string;
  variant_key: string;
  raw: Record<string, unknown>;
  simulated: boolean;
  idempotency_key: string;
}

function linkToken(runtime: TrafficLabRuntime, link: TrafficLabLinkRow): string {
  if (!link.token_encrypted || !runtime.encryption) return '';
  try {
    return runtime.encryption.decrypt(link.token_encrypted);
  } catch {
    return '';
  }
}

async function demoExperimentId(runtime: TrafficLabRuntime): Promise<string> {
  const row = await runtime.db.get<{ count: number }>(
    `select count(*) as count from ruleset_releases
      where tenant_id = ? and linked_experiment_id like 'exp_demo_%'`,
    [runtime.tenantId],
  );
  return `exp_demo_${(row?.count ?? 0) + 1}`;
}

async function postExperiment(
  runtime: TrafficLabRuntime,
  url: string,
  token: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
): Promise<{ status: number; ok: boolean; body: Record<string, unknown>; text: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await (runtime.fetchImpl ?? fetch)(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        if (response.ok) {
          throw new AppError('upstream_error', 502, 'TrafficLab returned invalid JSON');
        }
      }
    }
    return { status: response.status, ok: response.ok, body: parsed, text };
  } catch (error) {
    if (isAppError(error)) throw error;
    const name = (error as { name?: string } | undefined)?.name;
    throw new AppError(
      'upstream_error',
      502,
      name === 'AbortError' ? 'TrafficLab request timed out' : 'TrafficLab request failed',
    );
  } finally {
    clearTimeout(timeout);
  }
}

function experimentIdOf(body: Record<string, unknown>): string {
  if (typeof body.experiment_id === 'string' && body.experiment_id.trim()) {
    return body.experiment_id.trim();
  }
  const data = body.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const nested = (data as { experiment_id?: unknown }).experiment_id;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  return '';
}

export async function createTrafficLabExperiment(
  runtime: TrafficLabRuntime,
  input: CreateExperimentInput,
): Promise<CreateExperimentResult> {
  const idempotencyKey = `${input.rulesetVersion}-${input.runId}`;
  const variantKey = 'treatment_a';
  if (runtime.demo) {
    return {
      experiment_id: await demoExperimentId(runtime),
      variant_key: variantKey,
      raw: { demo_simulated: true },
      simulated: true,
      idempotency_key: idempotencyKey,
    };
  }

  const link = await runtime.db.get<TrafficLabLinkRow>(
    "select id, endpoint, token_encrypted, config_json from sister_links where tenant_id = ? and type = 'trafficlab' and enabled = 1 limit 1",
    [runtime.tenantId],
  );
  if (!link) {
    throw new AppError('integration_not_configured', 409, 'TrafficLab link is not configured');
  }
  const body = {
    name:
      input.name ??
      `rp ${input.rulesetVersion}${input.clusterIds?.length ? ` · 问题簇 ${input.clusterIds.join(',')}` : ''}`,
    ruleset_id: input.rulesetId,
    ruleset_version: input.rulesetVersion,
    variants: [
      {
        variant_key: variantKey,
        traffic_percentage: input.trafficPercentage ?? 10,
        ruleset_version: input.rulesetVersion,
      },
    ],
    metrics: ['ndcg@10', 'zero_result_rate'],
    source_ref: {
      system: 'rulepilot',
      autopilot_run_id: input.runId,
      ...(input.clusterIds?.length ? { cluster_ids: input.clusterIds } : {}),
    },
  };
  const url = `${link.endpoint.replace(/\/+$/, '')}/v1/experiments`;
  const token = linkToken(runtime, link);

  let result = await postExperiment(runtime, url, token, body, idempotencyKey);
  if (!result.ok && result.status >= 500) {
    result = await postExperiment(runtime, url, token, body, idempotencyKey);
  }
  if (!result.ok) {
    const error = result.body.error;
    if (result.status < 500 && error && typeof error === 'object' && !Array.isArray(error)) {
      const code = (error as { code?: unknown }).code;
      const message = (error as { message?: unknown }).message;
      if (typeof code === 'string' && code) {
        throw new AppError(
          code,
          result.status >= 400 ? result.status : 502,
          typeof message === 'string' ? message : 'TrafficLab rejected the experiment',
        );
      }
    }
    throw new AppError('upstream_error', 502, 'TrafficLab experiment creation failed', {
      status: result.status,
      body: result.body,
    });
  }
  const experimentId = experimentIdOf(result.body);
  if (!experimentId) {
    throw new AppError(
      'upstream_error',
      502,
      'TrafficLab did not return an experiment_id',
      { body: result.body },
    );
  }
  return {
    experiment_id: experimentId,
    variant_key: variantKey,
    raw: result.body,
    simulated: false,
    idempotency_key: idempotencyKey,
  };
}
