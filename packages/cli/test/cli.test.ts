import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/index.js';

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function makeFetch(response: unknown = { data: { ok: true } }) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: String(init?.method ?? 'GET'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { calls, fetchImpl };
}

async function run(args: string[], response?: unknown) {
  const { calls, fetchImpl } = makeFetch(response);
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { RULEPILOT_BASE_URL: 'https://rp.test', RULEPILOT_TOKEN: 'rpt_cli' }, {
    fetchImpl,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, calls, out: out.join(''), err: err.join('') };
}

describe('rp CLI', () => {
  it('drafts a rule through the Action registry', async () => {
    const result = await run([
      'rule',
      'draft',
      '--ruleset',
      'rs_main',
      '--type',
      'pin',
      '--match-mode',
      'exact',
      '--pattern',
      'iphone16pro',
      '--payload',
      '{"pins":[{"item_id":"sku_16p","position":1}]}',
    ]);
    expect(result.code).toBe(0);
    expect(result.calls[0]).toMatchObject({
      url: 'https://rp.test/api/actions/rule.create',
      method: 'POST',
      body: {
        ruleset_id: 'rs_main',
        type: 'pin',
        match: { mode: 'exact', pattern: 'iphone16pro' },
        payload: { pins: [{ item_id: 'sku_16p', position: 1 }] },
      },
    });
  });

  it('validates conflicts', async () => {
    const result = await run(['validate', '--ruleset', 'rs_main']);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.url).toBe('https://rp.test/api/actions/ruleset.validate');
    expect(result.calls[0]?.body).toEqual({ ruleset_id: 'rs_main' });
  });

  it('simulates a sandbox preview', async () => {
    const result = await run(['simulate', '--ruleset', 'rs_main', '--query', 'iphone16pro', '--top-k', '10']);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.url).toBe('https://rp.test/api/actions/workbench.searchPreview');
    expect(result.calls[0]?.body).toEqual({
      ruleset_id: 'rs_main',
      query: 'iphone16pro',
      top_k: 10,
    });
  });

  it('submits a QueryJudge gate with inline queries', async () => {
    const result = await run([
      'gate',
      'submit',
      '--version',
      'rp-main-v1',
      '--mode',
      'hybrid_async',
      '--queries',
      '[{"query":"iphone16pro","role":"target"}]',
    ]);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.url).toBe('https://rp.test/api/actions/release.submitGate');
    expect(result.calls[0]?.body).toMatchObject({
      ruleset_version: 'rp-main-v1',
      mode: 'hybrid_async',
      queries: [{ query: 'iphone16pro', role: 'target' }],
    });
  });

  it('creates a release snapshot', async () => {
    const result = await run(['release', 'create', '--ruleset', 'rs_main', '--target', 'trafficlab']);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.url).toBe('https://rp.test/api/actions/release.create');
    expect(result.calls[0]?.body).toEqual({ ruleset_id: 'rs_main', target: 'trafficlab' });
  });

  it('publishes to TrafficLab and requests production approval', async () => {
    const publish = await run(['publish', 'experiment', '--version', 'rp-main-v1', '--experiment-id', 'exp_1']);
    expect(publish.code).toBe(0);
    expect(publish.calls[0]?.body).toEqual({
      ruleset_version: 'rp-main-v1',
      target: 'trafficlab',
      experiment_id: 'exp_1',
    });

    const approval = await run(['approval', 'request', '--version', 'rp-main-v1']);
    expect(approval.code).toBe(0);
    expect(approval.calls[0]?.url).toBe('https://rp.test/api/actions/release.requestApproval');
  });

  it('rolls a release back', async () => {
    const result = await run(['rollback', '--ruleset', 'rs_main', '--to', 'rp-main-v1']);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.url).toBe('https://rp.test/api/actions/release.rollback');
    expect(result.calls[0]?.body).toEqual({ ruleset_id: 'rs_main', target_version: 'rp-main-v1' });
  });

  it('adds blocklist entries and publishes emergency changes', async () => {
    const add = await run([
      'blocklist',
      'add',
      '--dimension',
      'blocked_item',
      '--value',
      'sku_bad_1',
      '--reason',
      '违规商品下架',
    ]);
    expect(add.code).toBe(0);
    expect(add.calls[0]?.url).toBe('https://rp.test/api/actions/blocklist.add');
    expect(add.calls[0]?.body).toEqual({
      dimension: 'blocked_item',
      value: 'sku_bad_1',
      reason: '违规商品下架',
    });

    const emergency = await run([
      'blocklist',
      'emergency',
      '--reason',
      '批量紧急拦截',
      '--changes',
      '[{"action":"add","dimension":"blocked_query","value":"bad"}]',
    ]);
    expect(emergency.code).toBe(0);
    expect(emergency.calls[0]?.url).toBe('https://rp.test/api/actions/blocklist.publishEmergency');
    expect(emergency.calls[0]?.body).toMatchObject({
      reason: '批量紧急拦截',
      changes: [{ action: 'add', dimension: 'blocked_query', value: 'bad' }],
    });
  });

  it('prints structured errors and returns a non-zero exit code', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: 'forbidden', message: 'nope' } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const err: string[] = [];
    const code = await runCli(['validate', '--ruleset', 'rs_main'], {}, {
      fetchImpl,
      stdout: () => undefined,
      stderr: (text) => err.push(text),
    });
    expect(code).toBe(1);
    expect(err.join('')).toContain('forbidden');
  });

  it('rejects unknown commands', async () => {
    const result = await run(['nope']);
    expect(result.code).toBe(2);
    expect(result.err).toContain('Unknown command');
  });
});
