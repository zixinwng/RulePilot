#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const CLIENT_PACKAGES = ['web', 'cli', 'mcp'];
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.vue']);
const IMPORT_RE = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

function parseArgs(argv) {
  const args = { root: process.cwd() };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') {
      args.root = path.resolve(argv[index + 1] ?? '.');
      index += 1;
    }
  }
  return args;
}

function walk(directory) {
  const entries = [];
  let stat;
  try {
    stat = statSync(directory);
  } catch {
    return entries;
  }
  if (!stat.isDirectory()) return entries;
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = path.join(directory, entry);
    const child = statSync(full);
    if (child.isDirectory()) entries.push(...walk(full));
    else if (EXTENSIONS.has(path.extname(entry))) entries.push(full);
  }
  return entries;
}

function isForbiddenSpecifier(specifier, filePath) {
  if (specifier === '@rulepilot/core' || specifier.startsWith('@rulepilot/core/')) {
    return !specifier.startsWith('@rulepilot/core/client');
  }
  if (specifier === '@rulepilot/server' || specifier.startsWith('@rulepilot/server/')) return true;
  if (specifier === '@rulepilot/worker' || specifier.startsWith('@rulepilot/worker/')) return true;
  if (specifier.startsWith('.')) {
    const resolved = path.resolve(path.dirname(filePath), specifier);
    const coreRoot = path.resolve(path.dirname(filePath), '../../core');
    if (resolved.startsWith(coreRoot) && !resolved.includes(`${path.sep}src${path.sep}client`)) {
      return true;
    }
  }
  return false;
}

function main() {
  const { root } = parseArgs(process.argv.slice(2));
  const violations = [];
  for (const packageName of CLIENT_PACKAGES) {
    const sourceRoot = path.join(root, 'packages', packageName, 'src');
    for (const file of walk(sourceRoot)) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(IMPORT_RE)) {
        const specifier = match[1];
        if (!specifier) continue;
        if (isForbiddenSpecifier(specifier, file)) {
          violations.push({
            file: path.relative(root, file),
            specifier,
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    for (const violation of violations) {
      process.stderr.write(
        `${violation.file}: forbidden server-side import "${violation.specifier}" — use @rulepilot/api-client or @rulepilot/core/client\n`,
      );
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write('client boundary ok: web/cli/mcp only consume api-client and pure core types\n');
}

main();
