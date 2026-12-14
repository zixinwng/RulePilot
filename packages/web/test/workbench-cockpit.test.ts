import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import WorkbenchPage from '../src/pages/WorkbenchPage.vue';
import {
  installSession,
  mountPage,
  previewFixture,
  qjLink,
  setupApi,
} from './helpers.js';

const ruleset = {
  id: 'rs_main',
  slug: 'main',
  name: '主规则集',
  connector_id: 'con_demo',
  active_ruleset_version: 'rp-main-v2',
  next_seq: 4,
  conflict_summary: {},
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const connector = {
  id: 'con_demo',
  name: '演示搜索源',
  type: 'demo',
  endpoint: null,
  config: {},
  has_credentials: false,
  status: 'connected',
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const caseloop = {
  ...qjLink,
  id: 'lnk_cl',
  type: 'caseloop',
  name: 'CaseLoop',
  endpoint: 'https://caseloop.test',
};

const trafficlab = {
  ...qjLink,
  id: 'lnk_tl',
  type: 'trafficlab',
  name: 'TrafficLab',
  endpoint: 'https://trafficlab.test',
};

const cluster = {
  cluster_id: 'clu_01',
  title: '苹果 16 Pro 词形变体',
  root_cause_category: 'query_variant',
  root_cause_summary: '用户使用多种写法搜索同一机型，导致召回缺失。',
  affected_pv: 1280,
  case_count: 128,
  representative_queries: [
    { case_id: 'case_1', query: 'iphone16pro' },
    { case_id: 'case_2', query: '苹果16 pro' },
  ],
};

const suggestion = {
  suggestion_id: 'ais_01',
  source: { type: 'cluster', cluster_id: 'clu_01' },
  model: { provider: 'workers_ai', name: '@cf/meta/llama-3.1-8b-instruct' },
  rules: [
    {
      index: 0,
      type: 'synonym',
      match: { mode: 'exact', pattern: 'iphone16pro' },
      priority: 100,
      payload: { direction: 'two_way', terms: ['苹果16 pro', 'iphone 16 pro'] },
      confidence: 0.86,
      needs_review: false,
      reason: '问题簇中 62% 的查询使用同一机型的变体写法。',
      source_case_id: 'case_1',
    },
    {
      index: 1,
      type: 'boost',
      match: { mode: 'contains', pattern: 'iphone' },
      priority: 20,
      payload: { scope: 'items', values: ['sku_16'], mode: 'multiply', weight: 2 },
      confidence: 0.4,
      needs_review: true,
      reason: '置信度偏低的补充建议。',
      source_case_id: 'case_2',
    },
  ],
  warnings: ['低置信度建议需人工复核'],
  confidence_max: 0.86,
  status: 'ready',
  ruleset_id: 'rs_main',
  created_at: '2026-12-13T00:00:00Z',
};

function batchFixture() {
  const first = previewFixture();
  const second = previewFixture();
  return {
    ruleset_id: 'rs_main',
    ruleset_version: 'draft',
    query_count: 2,
    duplicate_count: 0,
    simulated_mode: 'local_rerank',
    summary: {
      improved_queries: 1,
      regressed_queries: 1,
      unchanged_queries: 0,
      zero_result_queries: 0,
      avg_latency_ms: 42,
    },
    items: [
      {
        query: 'iphone16pro',
        query_hash: 'hash_1',
        simulated_mode: 'local_rerank',
        policy_blocked: false,
        effective_query: 'iphone16pro',
        expanded_queries: [],
        before_items: first.before_items,
        after_items: first.after_items,
        diff: first.diff,
        conflicts: first.conflicts,
        warnings: [],
      },
      {
        query: '苹果16 pro',
        query_hash: 'hash_2',
        simulated_mode: 'local_rerank',
        policy_blocked: false,
        effective_query: '苹果16 pro',
        expanded_queries: [],
        before_items: second.before_items,
        after_items: second.after_items,
        diff: {
          ...second.diff,
          promoted: [
            {
              item_id: 'sku_case_16p',
              title: 'iPhone 16 Pro 透明保护壳',
              before_rank: 3,
              after_rank: 1,
              delta: 2,
            },
          ],
        },
        conflicts: second.conflicts,
        warnings: [],
      },
    ],
    failures: [{ query: '蓝牙耳机', error: { code: 'upstream_error', message: '搜索源超时' } }],
    conflicts: { blocking: [], warnings: [] },
  };
}

function runFixture(overrides: Record<string, unknown> = {}) {
  return {
    run: {
      run_id: 'apr_01',
      ruleset_id: 'rs_main',
      suggestion_id: 'ais_01',
      status: 'awaiting_adoption',
      current_step: 'adoption',
      steps: [
        {
          name: 'generate',
          status: 'succeeded',
          started_at: '2026-12-13T00:00:00Z',
          finished_at: '2026-12-13T00:00:01Z',
          attempts: 1,
        },
        {
          name: 'adoption',
          status: 'running',
          started_at: '2026-12-13T00:00:01Z',
          finished_at: null,
          attempts: 1,
        },
      ],
      source: { type: 'cluster', cluster_id: 'clu_01' },
      preview_snapshot: null,
      ruleset_version: null,
      gate_run_id: null,
      experiment_id: null,
      error: null,
      created_by: 'usr_operator',
      created_at: '2026-12-13T00:00:00Z',
      updated_at: '2026-12-13T00:00:00Z',
      ...overrides,
    },
  };
}

function cockpitHandlers(overrides: Record<string, (input: unknown) => unknown> = {}) {
  return {
    'ruleset.list': () => ({ items: [ruleset] }),
    'connector.list': () => ({ items: [connector] }),
    'link.list': () => ({ items: [caseloop, qjLink, trafficlab] }),
    'rule.list': () => ({ items: [] }),
    'caseloop.listClusters': () => ({ items: [cluster] }),
    'ai.suggestRules': () => suggestion,
    'workbench.batchPreview': () => batchFixture(),
    'workbench.searchPreview': () => previewFixture(),
    'ai.acceptSuggestion': () => ({ accepted_rule_ids: ['rul_ai_1', 'rul_ai_2'] }),
    'autopilot.start': () => runFixture(),
    'autopilot.continue': () =>
      runFixture({
        status: 'completed',
        current_step: 'completed',
        ruleset_version: 'rp-main-v3',
        gate_run_id: 'gate_77',
        experiment_id: 'exp_42',
        steps: [
          {
            name: 'generate',
            status: 'succeeded',
            started_at: null,
            finished_at: null,
            attempts: 1,
          },
          {
            name: 'adoption',
            status: 'succeeded',
            started_at: null,
            finished_at: null,
            attempts: 1,
          },
          {
            name: 'version',
            status: 'succeeded',
            started_at: null,
            finished_at: null,
            attempts: 1,
          },
          {
            name: 'gate',
            status: 'succeeded',
            started_at: null,
            finished_at: null,
            attempts: 1,
          },
          {
            name: 'experiment',
            status: 'succeeded',
            started_at: null,
            finished_at: null,
            attempts: 1,
          },
        ],
      }),
    ...overrides,
  };
}

async function mountCockpit(role: 'operator' | 'viewer' = 'operator', extra = {}) {
  const { pinia } = installSession({ role });
  const fake = setupApi(cockpitHandlers(extra));
  const wrapper = mountPage(WorkbenchPage, { pinia });
  await flushPromises();
  return { wrapper, fake };
}

describe('AI cockpit', () => {
  it('opens in AI mode and uses a problem cluster as the suggestion source', async () => {
    const { wrapper, fake } = await mountCockpit();
    expect(wrapper.find('[data-test="ai-tab"]').classes()).toContain('is-active');
    expect(wrapper.text()).toContain('主规则集');

    await wrapper.find('[data-test="source-cluster"]').trigger('click');
    const select = wrapper.find('[data-test="cluster-select"]');
    expect(select.exists()).toBe(true);
    await select.setValue('clu_01');
    expect(wrapper.text()).toContain('苹果 16 Pro 词形变体');
    expect(wrapper.text()).toContain('1280');

    await wrapper.find('[data-test="workbench-suggest"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith(
      'ai.suggestRules',
      expect.objectContaining({ cluster_id: 'clu_01', ruleset_id: 'rs_main' }),
    );
    expect(fake.action).toHaveBeenCalledWith(
      'workbench.batchPreview',
      expect.objectContaining({ queries: ['iphone16pro', '苹果16 pro'] }),
    );
    expect(wrapper.find('[data-test="suggestion-card-0"]').text()).toContain('86%');
    expect(wrapper.find('[data-test="suggestion-card-1"]').text()).toContain('低置信度');
    expect(wrapper.find('[data-test="batch-summary"]').text()).toContain('42');
    expect(wrapper.find('[data-test="batch-failures"]').text()).toContain('蓝牙耳机');

    await wrapper.find('[data-test="preview-query-1"]').trigger('click');
    expect(wrapper.find('[data-test="diff-promoted-sku_case_16p"]').exists()).toBe(true);
  });

  it('requires low-confidence confirmation, adopts selected rules, and drives the pipeline timeline', async () => {
    const { wrapper, fake } = await mountCockpit();
    await wrapper.find('[data-test="source-cluster"]').trigger('click');
    await wrapper.find('[data-test="cluster-select"]').setValue('clu_01');
    await wrapper.find('[data-test="workbench-suggest"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-test="suggestion-adopt"]').attributes('disabled')).toBeDefined();
    await wrapper.find('[data-test="confirm-low-confidence"]').setValue(true);
    expect(wrapper.find('[data-test="suggestion-adopt"]').attributes('disabled')).toBeUndefined();

    await wrapper.find('[data-test="suggestion-adopt"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith(
      'ai.acceptSuggestion',
      expect.objectContaining({
        suggestion_id: 'ais_01',
        rule_indexes: [0, 1],
        confirm_low_confidence: true,
      }),
    );
    expect(fake.action).toHaveBeenCalledWith(
      'autopilot.start',
      expect.objectContaining({ ruleset_id: 'rs_main', source: { type: 'cluster', cluster_id: 'clu_01' } }),
    );
    expect(wrapper.find('[data-test="pipeline-step-generate"]').text()).toContain('生成候选规则');
    expect(wrapper.find('[data-test="autopilot-continue"]').exists()).toBe(true);

    await wrapper.find('[data-test="autopilot-continue"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith(
      'autopilot.continue',
      expect.objectContaining({ run_id: 'apr_01', rule_indexes: [0, 1] }),
    );
    expect(wrapper.find('[data-test="autopilot-experiment"]').text()).toContain('exp_42');
    expect(wrapper.find('[data-test="pipeline-step-gate"]').text()).toContain('质量门禁');
  });

  it('keeps the source and offers the manual drawer when AI is not configured', async () => {
    const { wrapper } = await mountCockpit('operator', {
      'ai.suggestRules': () => {
        throw Object.assign(new Error('AI not configured'), { code: 'ai_not_configured' });
      },
    });
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-suggest"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-test="workbench-ai-unavailable"]').exists()).toBe(true);
    expect((wrapper.find('[data-test="workbench-query"]').element as HTMLInputElement).value).toBe(
      'iphone16pro',
    );

    await wrapper.find('[data-test="open-manual"]').trigger('click');
    expect(wrapper.find('[data-test="manual-drawer"]').exists()).toBe(true);
  });

  it('shows the upstream reason and never a fake experiment id when the experiment fails', async () => {
    const { wrapper } = await mountCockpit('operator', {
      'autopilot.continue': () =>
        runFixture({
          status: 'experiment_failed',
          current_step: 'experiment',
          error: { code: 'integration_not_configured', message: 'TrafficLab link missing' },
          steps: [
            {
              name: 'experiment',
              status: 'failed',
              started_at: null,
              finished_at: null,
              attempts: 1,
              error_code: 'integration_not_configured',
              error_message: 'TrafficLab link missing',
            },
          ],
        }),
    });
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-suggest"]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-test="confirm-low-confidence"]').setValue(true);
    await wrapper.find('[data-test="suggestion-adopt"]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-test="autopilot-continue"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-test="autopilot-experiment"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="autopilot-error"]').text()).toContain('外部系统尚未连接');
    expect(wrapper.find('[data-test="autopilot-retry"]').exists()).toBe(true);
  });

  it('keeps viewers read-only while the pages stay readable', async () => {
    const { wrapper } = await mountCockpit('viewer');
    expect(wrapper.find('[data-test="workbench-readonly"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="workbench-preview"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="workbench-suggest"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('主规则集');
  });

  it('keeps partial batch failures retryable', async () => {
    const { wrapper, fake } = await mountCockpit();
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-suggest"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-test="batch-failures"]').exists()).toBe(true);
    const calls = fake.action.mock.calls.filter(([name]) => name === 'workbench.batchPreview').length;
    await wrapper.find('[data-test="retry-failed"]').trigger('click');
    await flushPromises();
    const after = fake.action.mock.calls.filter(([name]) => name === 'workbench.batchPreview').length;
    expect(after).toBeGreaterThan(calls);
  });
});
