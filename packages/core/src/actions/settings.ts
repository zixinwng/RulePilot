import { z } from 'zod';
import type { ActionContext, ActionRegistry } from './registry.js';

export interface TenantReleaseSettings {
  require_qj_gate_for_production: boolean;
  require_two_person_approval: boolean;
}

const DEFAULTS: TenantReleaseSettings = {
  require_qj_gate_for_production: false,
  require_two_person_approval: true,
};

const updateSchema = z
  .object({
    require_qj_gate_for_production: z.boolean().optional(),
    require_two_person_approval: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.require_qj_gate_for_production !== undefined ||
      value.require_two_person_approval !== undefined,
    { message: 'Provide at least one setting to update' },
  );

async function loadSettings(ctx: ActionContext): Promise<TenantReleaseSettings> {
  const row = await ctx.db.get<{ settings_json: string }>(
    'select settings_json from tenants where id = ?',
    [ctx.tenantId],
  );
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(row?.settings_json ?? '{}') as Record<string, unknown>;
  } catch {
    stored = {};
  }
  return {
    require_qj_gate_for_production:
      typeof stored.require_qj_gate_for_production === 'boolean'
        ? stored.require_qj_gate_for_production
        : DEFAULTS.require_qj_gate_for_production,
    require_two_person_approval:
      typeof stored.require_two_person_approval === 'boolean'
        ? stored.require_two_person_approval
        : DEFAULTS.require_two_person_approval,
  };
}

export function registerTenantActions(registry: ActionRegistry): void {
  registry.register({
    name: 'tenant.getSettings',
    roles: ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'],
    input: z.object({}),
    async handler(_input, ctx) {
      return loadSettings(ctx);
    },
  });

  registry.register({
    name: 'tenant.updateSettings',
    roles: ['tenant_admin'],
    requiresHuman: true,
    input: updateSchema,
    audit: {
      action: 'tenant.updateSettings',
      targetType: 'tenant',
      targetId: (_result) => null,
      detail: (result) => ({ settings: result }),
    },
    async handler(input, ctx) {
      const current = await loadSettings(ctx);
      const next: TenantReleaseSettings = {
        ...current,
        ...(input.require_qj_gate_for_production !== undefined
          ? { require_qj_gate_for_production: input.require_qj_gate_for_production }
          : {}),
        ...(input.require_two_person_approval !== undefined
          ? { require_two_person_approval: input.require_two_person_approval }
          : {}),
      };
      const row = await ctx.db.get<{ settings_json: string }>(
        'select settings_json from tenants where id = ?',
        [ctx.tenantId],
      );
      let stored: Record<string, unknown> = {};
      try {
        stored = JSON.parse(row?.settings_json ?? '{}') as Record<string, unknown>;
      } catch {
        stored = {};
      }
      await ctx.db.run('update tenants set settings_json = ? where id = ?', [
        JSON.stringify({ ...stored, ...next }),
        ctx.tenantId,
      ]);
      return next;
    },
  });
}
