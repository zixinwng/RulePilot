import { createApiClient } from '@rulepilot/api-client';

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

export interface McpServerOptions {
  baseUrl: string;
  token: string;
}

/** Batch 3 wires the stdio/HTTP transports; Batch 1 fixes the tool surface and client. */
export function createMcpServer(options: McpServerOptions) {
  const client = createApiClient({ baseUrl: options.baseUrl, token: options.token });
  return {
    tools: MCP_TOOLS,
    client,
  };
}
