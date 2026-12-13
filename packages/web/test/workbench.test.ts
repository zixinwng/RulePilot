import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import WorkbenchPage from '../src/pages/WorkbenchPage.vue';
import ItemPicker from '../src/components/ItemPicker.vue';
import { installSession, mountPage, previewFixture, sampleItems, setupApi } from './helpers.js';

const ruleset = {
  id: 'rs_main',
  slug: 'main',
  name: '主规则集',
  connector_id: 'con_demo',
  active_ruleset_version: null,
  next_seq: 1,
  conflict_summary: {},
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

function baseHandlers(overrides: Record<string, (input: unknown) => unknown> = {}) {
  const created: Array<Record<string, unknown>> = [];
  const handlers: Record<string, (input: unknown) => unknown> = {
    'ruleset.list': () => ({ items: [ruleset] }),
    'connector.list': () => ({
      items: [
        { id: 'con_demo', name: 'Demo', type: 'demo', endpoint: null, config: {}, has_credentials: false },
      ],
    }),
    'link.list': () => ({ items: [] }),
    'rule.list': () => ({ items: [] }),
    'workbench.searchPreview': () => previewFixture(),
    ...overrides,
  };
  return { handlers, created };
}

describe('/workbench', () => {
  it('renders the three-column console, loads context, and previews baseline versus after', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const fake = setupApi(baseHandlers().handlers);
    const wrapper = mountPage(WorkbenchPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="workbench-query"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('主规则集');
    expect(wrapper.text()).toContain('CaseLoop 未连接');

    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-preview"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith('workbench.searchPreview', {
      ruleset_id: 'rs_main',
      connector_id: 'con_demo',
      query: 'iphone16pro',
    });
    expect(wrapper.find('[data-test="item-card-sku_16"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="item-card-sku_case_16p"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="diff-promoted-sku_16"]').text()).toContain('#1');
    expect(wrapper.find('[data-test="diff-simulated-mode"]').text()).toContain('local_rerank');
    expect(wrapper.find('[data-test="conflict-warning"]').exists()).toBe(true);
  });

  it('creates a pin rule from a hovered card using the clicked position', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const { handlers } = baseHandlers({
      'rule.create': (input) => {
        expect(input).toMatchObject({
          ruleset_id: 'rs_main',
          type: 'pin',
          match: { mode: 'exact', pattern: 'iphone16pro' },
          payload: { pins: [{ item_id: 'sku_16', position: 1 }] },
        });
        return { id: 'rul_pin', type: 'pin' };
      },
    });
    const fake = setupApi(handlers);
    const wrapper = mountPage(WorkbenchPage, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-preview"]').trigger('click');
    await flushPromises();

    await wrapper.find('[data-test="item-card-sku_16"]').trigger('mouseenter');
    await wrapper.find('[data-test="card-pin-sku_16"]').trigger('click');
    await wrapper.find('[data-test="pin-position"]').setValue('1');
    await wrapper.find('[data-test="pin-confirm"]').trigger('click');
    await flushPromises();

    const createCalls = fake.action.mock.calls.filter(([name]) => name === 'rule.create');
    expect(createCalls).toHaveLength(1);
    expect(fake.action).toHaveBeenCalledWith('workbench.searchPreview', expect.anything());
  });

  it('disables the emergency global blocklist action for operators', async () => {
    const { pinia } = installSession({ role: 'operator' });
    setupApi(baseHandlers().handlers);
    const wrapper = mountPage(WorkbenchPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-preview"]').trigger('click');
    await flushPromises();

    await wrapper.find('[data-test="item-card-sku_16"]').trigger('mouseenter');
    const button = wrapper.find('[data-test="card-global-block-sku_16"]');
    expect(button.attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="role-explanation"]').text()).toContain('safety_operator');
  });

  it('publishes an emergency global blocklist change for safety operators', async () => {
    const { pinia } = installSession({ role: 'safety_operator' });
    let payload: unknown;
    setupApi(
      baseHandlers({
        'blocklist.publishEmergency': (input) => {
          payload = input;
          return { blocklist_version: 'gb-v3', previous_version: 'gb-v2', entries: [] };
        },
      }).handlers,
    );
    const wrapper = mountPage(WorkbenchPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-preview"]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-test="item-card-sku_16"]').trigger('mouseenter');
    await wrapper.find('[data-test="card-global-block-sku_16"]').trigger('click');
    await wrapper.find('[data-test="global-reason"]').setValue('紧急屏蔽违规商品');
    await wrapper.find('[data-test="global-confirm"]').trigger('click');
    await flushPromises();

    expect(payload).toMatchObject({
      reason: '紧急屏蔽违规商品',
      changes: [{ action: 'add', dimension: 'blocked_item', value: 'sku_16' }],
    });
    expect(wrapper.text()).toContain('gb-v3');
  });

  it('keeps the query draft and offers retry when preview fails at runtime', async () => {
    const { pinia } = installSession({ role: 'operator' });
    let calls = 0;
    setupApi(
      baseHandlers({
        'workbench.searchPreview': () => {
          calls += 1;
          if (calls === 1) throw new Error('upstream failed');
          return previewFixture();
        },
      }).handlers,
    );
    const wrapper = mountPage(WorkbenchPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="workbench-query"]').setValue('iphone16pro');
    await wrapper.find('[data-test="workbench-preview"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="workbench-error"]').exists()).toBe(true);
    expect((wrapper.find('[data-test="workbench-query"]').element as HTMLInputElement).value).toBe(
      'iphone16pro',
    );

    await wrapper.find('[data-test="workbench-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="item-card-sku_16"]').exists()).toBe(true);
  });
});

describe('ItemPicker', () => {
  it('searches through workbench.itemSearch and emits the selected card', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const fake = setupApi({
      'workbench.itemSearch': () => ({ items: [sampleItems.device] }),
    });
    const wrapper = mountPage(ItemPicker, { pinia, props: { connectorId: 'con_demo', multiple: false } });
    await wrapper.find('[data-test="item-picker-search"]').setValue('iphone');
    await wrapper.find('[data-test="item-picker-submit"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith('workbench.itemSearch', {
      connector_id: 'con_demo',
      query: 'iphone',
      limit: 20,
    });
    await wrapper.find('[data-test="item-picker-result-sku_16"]').trigger('click');
    expect(wrapper.emitted('select')?.[0]?.[0]).toMatchObject({ item_id: 'sku_16' });
  });

  it('shows a retryable error instead of falling back to free-text ids', async () => {
    const { pinia } = installSession({ role: 'operator' });
    let calls = 0;
    setupApi({
      'workbench.itemSearch': () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('upstream'), { code: 'upstream_error' });
        return { items: [sampleItems.device] };
      },
    });
    const wrapper = mountPage(ItemPicker, { pinia, props: { connectorId: 'con_demo', multiple: true } });
    await wrapper.find('[data-test="item-picker-search"]').setValue('sku_16');
    await wrapper.find('[data-test="item-picker-submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="item-picker-error"]').text()).toContain('重试');
    await wrapper.find('[data-test="item-picker-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="item-picker-result-sku_16"]').exists()).toBe(true);
  });
});
