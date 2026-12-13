import { createApiClient, ApiClientError } from '@rulepilot/api-client';
import type { InjectionKey } from 'vue';
import { inject } from 'vue';

export type Api = ReturnType<typeof createApiClient>;
export { ApiClientError };

const baseUrl = (import.meta.env?.VITE_API_BASE_URL as string | undefined) ?? '';
let current: Api = createApiClient({ baseUrl });

export const API_KEY: InjectionKey<Api> = Symbol('rulepilot-api');

export function setApi(api: Api): void {
  current = api;
}

export function getApi(): Api {
  return current;
}

export function useApi(): Api {
  return inject(API_KEY, current);
}

export function messageOf(error: unknown): string {
  if (error instanceof ApiClientError) return `${error.message} (${error.code})`;
  if (error instanceof Error) return error.message;
  return '未知错误';
}

export function codeOf(error: unknown): string | null {
  if (error instanceof ApiClientError) return error.code;
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}
