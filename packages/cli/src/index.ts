#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { createApiClient, ApiClientError } from '@rulepilot/api-client';

const USAGE = `rp — RulePilot CLI

Usage:
  rp whoami                 Show the authenticated actor
  rp health                 Check the RulePilot API
  rp --help                 Show this help

Environment:
  RULEPILOT_BASE_URL        API base URL (default http://localhost:8787)
  RULEPILOT_TOKEN           Scoped API token (optional)
`;

export async function runCli(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const [command] = argv;
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }
  const client = createApiClient({
    baseUrl: env.RULEPILOT_BASE_URL ?? 'http://localhost:8787',
    token: env.RULEPILOT_TOKEN,
  });
  try {
    if (command === 'whoami') {
      process.stdout.write(`${JSON.stringify(await client.me(), null, 2)}\n`);
      return 0;
    }
    if (command === 'health') {
      process.stdout.write(`${JSON.stringify(await client.request('/api/health'), null, 2)}\n`);
      return 0;
    }
    process.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
    return 2;
  } catch (error) {
    if (error instanceof ApiClientError) {
      process.stderr.write(`${error.code}: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
