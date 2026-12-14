import {
  AiGenerationError,
  DEFAULT_AI_TIMEOUT_MS,
  extractJsonObject,
  timeoutSignal,
  validateWithSchema,
  type AiProvider,
  type AiStructuredRequest,
  type AiStructuredResult,
} from './provider.js';

export const DEFAULT_WORKERS_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct';

export interface WorkersAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface WorkersAiProviderOptions {
  binding: WorkersAiBinding;
  model?: string;
  timeoutMs?: number;
}

function unwrap(response: unknown): unknown {
  if (response && typeof response === 'object' && 'response' in response) {
    return (response as { response: unknown }).response;
  }
  return response;
}

export function createWorkersAiProvider(options: WorkersAiProviderOptions): AiProvider {
  const model = options.model ?? DEFAULT_WORKERS_AI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;

  async function call<T>(request: AiStructuredRequest<T>): Promise<AiStructuredResult<T>> {
    const startedAt = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { signal, clear } = timeoutSignal(timeoutMs, request.signal);
      try {
        const pending = options.binding.run(model, {
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
          temperature: request.temperature ?? 0.1,
          max_tokens: request.maxTokens ?? 1600,
          response_format: { type: 'json_object' },
        });
        const response = await new Promise<unknown>((resolve, reject) => {
          const onAbort = () => reject(Object.assign(new Error('timed out'), { name: 'AbortError' }));
          signal.addEventListener('abort', onAbort, { once: true });
          pending.then(
            (value) => {
              signal.removeEventListener('abort', onAbort);
              resolve(value);
            },
            (error) => {
              signal.removeEventListener('abort', onAbort);
              reject(error);
            },
          );
        });
        const data = validateWithSchema(request.schema, extractJsonObject(unwrap(response)));
        return { data, latencyMs: Math.max(0, Date.now() - startedAt) };
      } catch (error) {
        if (error instanceof AiGenerationError) throw error;
        const name = (error as { name?: string } | undefined)?.name;
        if (name === 'AbortError') {
          throw new AiGenerationError('ai_timeout', 'Workers AI timed out');
        }
        if (attempt === 0) {
          lastError = error;
          continue;
        }
        throw new AiGenerationError(
          'upstream_error',
          error instanceof Error ? error.message : 'Workers AI request failed',
        );
      } finally {
        clear();
      }
    }
    if (lastError instanceof AiGenerationError) throw lastError;
    throw new AiGenerationError('upstream_error', 'Workers AI request failed');
  }

  return { name: 'workers_ai', model, generateStructured: call };
}
