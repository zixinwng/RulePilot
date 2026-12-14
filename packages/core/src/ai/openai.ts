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

export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export interface OpenAiProviderOptions {
  baseUrl: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface OpenAiChatResponse {
  choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function contentOf(response: OpenAiChatResponse): string {
  const content = response.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => part.text ?? '').join('');
  }
  return '';
}

export function createOpenAiProvider(options: OpenAiProviderOptions): AiProvider {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const model = options.model ?? DEFAULT_OPENAI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  async function call<T>(request: AiStructuredRequest<T>): Promise<AiStructuredResult<T>> {
    const startedAt = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { signal, clear } = timeoutSignal(timeoutMs, request.signal);
      try {
        const response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: request.system },
              { role: 'user', content: request.user },
            ],
            temperature: request.temperature ?? 0.1,
            max_tokens: request.maxTokens ?? 1600,
            response_format: { type: 'json_object' },
          }),
          signal,
        });
        const text = await response.text();
        if (!response.ok) {
          if (response.status >= 500 && attempt === 0) {
            lastError = new AiGenerationError(
              'upstream_error',
              `OpenAI-compatible endpoint responded ${response.status}`,
            );
            continue;
          }
          throw new AiGenerationError(
            'upstream_error',
            `OpenAI-compatible endpoint responded ${response.status}`,
          );
        }
        let body: OpenAiChatResponse;
        try {
          body = JSON.parse(text) as OpenAiChatResponse;
        } catch {
          throw new AiGenerationError('ai_invalid_response', 'OpenAI-compatible response is not JSON');
        }
        const raw = extractJsonObject(contentOf(body));
        const data = validateWithSchema(request.schema, raw);
        return {
          data,
          usage: body.usage
            ? {
                input: body.usage.prompt_tokens ?? 0,
                output: body.usage.completion_tokens ?? 0,
              }
            : undefined,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      } catch (error) {
        if (error instanceof AiGenerationError) {
          if (error.code === 'upstream_error' && attempt === 0) {
            lastError = error;
            continue;
          }
          throw error;
        }
        const name = (error as { name?: string } | undefined)?.name;
        if (name === 'AbortError') {
          throw new AiGenerationError('ai_timeout', 'AI provider timed out');
        }
        if (attempt === 0) {
          lastError = error;
          continue;
        }
        throw new AiGenerationError(
          'upstream_error',
          error instanceof Error ? error.message : 'AI provider request failed',
        );
      } finally {
        clear();
      }
    }
    if (lastError instanceof AiGenerationError) throw lastError;
    throw new AiGenerationError('upstream_error', 'AI provider request failed');
  }

  return { name: 'openai_compatible', model, generateStructured: call };
}
