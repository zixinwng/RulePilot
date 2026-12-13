import { describe, expect, it, vi } from 'vitest';
import { MCP_TOOLS, createMcpServer } from '../src/index.js';

interface Call {
  url: string;
  body: unknown;
}

function makeFetch(response: unknown = { data: { ok: true } }) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { calls, fetchImpl };
}

function server(scopes: string[] = ['mcp:agent', 'rules:write']) {
  const { calls, fetchImpl } = makeFetch({ data: { ok: true } });
  const mcp = createMcpServer({
    baseUrl: 'https://rp.test',
    token: 'rpt_agent',
    scopes: scopes as never,
    fetchImpl,
  });
  return { mcp, calls };
}

describe('rulepilot-mcp', () => {
  it('exposes exactly the eight Batch 3 tools', () => {
    expect(MCP_TOOLS).toEqual([
      'rulepilot_list_clusters',
      'rulepilot_draft_rule',
      'rulepilot_validate_conflicts',
      'rulepilot_simulate',
      'rulepilot_submit_qj_gate',
      'rulepilot_publish_experiment',
      'rulepilot_request_production_approval',
      'rulepilot_rollback',
    ]);
    const { mcp } = server();
    expect(mcp.toolDefinitions.map((tool) => tool.name)).toEqual([...MCP_TOOLS]);
    for (const definition of mcp.toolDefinitions) {
      expect(definition.inputSchema).toMatchObject({ type: 'object' });
    }
  });

  it('maps tool calls onto the Action registry', async () => {
    const cases: Array<[string, Record<string, unknown>, string, Record<string, unknown>]> = [
      ['rulepilot_list_clusters', { limit: 5 }, 'caseloop.listClusters', { limit: 5 }],
      [
        'rulepilot_draft_rule',
        {
          ruleset_id: 'rs_main',
          type: 'pin',
          match: { mode: 'exact', pattern: 'q' },
          payload: { pins: [{ item_id: 'sku_1', position: 1 }] },
        },
        'rule.create',
        {
          ruleset_id: 'rs_main',
          type: 'pin',
          match: { mode: 'exact', pattern: 'q' },
          payload: { pins: [{ item_id: 'sku_1', position: 1 }] },
        },
      ],
      ['rulepilot_validate_conflicts', { ruleset_id: 'rs_main' }, 'ruleset.validate', { ruleset_id: 'rs_main' }],
      ['rulepilot_simulate', { ruleset_id: 'rs_main', query: 'q' }, 'workbench.searchPreview', {}],
      [
        'rulepilot_submit_qj_gate',
        { ruleset_version: 'rp-main-v1', mode: 'fast_llm' },
        'release.submitGate',
        { ruleset_version: 'rp-main-v1', mode: 'fast_llm' },
      ],
      [
        'rulepilot_publish_experiment',
        { ruleset_version: 'rp-main-v1' },
        'release.publish',
        { ruleset_version: 'rp-main-v1', target: 'trafficlab' },
      ],
      [
        'rulepilot_request_production_approval',
        { ruleset_version: 'rp-main-v1' },
        'release.requestApproval',
        { ruleset_version: 'rp-main-v1' },
      ],
      [
        'rulepilot_rollback',
        { ruleset_id: 'rs_main', target_version: 'rp-main-v1' },
        'release.rollback',
        { ruleset_id: 'rs_main', target_version: 'rp-main-v1' },
      ],
    ];

    for (const [tool, args, action, expected] of cases) {
      const { mcp, calls } = server(['rules:write']);
      await mcp.callTool(tool, args);
      expect(calls[0]?.url).toBe(`https://rp.test/api/actions/${action}`);
      expect(calls[0]?.body).toMatchObject(expected);
    }
  });

  it('forbids mcp:agent tokens from production rollback', async () => {
    const { mcp, calls } = server(['mcp:agent', 'rules:write']);
    await expect(mcp.callTool('rulepilot_rollback', { ruleset_id: 'rs_main' })).rejects.toMatchObject({
      code: 'production_publish_requires_human',
    });
    expect(calls).toHaveLength(0);
  });

  it('answers JSON-RPC initialize, tools/list, and tools/call', async () => {
    const { mcp } = server(['rules:write']);
    const init = (await mcp.handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' })) as {
      result: { serverInfo: { name: string }; capabilities: { tools: unknown } };
    };
    expect(init.result.serverInfo.name).toBe('rulepilot-mcp');
    expect(init.result.capabilities).toHaveProperty('tools');

    const list = (await mcp.handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(list.result.tools).toHaveLength(8);

    const call = (await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'rulepilot_validate_conflicts', arguments: { ruleset_id: 'rs_main' } },
    })) as { result: { content: Array<{ type: string; text: string }> } };
    expect(call.result.content[0]?.type).toBe('text');
    expect(JSON.parse(call.result.content[0]!.text)).toEqual({ ok: true });
  });

  it('serves the same JSON-RPC over HTTP', async () => {
    const { mcp } = server(['rules:write']);
    const response = await mcp.handleHttpRequest(
      new Request('https://rp.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { result: { tools: unknown[] } };
    expect(body.result.tools).toHaveLength(8);
  });
});
