#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { createApiClient, ApiClientError } from '@rulepilot/api-client';

const USAGE = `rp — RulePilot CLI

Usage:
  rp rule draft --ruleset <id> --type <type> --match-mode <mode> [--pattern <p>] --payload <json>
  rp validate --ruleset <id>
  rp simulate --ruleset <id> --query <q> [--connector <id>] [--top-k <n>]
  rp gate submit --version <ruleset_version> --mode fast_llm|hybrid_async [--queries <json>]
  rp release create --ruleset <id> [--target trafficlab|production] [--preview <json>]
  rp publish experiment --version <ruleset_version> [--experiment-id <id>]
  rp approval request --version <ruleset_version> [--note <text>]
  rp rollback --ruleset <id> [--to <ruleset_version>] [--reason <text>]
  rp blocklist add --dimension <dimension> --value <v> --reason <text> [--match-mode exact|contains]
  rp blocklist emergency --reason <text> --changes <json>
  rp whoami                 Show the authenticated actor
  rp health                 Check the RulePilot API
  rp --help                 Show this help

Environment:
  RULEPILOT_BASE_URL        API base URL (default http://localhost:8787)
  RULEPILOT_TOKEN           Scoped API token (optional)
`;

export interface CliOptions {
  fetchImpl?: typeof fetch;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

class CliUsageError extends Error {}

function parseArgs(argv: string[]): {
  positionals: string[];
  flags: Record<string, string | true>;
} {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const withoutPrefix = arg.slice(2);
    const equals = withoutPrefix.indexOf('=');
    if (equals >= 0) {
      flags[withoutPrefix.slice(0, equals)] = withoutPrefix.slice(equals + 1);
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[withoutPrefix] = next;
      index += 1;
    } else {
      flags[withoutPrefix] = true;
    }
  }
  return { positionals, flags };
}

function stringFlag(flags: Record<string, string | true>, name: string, required = false): string {
  const value = flags[name];
  if (value === undefined) {
    if (required) throw new CliUsageError(`Missing required flag --${name}`);
    return '';
  }
  if (value === true) throw new CliUsageError(`Flag --${name} requires a value`);
  return value;
}

function optionalFlag(
  flags: Record<string, string | true>,
  name: string,
): string | undefined {
  const value = flags[name];
  if (value === undefined) return undefined;
  if (value === true) throw new CliUsageError(`Flag --${name} requires a value`);
  return value;
}

function jsonFlag<T>(flags: Record<string, string | true>, name: string): T | undefined {
  const value = optionalFlag(flags, name);
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new CliUsageError(`Flag --${name} must be valid JSON`);
  }
}

function numberFlag(
  flags: Record<string, string | true>,
  name: string,
): number | undefined {
  const value = optionalFlag(flags, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new CliUsageError(`Flag --${name} must be a number`);
  return parsed;
}

export async function runCli(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
  options: CliOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = options.stderr ?? ((text: string) => process.stderr.write(text));
  const [command, subcommand] = argv;
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    stdout(USAGE);
    return 0;
  }
  const client = createApiClient({
    baseUrl: env.RULEPILOT_BASE_URL ?? 'http://localhost:8787',
    token: env.RULEPILOT_TOKEN,
    fetchImpl: options.fetchImpl,
  });
  const print = (value: unknown) => stdout(`${JSON.stringify(value, null, 2)}\n`);

  try {
    const { positionals, flags } = parseArgs(argv.slice(1));
    switch (command) {
      case 'whoami':
        print(await client.me());
        return 0;
      case 'health':
        print(await client.request('/api/health'));
        return 0;
      case 'rule': {
        if (subcommand !== 'draft') throw new CliUsageError('Usage: rp rule draft ...');
        const payload = jsonFlag<Record<string, unknown>>(flags, 'payload');
        if (!payload) throw new CliUsageError('Missing required flag --payload');
        const matchMode = stringFlag(flags, 'match-mode', true);
        const pattern = optionalFlag(flags, 'pattern');
        print(
          await client.action('rule.create', {
            ruleset_id: stringFlag(flags, 'ruleset', true),
            type: stringFlag(flags, 'type', true),
            match: { mode: matchMode, ...(pattern ? { pattern } : {}) },
            payload,
            ...(numberFlag(flags, 'priority') !== undefined
              ? { priority: numberFlag(flags, 'priority') }
              : {}),
            ...(optionalFlag(flags, 'starts-at') ? { starts_at: optionalFlag(flags, 'starts-at') } : {}),
            ...(optionalFlag(flags, 'expires-at') ? { expires_at: optionalFlag(flags, 'expires-at') } : {}),
            ...(optionalFlag(flags, 'source-cluster-id')
              ? { source_cluster_id: optionalFlag(flags, 'source-cluster-id') }
              : {}),
            ...(optionalFlag(flags, 'source-case-id')
              ? { source_case_id: optionalFlag(flags, 'source-case-id') }
              : {}),
          }),
        );
        return 0;
      }
      case 'validate':
        print(
          await client.action('ruleset.validate', {
            ruleset_id: stringFlag(flags, 'ruleset', true),
          }),
        );
        return 0;
      case 'simulate':
        print(
          await client.action('workbench.searchPreview', {
            ruleset_id: stringFlag(flags, 'ruleset', true),
            query: stringFlag(flags, 'query', true),
            ...(optionalFlag(flags, 'connector')
              ? { connector_id: optionalFlag(flags, 'connector') }
              : {}),
            ...(numberFlag(flags, 'top-k') !== undefined
              ? { top_k: numberFlag(flags, 'top-k') }
              : {}),
          }),
        );
        return 0;
      case 'gate': {
        if (subcommand !== 'submit') throw new CliUsageError('Usage: rp gate submit ...');
        print(
          await client.action('release.submitGate', {
            ruleset_version: stringFlag(flags, 'version', true),
            mode: stringFlag(flags, 'mode', true),
            ...(jsonFlag(flags, 'queries') ? { queries: jsonFlag(flags, 'queries') } : {}),
            ...(optionalFlag(flags, 'baseline-round-id')
              ? { baseline_round_id: optionalFlag(flags, 'baseline-round-id') }
              : {}),
            ...(optionalFlag(flags, 'callback-url')
              ? { callback_url: optionalFlag(flags, 'callback-url') }
              : {}),
          }),
        );
        return 0;
      }
      case 'release': {
        if (subcommand !== 'create') throw new CliUsageError('Usage: rp release create ...');
        print(
          await client.action('release.create', {
            ruleset_id: stringFlag(flags, 'ruleset', true),
            ...(optionalFlag(flags, 'target') ? { target: optionalFlag(flags, 'target') } : {}),
            ...(jsonFlag(flags, 'preview') ? { preview_snapshot: jsonFlag(flags, 'preview') } : {}),
          }),
        );
        return 0;
      }
      case 'publish': {
        if (subcommand !== 'experiment') throw new CliUsageError('Usage: rp publish experiment ...');
        print(
          await client.action('release.publish', {
            ruleset_version: stringFlag(flags, 'version', true),
            target: 'trafficlab',
            ...(optionalFlag(flags, 'experiment-id')
              ? { experiment_id: optionalFlag(flags, 'experiment-id') }
              : {}),
          }),
        );
        return 0;
      }
      case 'approval': {
        if (subcommand !== 'request') throw new CliUsageError('Usage: rp approval request ...');
        print(
          await client.action('release.requestApproval', {
            ruleset_version: stringFlag(flags, 'version', true),
            ...(optionalFlag(flags, 'note') ? { note: optionalFlag(flags, 'note') } : {}),
          }),
        );
        return 0;
      }
      case 'rollback':
        print(
          await client.action('release.rollback', {
            ruleset_id: stringFlag(flags, 'ruleset', true),
            ...(optionalFlag(flags, 'to') ? { target_version: optionalFlag(flags, 'to') } : {}),
            ...(optionalFlag(flags, 'reason') ? { reason: optionalFlag(flags, 'reason') } : {}),
          }),
        );
        return 0;
      case 'blocklist': {
        if (subcommand === 'add') {
          print(
            await client.action('blocklist.add', {
              dimension: stringFlag(flags, 'dimension', true),
              value: stringFlag(flags, 'value', true),
              reason: stringFlag(flags, 'reason', true),
              ...(optionalFlag(flags, 'match-mode')
                ? { match_mode: optionalFlag(flags, 'match-mode') }
                : {}),
            }),
          );
          return 0;
        }
        if (subcommand === 'emergency') {
          const changes = jsonFlag(flags, 'changes');
          if (!changes) throw new CliUsageError('Missing required flag --changes');
          print(
            await client.action('blocklist.publishEmergency', {
              reason: stringFlag(flags, 'reason', true),
              changes,
            }),
          );
          return 0;
        }
        throw new CliUsageError('Usage: rp blocklist add|emergency ...');
      }
      default:
        stderr(`Unknown command: ${command}\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      stderr(`${error.message}\n`);
      return 2;
    }
    if (error instanceof ApiClientError) {
      stderr(`${error.code}: ${error.message}\n`);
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
