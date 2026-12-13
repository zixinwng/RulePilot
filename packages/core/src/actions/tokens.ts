import { z } from 'zod';
import type { ActionRegistry } from './registry.js';
import type { Scope } from '../auth/types.js';
import { AppError, notFound } from '../errors.js';
import { randomId, randomToken, sha256Hex } from '../ids.js';
import { listAudit } from './audit.js';

const SCOPES = ['delivery:read', 'rules:write', 'mcp:agent'] as const;

interface TokenRow {
  id: string;
  tenant_id: string;
  name: string;
  token_hash: string;
  scopes_json: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export function mapToken(row: TokenRow) {
  return {
    id: row.id,
    name: row.name,
    scopes: safeScopes(row.scopes_json),
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
    created_at: row.created_at,
  };
}

export function safeScopes(value: string): Scope[] {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((scope): scope is Scope => SCOPES.includes(scope));
  } catch {
    return [];
  }
}

export function registerTokenActions(registry: ActionRegistry): void {
  registry.register({
    name: 'token.create',
    roles: ['tenant_admin'],
    input: z.object({
      name: z.string().trim().min(1).max(128),
      scopes: z.array(z.enum(SCOPES)).min(1),
    }),
    audit: {
      action: 'token.create',
      targetType: 'token',
      targetId: (result) => (result as { item: { id: string } }).item.id,
      detail: (result) => ({ scopes: (result as { item: { scopes: string[] } }).item.scopes }),
    },
    async handler(input, ctx) {
      const existing = await ctx.db.get<{ id: string }>(
        'select id from api_tokens where tenant_id = ? and name = ?',
        [ctx.tenantId, input.name],
      );
      if (existing) {
        throw new AppError('conflict', 409, 'A token with this name already exists');
      }
      const plaintext = randomToken('rpt');
      const id = randomId('tok');
      await ctx.db.run(
        `insert into api_tokens (id, tenant_id, name, token_hash, scopes_json, created_at)
         values (?, ?, ?, ?, ?, ?)`,
        [id, ctx.tenantId, input.name, sha256Hex(plaintext), JSON.stringify(input.scopes), ctx.now.toISOString()],
      );
      const row = await ctx.db.get<TokenRow>('select * from api_tokens where id = ? and tenant_id = ?', [
        id,
        ctx.tenantId,
      ]);
      return { token: plaintext, item: mapToken(row!) };
    },
  });

  registry.register({
    name: 'token.list',
    roles: ['tenant_admin'],
    input: z.object({}),
    async handler(_input, ctx) {
      const rows = await ctx.db.all<TokenRow>(
        'select * from api_tokens where tenant_id = ? order by created_at asc, id asc',
        [ctx.tenantId],
      );
      return { items: rows.map(mapToken) };
    },
  });

  registry.register({
    name: 'token.revoke',
    roles: ['tenant_admin'],
    input: z.object({ id: z.string().min(1) }),
    audit: { targetType: 'token', targetId: (result) => (result as { id: string }).id },
    async handler(input, ctx) {
      const row = await ctx.db.get<TokenRow>('select * from api_tokens where id = ? and tenant_id = ?', [
        input.id,
        ctx.tenantId,
      ]);
      if (!row) throw notFound('Token not found');
      if (!row.revoked_at) {
        await ctx.db.run('update api_tokens set revoked_at = ? where id = ? and tenant_id = ?', [
          ctx.now.toISOString(),
          input.id,
          ctx.tenantId,
        ]);
      }
      return { id: input.id, revoked: true };
    },
  });

  registry.register({
    name: 'audit.list',
    roles: ['tenant_admin', 'approver', 'safety_operator'],
    input: z.object({
      action: z.string().min(1).optional(),
      target_type: z.string().min(1).optional(),
      target_id: z.string().min(1).optional(),
      actor_id: z.string().min(1).optional(),
      from: z.string().min(1).optional(),
      to: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    async handler(input, ctx) {
      return listAudit(ctx.db, ctx.tenantId, input);
    },
  });
}
