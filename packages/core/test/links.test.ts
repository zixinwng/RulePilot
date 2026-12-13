import { describe, expect, it, vi } from 'vitest';
import { createTestContext, readData, readError } from './helpers.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('sister links', () => {
  it('creates a link with an encrypted token and masks it on read', async () => {
    const ctx = await createTestContext();
    const created = await ctx.action('link.create', {
      type: 'caseloop',
      name: 'CaseLoop',
      endpoint: 'https://caseloop.test',
      token: 'link-secret',
    });
    expect(created.status).toBe(201);
    const link = await readData<{ id: string; has_token: boolean; config: Record<string, unknown> }>(created);
    expect(link.has_token).toBe(true);
    expect(JSON.stringify(link)).not.toContain('link-secret');
    expect(JSON.stringify(link)).not.toContain('v1:');

    const listed = await ctx.action('link.list');
    const list = await readData<{ items: Array<Record<string, unknown>> }>(listed);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.has_token).toBe(true);
    ctx.close();
  });

  it('allows only one enabled link per type and permits disabled duplicates', async () => {
    const ctx = await createTestContext();
    expect(
      (await ctx.action('link.create', { type: 'trafficlab', name: 'TL', endpoint: 'https://tl.test' })).status,
    ).toBe(201);
    const duplicate = await ctx.action('link.create', {
      type: 'trafficlab',
      name: 'TL 2',
      endpoint: 'https://tl2.test',
    });
    expect(duplicate.status).toBe(409);
    expect((await readError(duplicate)).code).toBe('duplicate_link_type');

    const disabled = await ctx.action('link.create', {
      type: 'trafficlab',
      name: 'TL disabled',
      endpoint: 'https://tl3.test',
      enabled: false,
    });
    expect(disabled.status).toBe(201);
    ctx.close();
  });

  it('validates QueryJudge gate_project_id and TrafficLab all_decisions', async () => {
    const ctx = await createTestContext();
    const missingProject = await ctx.action('link.create', {
      type: 'queryjudge',
      name: 'QJ',
      endpoint: 'https://qj.test',
    });
    expect(missingProject.status).toBe(400);
    expect((await readError(missingProject)).code).toBe('invalid_params');

    const validProject = await ctx.action('link.create', {
      type: 'queryjudge',
      name: 'QJ',
      endpoint: 'https://qj.test',
      config: { gate_project_id: 'proj_1' },
    });
    expect(validProject.status).toBe(201);

    const badDecisions = await ctx.action('link.create', {
      type: 'trafficlab',
      name: 'TL',
      endpoint: 'https://tl.test',
      config: { all_decisions: 'yes' },
    });
    expect(badDecisions.status).toBe(400);
    ctx.close();
  });

  it('records health success without rewriting the stored configuration', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({ ok: true }));
    const ctx = await createTestContext({ fetchImpl });
    const created = await ctx.action('link.create', {
      type: 'queryjudge',
      name: 'QJ',
      endpoint: 'https://qj.test',
      token: 'health-token',
      config: { gate_project_id: 'proj_1' },
    });
    const link = await readData<{ id: string }>(created);

    const tested = await ctx.action('link.test', { id: link.id });
    expect(tested.status).toBe(200);
    const result = await readData<{ status: string; last_checked_at: string }>(tested);
    expect(result.status).toBe('connected');
    expect(result.last_checked_at).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer health-token');

    const row = await ctx.db.get<{ config_json: string; token_encrypted: string; status: string }>(
      'select config_json, token_encrypted, status from sister_links where id = ?',
      [link.id],
    );
    expect(JSON.parse(row!.config_json)).toEqual({ gate_project_id: 'proj_1' });
    expect(row!.token_encrypted.startsWith('v1:')).toBe(true);
    expect(row!.status).toBe('connected');
    ctx.close();
  });

  it('records health failure without losing configuration', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'down' }, 503));
    const ctx = await createTestContext({ fetchImpl });
    const created = await ctx.action('link.create', {
      type: 'caseloop',
      name: 'CL',
      endpoint: 'https://cl.test',
      token: 'keep-me',
    });
    const link = await readData<{ id: string }>(created);
    const tested = await ctx.action('link.test', { id: link.id });
    expect(tested.status).toBe(200);
    const result = await readData<{ status: string }>(tested);
    expect(result.status).toBe('error');

    const row = await ctx.db.get<{ token_encrypted: string; status: string }>(
      'select token_encrypted, status from sister_links where id = ?',
      [link.id],
    );
    expect(row!.token_encrypted.startsWith('v1:')).toBe(true);
    expect(row!.status).toBe('error');
    ctx.close();
  });
});
