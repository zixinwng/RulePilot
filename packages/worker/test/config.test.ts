import { describe, expect, it } from 'vitest';
import { resolveAiProvider } from '@rulepilot/core';
import { workerAiConfig, workerDemoConfig, type WorkerEnv } from '../src/index.js';

function env(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: {} as WorkerEnv['DB'],
    RULEPILOT_ENCRYPTION_KEY: 'x',
    ...overrides,
  };
}

describe('worker runtime configuration', () => {
  it('uses the AI binding when no explicit provider is set', () => {
    const binding = { run: async () => ({}) };
    const config = workerAiConfig(env({ AI: binding }));
    expect(config?.binding).toBe(binding);
    expect(resolveAiProvider(config)?.name).toBe('workers_ai');
  });

  it('respects an explicit OpenAI-compatible provider with fallback credentials', () => {
    const config = workerAiConfig(
      env({
        RULEPILOT_AI_PROVIDER: 'openai_compatible',
        RULEPILOT_AI_BASE_URL: 'https://api.openai.com/v1',
        RULEPILOT_AI_API_KEY: 'sk-test',
        RULEPILOT_AI_MODEL: 'gpt-4o-mini',
      }),
    );
    expect(resolveAiProvider(config)).toMatchObject({
      name: 'openai_compatible',
      model: 'gpt-4o-mini',
    });
  });

  it('enables demo mode only when the flag is true', () => {
    expect(workerDemoConfig(env())).toBeUndefined();
    expect(
      workerDemoConfig(
        env({
          RULEPILOT_DEMO_MODE: 'true',
          RULEPILOT_DEMO_TENANT_SLUG: 'demo',
          RULEPILOT_DEMO_SEED_VERSION: '2026-12-13.1',
        }),
      ),
    ).toMatchObject({
      enabled: true,
      tenantSlug: 'demo',
      seedVersion: '2026-12-13.1',
    });
  });
});
