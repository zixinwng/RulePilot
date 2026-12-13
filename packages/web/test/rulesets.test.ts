import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import RulesetsPage from '../src/pages/RulesetsPage.vue';
import RulesetDetailPage from '../src/pages/RulesetDetailPage.vue';
import { installSession, mountPage, setupApi } from './helpers.js';

const ruleset = {
  id: 'rs_main',
  slug: 'main',
  name: '主规则集',
  connector_id: 'con_demo',
  active_ruleset_version: 'rp-main-v2',
  next_seq: 3,
  conflict_summary: {},
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

function rule(overrides: Record<string, unknown>) {
  return {
    id: 'rul_1',
    ruleset_id: 'rs_main',
    type: 'bury',
    match: { mode: 'contains', pattern: 'iphone16pro' },
    priority: 0,
    payload: { scope: 'items', values: ['sku_case_16p'], mode: 'multiply', weight: 0.2 },
    starts_at: null,
    expires_at: null,
    enabled: true,
    source_cluster_id: null,
    source_case_id: null,
    created_at: '2026-12-13T00:00:00Z',
    updated_at: '2026-12-13T00:00:00Z',
    ...overrides,
  };
}

const rules = [
  rule({ id: 'rul_1', type: 'bury', enabled: true }),
  rule({ id: 'rul_2', type: 'boost', enabled: false }),
  rule({
    id: 'rul_3',
    type: 'pin',
    expires_at: '2000-01-01T00:00:00Z',
    source_cluster_id: 'clu_01',
    payload: { pins: [{ item_id: 'sku_16', position: 1 }] },
  }),
  rule({
    id: 'rul_4',
    type: 'rewrite',
    expires_at: '2099-01-01T00:00:00Z',
    source_cluster_id: 'clu_02',
    payload: { target_query: '苹果16 pro' },
  }),
];

function handlers() {
  return {
    'ruleset.list': () => ({ items: [ruleset] }),
    'ruleset.get': () => ruleset,
    'connector.list': () => ({ items: [] }),
    'rule.list': () => ({ items: rules }),
  };
}

describe('/rulesets', () => {
  it('lists rule sets and lets writers create a draft', async () => {
    const { pinia } = installSession({ role: 'operator' });
    let created: unknown;
    const fake = setupApi({
      ...handlers(),
      'ruleset.create': (input) => {
        created = input;
        return { ...ruleset, id: 'rs_new', slug: 'new', name: '新规则集' };
      },
    });
    const wrapper = mountPage(RulesetsPage, { pinia });
    await flushPromises();
    expect(wrapper.text()).toContain('主规则集');
    expect(wrapper.text()).toContain('rp-main-v2');

    await wrapper.find('[data-test="ruleset-new"]').trigger('click');
    await wrapper.find('[data-test="ruleset-slug"]').setValue('new');
    await wrapper.find('[data-test="ruleset-name"]').setValue('新规则集');
    await wrapper.find('[data-test="ruleset-save"]').trigger('click');
    await flushPromises();
    expect(created).toMatchObject({ slug: 'new', name: '新规则集' });
    expect(fake.action).toHaveBeenCalledWith('ruleset.list');
  });

  it('hides mutation controls for viewers', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi(handlers());
    const wrapper = mountPage(RulesetsPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="ruleset-new"]').exists()).toBe(false);
  });
});

describe('/rulesets/:id', () => {
  it('filters rules by type, expiration, and source cluster', async () => {
    const { pinia } = installSession({ role: 'operator' });
    setupApi(handlers());
    const wrapper = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();

    expect(wrapper.findAll('[data-test^="rule-row-"]')).toHaveLength(4);

    await wrapper.find('[data-test="filter-type"]').setValue('bury');
    expect(wrapper.findAll('[data-test^="rule-row-"]')).toHaveLength(1);

    await wrapper.find('[data-test="filter-type"]').setValue('');
    await wrapper.find('[data-test="filter-expiration"]').setValue('expired');
    expect(wrapper.find('[data-test="rule-row-rul_3"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="expiry-warning-rul_3"]').text()).toContain('已过期');

    await wrapper.find('[data-test="filter-expiration"]').setValue('');
    await wrapper.find('[data-test="filter-source-cluster"]').setValue('clu_02');
    expect(wrapper.find('[data-test="rule-row-rul_4"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="rule-row-rul_1"]').exists()).toBe(false);
  });

  it('batch disables selected rules and reports the summary', async () => {
    const { pinia } = installSession({ role: 'operator' });
    let payload: unknown;
    const fake = setupApi({
      ...handlers(),
      'rule.batchDisable': (input) => {
        payload = input;
        return { ruleset_id: 'rs_main', enabled: false, ids: ['rul_1', 'rul_2'], updated: 2 };
      },
    });
    const wrapper = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();
    await wrapper.find('[data-test="select-rule-rul_1"]').setValue(true);
    await wrapper.find('[data-test="select-rule-rul_2"]').setValue(true);
    await wrapper.find('[data-test="batch-disable"]').trigger('click');
    await flushPromises();
    expect(payload).toEqual({ ruleset_id: 'rs_main', ids: ['rul_1', 'rul_2'] });
    expect(wrapper.find('[data-test="batch-summary"]').text()).toContain('2');
    expect(fake.action).toHaveBeenCalledWith('rule.list', expect.anything());
  });

  it('shows a read-only explanation for viewers', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi(handlers());
    const wrapper = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();
    expect(wrapper.find('[data-test="readonly-notice"]').text()).toContain('只读');
    expect(wrapper.find('[data-test="batch-disable"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="select-rule-rul_1"]').attributes('disabled')).toBeDefined();
  });
});
