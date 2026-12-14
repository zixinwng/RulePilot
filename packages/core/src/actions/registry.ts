import type { ZodType } from 'zod';
import type { Database } from '../db/types.js';
import type { Encryption } from '../crypto.js';
import type { Actor, Role, Scope } from '../auth/types.js';
import type { AiRuntimeConfig } from '../ai/provider.js';
import { assertDemoActionAllowed, resolveDemoRuntime, type DemoRuntime } from '../demo/guard.js';
import { AppError, isAppError } from '../errors.js';
import { appendAudit } from './audit.js';

export interface ActionRuntime {
  db: Database;
  now: Date;
  encryption?: Encryption;
  fetchImpl?: typeof fetch;
  publicBaseUrl?: string;
  ai?: AiRuntimeConfig;
  demo?: DemoRuntime;
}

export interface ActionContext extends ActionRuntime {
  actor: Actor;
  tenantId: string;
}

export interface ActionDefinition<Input = unknown, Output = unknown> {
  name: string;
  input: ZodType<Input>;
  roles?: Role[];
  scopes?: Scope[];
  requiresHuman?: boolean;
  handler: (input: Input, ctx: ActionContext) => Promise<Output>;
  audit?: {
    action?: string;
    targetType?: string;
    targetId?: (result: Output) => string | null | undefined;
    detail?: (result: Output) => Record<string, unknown>;
  };
}

export class ActionRegistry {
  private readonly actions = new Map<string, ActionDefinition<unknown, unknown>>();

  register<Input, Output>(definition: ActionDefinition<Input, Output>): void {
    if (this.actions.has(definition.name)) {
      throw new Error(`Action already registered: ${definition.name}`);
    }
    this.actions.set(definition.name, definition as ActionDefinition<unknown, unknown>);
  }

  names(): string[] {
    return [...this.actions.keys()].sort();
  }

  async dispatch(
    name: string,
    actor: Actor,
    input: unknown,
    runtime: ActionRuntime,
  ): Promise<unknown> {
    const definition = this.actions.get(name);
    if (!definition) {
      throw new AppError('not_found', 404, `Unknown action: ${name}`);
    }

    if (actor.type === 'token') {
      if (definition.requiresHuman) {
        throw new AppError(
          'production_publish_requires_human',
          403,
          'Agent tokens cannot approve, publish to production, or roll back production releases',
        );
      }
      const allowed = definition.scopes ?? [];
      const scopes = actor.scopes ?? [];
      if (!allowed.some((scope) => scopes.includes(scope))) {
        throw new AppError('forbidden_scope', 403, 'Token scope does not permit this action');
      }
    } else {
      if (definition.roles && !definition.roles.includes(actor.role as Role)) {
        throw new AppError('forbidden', 403, 'Role does not permit this action');
      }
    }

    await assertDemoActionAllowed(runtime.db, runtime.demo, actor, name, input);

    const parsed = definition.input.safeParse(input ?? {});
    if (!parsed.success) {
      throw new AppError('invalid_params', 400, 'Invalid parameters', {
        fieldErrors: parsed.error.flatten().fieldErrors,
      });
    }

    const context: ActionContext = { ...runtime, actor, tenantId: actor.tenantId };
    let result: unknown;
    try {
      result = await definition.handler(parsed.data, context);
    } catch (error) {
      if (isAppError(error)) throw error;
      if (isUniqueViolation(error)) {
        throw new AppError('conflict', 409, 'Resource already exists');
      }
      if (process.env.RULEPILOT_DEBUG === '1') {
        console.error(`Action ${name} failed:`, error);
      }
      throw new AppError('internal_error', 500, 'Internal server error');
    }

    if (definition.audit) {
      await appendAudit(runtime.db, {
        tenantId: actor.tenantId,
        actorType: actor.type,
        actorId: actor.id,
        action: definition.audit.action ?? name,
        targetType: definition.audit.targetType ?? null,
        targetId: definition.audit.targetId?.(result) ?? null,
        detail: definition.audit.detail?.(result) ?? {},
        now: runtime.now,
      });
    }

    return result;
  }
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const message = String((error as { message?: string }).message ?? '');
  const code = (error as { code?: string }).code;
  return (
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    message.includes('UNIQUE constraint failed') ||
    message.includes('duplicate key value')
  );
}
