import { pathToFileURL } from 'node:url';
import { ApiClientError, createApiClient, type ApiClientOptions } from '@rulepilot/api-client';
import type { Scope } from '@rulepilot/core/client';

export const MCP_TOOLS = [
  'rulepilot_list_clusters',
  'rulepilot_draft_rule',
  'rulepilot_validate_conflicts',
  'rulepilot_simulate',
  'rulepilot_submit_qj_gate',
  'rulepilot_publish_experiment',
  'rulepilot_request_production_approval',
  'rulepilot_rollback',
] as const;

export type McpToolName = (typeof MCP_TOOLS)[number];

export interface McpServerOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  scopes?: Scope[];
}

export interface McpToolDefinition {
  name: McpToolName;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export class McpToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'McpToolError';
    this.code = code;
  }
}

const TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'rulepilot_list_clusters',
    description: 'List CaseLoop problem clusters for rule drafting.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        sort: { type: 'string' },
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
    },
  },
  {
    name: 'rulepilot_draft_rule',
    description: 'Create a draft rule in a Rule Set.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleset_id: { type: 'string' },
        type: { type: 'string' },
        match: { type: 'object' },
        payload: { type: 'object' },
        priority: { type: 'number' },
      },
      required: ['ruleset_id', 'type', 'match', 'payload'],
    },
  },
  {
    name: 'rulepilot_validate_conflicts',
    description: 'Validate a Rule Set for blocking and warning conflicts.',
    inputSchema: {
      type: 'object',
      properties: { ruleset_id: { type: 'string' } },
      required: ['ruleset_id'],
    },
  },
  {
    name: 'rulepilot_simulate',
    description: 'Run a deterministic sandbox preview.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleset_id: { type: 'string' },
        query: { type: 'string' },
        connector_id: { type: 'string' },
        top_k: { type: 'number' },
      },
      required: ['ruleset_id', 'query'],
    },
  },
  {
    name: 'rulepilot_submit_qj_gate',
    description: 'Submit a pre-release QueryJudge gate.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleset_version: { type: 'string' },
        mode: { type: 'string', enum: ['fast_llm', 'hybrid_async'] },
        baseline_round_id: { type: 'string' },
        queries: { type: 'array' },
      },
      required: ['ruleset_version', 'mode'],
    },
  },
  {
    name: 'rulepilot_publish_experiment',
    description: 'Publish an immutable release to TrafficLab as an experiment.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleset_version: { type: 'string' },
        experiment_id: { type: 'string' },
      },
      required: ['ruleset_version'],
    },
  },
  {
    name: 'rulepilot_request_production_approval',
    description: 'Request human approval for a production release.',
    inputSchema: {
      type: 'object',
      properties: { ruleset_version: { type: 'string' }, note: { type: 'string' } },
      required: ['ruleset_version'],
    },
  },
  {
    name: 'rulepilot_rollback',
    description: 'Roll a Rule Set back to a prior stable version (human approvers only).',
    inputSchema: {
      type: 'object',
      properties: {
        ruleset_id: { type: 'string' },
        target_version: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['ruleset_id'],
    },
  },
];

function asRecord(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  return args as Record<string, unknown>;
}

const AGENT_FORBIDDEN_TOOLS = new Set<McpToolName>(['rulepilot_rollback']);

export interface McpServer {
  tools: readonly string[];
  toolDefinitions: McpToolDefinition[];
  client: ReturnType<typeof createApiClient>;
  callTool(name: string, args?: unknown): Promise<unknown>;
  handleRpc(request: unknown): Promise<unknown>;
  handleHttpRequest(request: Request): Promise<Response>;
}

export function createMcpServer(options: McpServerOptions): McpServer {
  const clientOptions: ApiClientOptions = {
    baseUrl: options.baseUrl,
    token: options.token,
    fetchImpl: options.fetchImpl,
  };
  const client = createApiClient(clientOptions);
  const scopes = options.scopes ?? [];

  async function callTool(name: string, args?: unknown): Promise<unknown> {
    if (!MCP_TOOLS.includes(name as McpToolName)) {
      throw new McpToolError('unknown_tool', `Unknown tool: ${name}`);
    }
    const tool = name as McpToolName;
    const input = asRecord(args);
    if (scopes.includes('mcp:agent') && AGENT_FORBIDDEN_TOOLS.has(tool)) {
      throw new McpToolError(
        'production_publish_requires_human',
        'Agent tokens cannot approve, publish to production, or roll back production releases',
      );
    }
    switch (tool) {
      case 'rulepilot_list_clusters':
        return client.action('caseloop.listClusters', input);
      case 'rulepilot_draft_rule':
        return client.action('rule.create', input);
      case 'rulepilot_validate_conflicts':
        return client.action('ruleset.validate', input);
      case 'rulepilot_simulate':
        return client.action('workbench.searchPreview', input);
      case 'rulepilot_submit_qj_gate':
        return client.action('release.submitGate', input);
      case 'rulepilot_publish_experiment':
        return client.action('release.publish', { ...input, target: 'trafficlab' });
      case 'rulepilot_request_production_approval':
        return client.action('release.requestApproval', input);
      case 'rulepilot_rollback':
        return client.action('release.rollback', input);
    }
    throw new McpToolError('unknown_tool', `Unknown tool: ${name}`);
  }

  async function handleRpc(request: unknown): Promise<unknown> {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }
    const message = request as { id?: unknown; method?: unknown; params?: unknown };
    const id = message.id ?? null;
    const method = message.method;
    if (typeof method !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
    }
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'rulepilot-mcp', version: '0.1.0' },
          capabilities: { tools: {} },
        },
      };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } };
    }
    if (method === 'tools/call') {
      const params = asRecord(message.params);
      const name = typeof params.name === 'string' ? params.name : '';
      try {
        const result = await callTool(name, params.arguments);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            isError: false,
          },
        };
      } catch (error) {
        const code = error instanceof McpToolError ? error.code : error instanceof ApiClientError ? error.code : 'internal_error';
        const messageText = error instanceof Error ? error.message : 'Tool call failed';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ code, message: messageText }) }],
            isError: true,
          },
        };
      }
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  async function handleHttpRequest(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Use POST for MCP JSON-RPC' }), {
        status: 405,
        headers: { 'content-type': 'application/json' },
      });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    }
    const result = await handleRpc(body);
    if (result === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  return {
    tools: MCP_TOOLS,
    toolDefinitions: TOOL_DEFINITIONS,
    client,
    callTool,
    handleRpc,
    handleHttpRequest,
  };
}

/** Minimal stdio transport: newline-delimited JSON-RPC 2.0. */
export function serveStdio(server: McpServer, input: NodeJS.ReadableStream, output: NodeJS.WritableStream): void {
  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        void server
          .handleRpc(JSON.parse(line))
          .then((response) => output.write(`${JSON.stringify(response)}\n`))
          .catch(() =>
            output.write(
              `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
            ),
          );
      }
      newline = buffer.indexOf('\n');
    }
  });
}

/** Minimal HTTP transport: POST `/mcp` with a JSON-RPC body. */
export async function serveHttp(server: McpServer, port: number): Promise<{ close: () => void }> {
  const http = await import('node:http');
  const listener = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let payload: unknown = null;
        try {
          payload = body ? JSON.parse(body) : null;
        } catch {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }),
          );
          return;
        }
        const result = await server.handleRpc(payload);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(result));
      })();
    });
  });
  await new Promise<void>((resolve) => listener.listen(port, resolve));
  return { close: () => listener.close() };
}

function scopesFromEnv(value: string | undefined): Scope[] {
  return (value ?? '')
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean) as Scope[];
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const server = createMcpServer({
    baseUrl: process.env.RULEPILOT_BASE_URL ?? 'http://localhost:8787',
    token: process.env.RULEPILOT_TOKEN ?? '',
    scopes: scopesFromEnv(process.env.RULEPILOT_SCOPES),
  });
  if (process.env.MCP_TRANSPORT === 'http') {
    const port = Number(process.env.MCP_PORT ?? 8790);
    serveHttp(server, port).then(() => {
      process.stderr.write(`rulepilot-mcp listening on http://localhost:${port}\n`);
    });
  } else {
    serveStdio(server, process.stdin, process.stdout);
  }
}
