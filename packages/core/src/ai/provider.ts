import type { ZodType } from 'zod';
import { createOpenAiProvider } from './openai.js';
import { createWorkersAiProvider, type WorkersAiBinding } from './workers-ai.js';

export type AiProviderName = 'workers_ai' | 'openai_compatible';

export interface AiStructuredRequest<T> {
  system: string;
  user: string;
  schema: ZodType<T>;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface AiUsage {
  input: number;
  output: number;
}

export interface AiStructuredResult<T> {
  data: T;
  usage?: AiUsage;
  latencyMs: number;
}

export interface AiProvider {
  readonly name: AiProviderName;
  readonly model: string;
  generateStructured<T>(request: AiStructuredRequest<T>): Promise<AiStructuredResult<T>>;
}

export interface AiRuntimeConfig {
  provider?: AiProviderName;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  binding?: WorkersAiBinding;
  timeoutMs?: number;
  reviewThreshold?: number;
  /** Test/embedding hook: use a concrete provider without network configuration. */
  providerImpl?: AiProvider;
  fetchImpl?: typeof fetch;
}

export const DEFAULT_AI_TIMEOUT_MS = 20_000;
export const DEFAULT_REVIEW_THRESHOLD = 0.6;

export class AiGenerationError extends Error {
  readonly code: 'ai_timeout' | 'ai_invalid_response' | 'upstream_error';

  constructor(code: AiGenerationError['code'], message: string) {
    super(message);
    this.name = 'AiGenerationError';
    this.code = code;
  }
}

export function reviewThreshold(config?: AiRuntimeConfig): number {
  const value = config?.reviewThreshold;
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : DEFAULT_REVIEW_THRESHOLD;
}

function selectName(
  config: AiRuntimeConfig,
  tenantProvider?: AiProviderName,
  requestProvider?: AiProviderName,
): AiProviderName | undefined {
  const explicit = requestProvider ?? tenantProvider ?? config.provider;
  if (explicit) return explicit;
  if (config.binding) return 'workers_ai';
  if (config.baseUrl && config.apiKey) return 'openai_compatible';
  return undefined;
}

export function resolveAiProvider(
  config: AiRuntimeConfig | undefined,
  tenantProvider?: AiProviderName,
  requestProvider?: AiProviderName,
): AiProvider | null {
  if (!config && !requestProvider && !tenantProvider) return null;
  const runtime = config ?? {};
  if (runtime.providerImpl) return runtime.providerImpl;
  const name = selectName(runtime, tenantProvider, requestProvider);
  if (!name) return null;
  if (name === 'workers_ai') {
    if (!runtime.binding) return null;
    return createWorkersAiProvider({
      binding: runtime.binding,
      model: runtime.model,
      timeoutMs: runtime.timeoutMs,
    });
  }
  if (!runtime.baseUrl || !runtime.apiKey) return null;
  return createOpenAiProvider({
    baseUrl: runtime.baseUrl,
    apiKey: runtime.apiKey,
    model: runtime.model,
    timeoutMs: runtime.timeoutMs,
    fetchImpl: runtime.fetchImpl,
  });
}

/** Extracts a JSON object from a model response that may be wrapped in prose or fences. */
export function extractJsonObject(value: unknown): unknown {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') {
    throw new AiGenerationError('ai_invalid_response', 'Model response is not JSON');
  }
  const text = value.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1]!.trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new AiGenerationError('ai_invalid_response', 'Model response is not a JSON object');
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as unknown;
  } catch {
    throw new AiGenerationError('ai_invalid_response', 'Model response is not valid JSON');
  }
}

export function validateWithSchema<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AiGenerationError(
      'ai_invalid_response',
      `Model response does not match the expected schema: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'} ${issue.message}`)
        .join('; ')}`,
    );
  }
  return parsed.data;
}

export function timeoutSignal(
  timeoutMs: number,
  outer?: AbortSignal,
): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}
