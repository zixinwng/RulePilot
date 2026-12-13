import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(repoRoot, 'scripts/check-client-boundary.mjs');

function run(root) {
  try {
    const stdout = execFileSync(process.execPath, [script, '--root', root], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, output: stdout };
  } catch (error) {
    const failure = error;
    return { code: failure.status ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

describe('client boundary checker', () => {
  it('rejects web/cli/mcp importing core server implementation', () => {
    const result = run(path.join(repoRoot, 'scripts/fixtures/boundary-violation'));
    expect(result.code).toBe(1);
    expect(result.output).toContain('@rulepilot/core');
    expect(result.output).toContain('packages/web/src/bad.ts');
    expect(result.output).toContain('packages/cli/src/bad.ts');
    expect(result.output).toContain('packages/mcp/src/bad.ts');
  });

  it('accepts clients that only use api-client and pure shared types', () => {
    const result = run(path.join(repoRoot, 'scripts/fixtures/boundary-allowed'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('client boundary ok');
  });

  it('passes on the real workspace', () => {
    const result = run(repoRoot);
    expect(result.code).toBe(0);
  });
});
