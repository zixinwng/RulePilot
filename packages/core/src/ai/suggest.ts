import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import { AppError, isAppError } from '../errors.js';
import { fetchCaseLoopCluster } from '../integrations/caseloop.js';
import { demoClusterById } from '../demo/data.js';
import {
  AiGenerationError,
  resolveAiProvider,
  reviewThreshold,
  type AiProviderName,
  type AiRuntimeConfig,
} from './provider.js';
import { buildSuggestionPrompt } from './prompt.js';
import { AiRulesEnvelopeSchema } from './schema.js';
import { validateAiRules } from './safety.js';
import {
  insertSuggestion,
  mapSuggestion,
  newSuggestionId,
  updateSuggestion,
} from './store.js';
import type {
  AiSuggestionRecord,
  AiSuggestionSource,
  StoredAiRule,
} from './types.js';

export interface AiServiceRuntime {
  db: Database;
  tenantId: string;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
  ai?: AiRuntimeConfig;
  actorType: 'user' | 'token' | 'system';
  actorId: string;
  demo?: boolean;
}

export interface GenerateSuggestionInput {
  source: AiSuggestionSource;
  rulesetId?: string;
  connectorId?: string;
  provider?: AiProviderName;
  /** Inbound CaseLoop handoff context; avoids a second outbound cluster fetch. */
  clusterContext?: Record<string, unknown>;
}

async function tenantProvider(db: Database, tenantId: string): Promise<AiProviderName | undefined> {
  const row = await db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [tenantId],
  );
  try {
    const parsed = JSON.parse(row?.settings_json ?? '{}') as { ai_provider?: unknown };
    return parsed.ai_provider === 'workers_ai' || parsed.ai_provider === 'openai_compatible'
      ? parsed.ai_provider
      : undefined;
  } catch {
    return undefined;
  }
}

export function mapAiError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof AiGenerationError) {
    const status =
      error.code === 'ai_timeout' ? 504 : error.code === 'ai_invalid_response' ? 502 : 502;
    return new AppError(error.code, status, error.message);
  }
  return new AppError('upstream_error', 502, 'AI provider request failed');
}

function storedRules(validated: ReturnType<typeof validateAiRules>): StoredAiRule[] {
  return validated.rules.map((rule) => ({
    index: rule.index,
    type: rule.type,
    match: rule.match,
    priority: rule.priority,
    payload: rule.payload,
    confidence: rule.confidence,
    needs_review: rule.needs_review,
    reason: rule.reason,
    source_case_id: rule.source_case_id,
  }));
}

export async function generateSuggestion(
  runtime: AiServiceRuntime,
  input: GenerateSuggestionInput,
): Promise<AiSuggestionRecord & { provider_latency_ms: number; provider_usage?: { input: number; output: number } }> {
  const tenantAiProvider = await tenantProvider(runtime.db, runtime.tenantId);
  const provider = resolveAiProvider(
    runtime.ai,
    tenantAiProvider,
    input.provider,
  );
  if (!provider) {
    throw new AppError(
      'ai_not_configured',
      409,
      'AI provider is not configured; the manual rule drawer remains available',
    );
  }

  const threshold = reviewThreshold(runtime.ai);
  const suggestionId = newSuggestionId();
  let cluster: Record<string, unknown> | undefined;
  if (input.source.type === 'cluster') {
    if (input.clusterContext) {
      cluster = input.clusterContext;
    } else if (runtime.demo) {
      cluster = demoClusterById(input.source.cluster_id ?? '') as unknown as
        | Record<string, unknown>
        | undefined;
      if (!cluster) {
        throw new AppError('not_found', 404, 'Demo cluster not found');
      }
    } else {
      cluster = await fetchCaseLoopCluster(runtime, input.source.cluster_id);
    }
  }

  await insertSuggestion(runtime.db, {
    id: suggestionId,
    tenantId: runtime.tenantId,
    source: input.source,
    rulesetId: input.rulesetId ?? null,
    provider: provider.name,
    model: provider.model,
    status: 'draft',
    rules: [],
    warnings: [],
    createdBy: runtime.actorId,
    now: runtime.now,
  });

  const prompt = buildSuggestionPrompt(input.source, {
    cluster,
    rulesetId: input.rulesetId,
    connectorId: input.connectorId,
  });

  try {
    const result = await provider.generateStructured({
      system: prompt.system,
      user: prompt.user,
      schema: AiRulesEnvelopeSchema,
      maxTokens: 1600,
      temperature: 0.1,
    });
    const validation = validateAiRules(result.data.rules, { threshold });
    const warnings = [
      ...prompt.warnings,
      ...validation.warnings.map(
        (warning) => `${warning.code}:${warning.index}:${warning.message}`,
      ),
    ];
    if (validation.rules.length === 0) {
      await updateSuggestion(runtime.db, runtime.tenantId, suggestionId, {
        status: 'failed',
        warnings,
        rules: [],
        confidenceMax: 0,
      });
      throw new AppError('ai_invalid_rule', 422, 'The model did not return any valid rule', {
        warnings,
        failures: validation.warnings,
      });
    }
    const rules = storedRules(validation);
    const confidenceMax = Math.max(...rules.map((rule) => rule.confidence));
    const row = await updateSuggestion(runtime.db, runtime.tenantId, suggestionId, {
      status: 'ready',
      rules,
      warnings,
      confidenceMax,
    });
    return {
      ...mapSuggestion(row),
      provider_latency_ms: result.latencyMs,
      ...(result.usage ? { provider_usage: result.usage } : {}),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const mapped = mapAiError(error);
    await updateSuggestion(runtime.db, runtime.tenantId, suggestionId, {
      status: 'failed',
      warnings: [mapped.code],
    });
    throw mapped;
  }
}

export async function createPendingClusterSuggestion(
  runtime: AiServiceRuntime,
  input: {
    clusterId: string;
    rulesetId?: string;
    warning: string;
  },
): Promise<AiSuggestionRecord> {
  const row = await insertSuggestion(runtime.db, {
    id: newSuggestionId(),
    tenantId: runtime.tenantId,
    source: { type: 'cluster', cluster_id: input.clusterId },
    rulesetId: input.rulesetId ?? null,
    provider: 'none',
    model: 'none',
    status: 'draft',
    rules: [],
    warnings: [input.warning],
    createdBy: runtime.actorId,
    now: runtime.now,
  });
  return mapSuggestion(row);
}

export async function latestSuggestionForCluster(
  runtime: AiServiceRuntime,
  clusterId: string,
): Promise<AiSuggestionRecord | null> {
  const row = await runtime.db.get<import('./store.js').AiSuggestionRow>(
    `select * from ai_suggestions
      where tenant_id = ? and source_cluster_id = ?
      order by created_at desc, id desc limit 1`,
    [runtime.tenantId, clusterId],
  );
  return row ? mapSuggestion(row) : null;
}

