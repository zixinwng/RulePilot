import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { zhCN } from '../src/locales/zh-CN.js';
import { routes } from '../src/router/index.js';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = resolve(webRoot, 'src');

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;

const BANNED_TERMS: Array<{ term: string; suggestion: string }> = [
  { term: '姐妹系统', suggestion: '外部系统 / 系统集成' },
  { term: '坑位', suggestion: '展示位置' },
  { term: '1-based', suggestion: '从 1 开始计数' },
  { term: 'synonym 同义词', suggestion: '同义词扩展' },
  { term: 'multiply (', suggestion: '按倍数放大' },
  { term: 'demote_to_bottom', suggestion: '降至末尾' },
  { term: 'JSON.stringify', suggestion: '技术详情折叠区' },
  { term: 'simulated_mode', suggestion: '回放模式' },
  { term: 'ruleset_version', suggestion: '版本编号' },
  { term: 'gate_run_id', suggestion: '门禁编号' },
  { term: 'experiment_id', suggestion: '实验编号' },
  { term: 'cluster_ids', suggestion: '问题簇编号' },
  { term: 'pending_approval', suggestion: '待审批' },
  { term: 'published_experiment', suggestion: '实验中' },
];

const KNOWN_ERROR_CODES = [
  'unauthorized',
  'forbidden',
  'forbidden_scope',
  'production_publish_requires_human',
  'invalid_params',
  'not_found',
  'conflict',
  'duplicate_link_type',
  'duplicate_ruleset_slug',
  'conflict_blocking',
  'integration_not_configured',
  'invalid_credentials',
  'upstream_error',
  'internal_error',
  'duplicate_ruleset_version',
  'invalid_transition',
  'approval_required',
  'self_approval_forbidden',
  'gate_not_passed',
  'gate_not_submitted',
  'llm_calibration_required',
  'invalid_signature',
  'no_active_release',
  'release_not_found',
  'no_rollback_target',
  'ai_not_configured',
  'ai_timeout',
  'ai_invalid_response',
  'ai_invalid_rule',
  'low_confidence_confirmation_required',
  'demo_read_only',
  'local_transition_failed',
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const vueFiles = walk(srcRoot).filter(
  (file) =>
    file.endsWith('.vue') &&
    !relative(srcRoot, file).startsWith('ui-kit/') &&
    !relative(srcRoot, file).startsWith('ui-kit\\'),
);

function lookup(path: string): unknown {
  return path.split('.').reduce<unknown>((current, part) => {
    if (current && typeof current === 'object' && part in current) {
      return (current as Record<string, unknown>)[part];
    }
    return undefined;
  }, zhCN);
}

function collectStrings(value: unknown, path = ''): Array<{ path: string; text: string }> {
  if (typeof value === 'string') return [{ path, text: value }];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    collectStrings(child, path ? `${path}.${key}` : key),
  );
}

const localeStrings = collectStrings(zhCN);

describe('single locale source', () => {
  it('does not keep a second copy of the message catalog', () => {
    expect(() => statSync(resolve(srcRoot, 'i18n/messages.ts'))).toThrow();
    const i18nSource = readFileSync(resolve(srcRoot, 'i18n/index.ts'), 'utf8');
    expect(i18nSource).toContain("from '../locales/zh-CN.js'");
  });

  it('keeps every .vue file free of hard-coded Chinese text', () => {
    const offenders: string[] = [];
    for (const file of vueFiles) {
      const source = readFileSync(file, 'utf8');
      source.split('\n').forEach((line, index) => {
        if (CJK.test(line)) {
          offenders.push(`${relative(webRoot, file)}:${index + 1} ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('replaces window.confirm with an in-app confirmation', () => {
    const offenders = vueFiles.filter((file) =>
      readFileSync(file, 'utf8').includes('window.confirm'),
    );
    expect(offenders).toEqual([]);
  });
});

describe('terminology cleanup', () => {
  it('contains no banned or internal terms in user-facing copy', () => {
    const offenders = localeStrings.flatMap(({ path, text }) =>
      BANNED_TERMS.filter(({ term }) => text.includes(term)).map(
        ({ term, suggestion }) => `${path} contains "${term}" -> use ${suggestion}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('localizes every release status value instead of showing raw enums', () => {
    for (const status of [
      'draft',
      'pending_approval',
      'published_experiment',
      'active',
      'superseded',
      'rolled_back',
      'none',
      'pending',
      'approved',
      'rejected',
      'pass',
      'fail',
      'inconclusive',
      'workers_ai',
      'openai_compatible',
      'fast_llm',
      'hybrid_async',
    ]) {
      const entry =
        (lookup(`enums.releaseStatus.${status}`) ??
          lookup(`enums.approvalStatus.${status}`) ??
          lookup(`enums.gateVerdict.${status}`) ??
          lookup(`enums.gateMode.${status}`) ??
          lookup(`enums.aiProvider.${status}`)) as string | undefined;
      expect(entry, status).toBeTruthy();
      expect(CJK.test(entry ?? '')).toBe(true);
    }
  });

  it('explains the sorting quality metric on first use', () => {
    expect(zhCN.gates.metricsHint).toContain('排序质量分');
    expect(zhCN.gates.metricsHint).toContain('NDCG');
  });
});

describe('locale key coverage', () => {
  it('resolves every static t() key used in .vue files', () => {
    const missing: string[] = [];
    for (const file of vueFiles) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
        const key = match[1];
        if (!key) continue;
        if (lookup(key) === undefined) {
          missing.push(`${relative(webRoot, file)} -> ${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('gives every route a title key', () => {
    for (const route of routes) {
      if (!route.name || route.redirect) continue;
      const titleKey = route.meta?.title;
      expect(typeof titleKey, String(route.name)).toBe('string');
      expect(lookup(String(titleKey)), String(route.name)).toBeTruthy();
    }
  });

  it('maps every known API error code to readable copy', () => {
    for (const code of KNOWN_ERROR_CODES) {
      const entry = lookup(`errors.${code}`) as string | undefined;
      expect(entry, code).toBeTruthy();
      expect(CJK.test(entry ?? '')).toBe(true);
    }
  });
});
