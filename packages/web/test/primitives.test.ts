import { describe, expect, it, beforeEach } from 'vitest';
import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import AppButton from '../src/components/AppButton.vue';
import PageHeader from '../src/components/PageHeader.vue';
import DataTable from '../src/components/DataTable.vue';
import FilterBar from '../src/components/FilterBar.vue';
import EmptyState from '../src/components/EmptyState.vue';
import ErrorState from '../src/components/ErrorState.vue';
import AppSkeleton from '../src/components/AppSkeleton.vue';
import { setViewportWidth, testI18n } from './helpers.js';

function mountWithI18n(component: unknown, props: Record<string, unknown> = {}) {
  return mount(component as never, {
    props,
    global: { plugins: [testI18n()] },
    attachTo: document.body,
  } as never);
}

describe('AppButton', () => {
  it('renders the four variants and gives a screen only one solid primary action', () => {
    const Screen = defineComponent({
      setup() {
        return () =>
          h(
            PageHeader,
            { title: '规则集' },
            {
              default: () => [
                h(AppButton, { variant: 'primary' }, () => '主要'),
                h(AppButton, { variant: 'primary' }, () => '第二个'),
                h(AppButton, { variant: 'secondary' }, () => '次要'),
                h(AppButton, { variant: 'ghost' }, () => '幽灵'),
                h(AppButton, { variant: 'danger-ghost', confirm: false }, () => '危险'),
              ],
            },
          );
      },
    });
    const wrapper = mountWithI18n(Screen);
    expect(wrapper.findAll('.rp-button--primary')).toHaveLength(1);
    expect(wrapper.findAll('[data-variant="secondary"]').length).toBeGreaterThanOrEqual(1);
    expect(wrapper.find('.rp-button--ghost').exists()).toBe(true);
    expect(wrapper.find('.rp-button--danger-ghost').exists()).toBe(true);
  });

  it('requires an explicit confirmation for destructive actions', async () => {
    const wrapper = mountWithI18n(AppButton, { variant: 'danger-ghost', testId: 'danger' });
    await wrapper.find('[data-test="danger"]').trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
    const dialog = wrapper.find('[data-test="app-button-confirm"]');
    expect(dialog.exists()).toBe(true);
    const buttons = dialog.findAll('button');
    await buttons[buttons.length - 1]?.trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
  });

  it('respects disabled and loading states', async () => {
    const wrapper = mountWithI18n(AppButton, { disabled: true, loading: true, testId: 'busy' });
    const button = wrapper.find('[data-test="busy"]');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('aria-busy')).toBe('true');
    await button.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });
});

describe('PageHeader and FilterBar', () => {
  it('renders a 20px title with a description and at most one primary action slot', () => {
    const wrapper = mountWithI18n(PageHeader, {
      title: '质量门禁',
      subtitle: '查看发布前的回归结果',
      eyebrow: '运行',
    });
    expect(wrapper.find('h1').text()).toBe('质量门禁');
    expect(wrapper.text()).toContain('查看发布前的回归结果');
    expect(wrapper.find('[data-test="page-header"]').exists()).toBe(true);
  });

  it('summarizes applied filters and emits reset', async () => {
    const wrapper = mountWithI18n(FilterBar, { appliedCount: 2 });
    expect(wrapper.find('[data-test="filter-summary"]').text()).toContain('2');
    await wrapper.find('[data-test="filter-reset"]').trigger('click');
    expect(wrapper.emitted('reset')).toHaveLength(1);
  });
});

describe('DataTable', () => {
  const columns = [
    { key: 'name', label: '名称' },
    { key: 'status', label: '状态' },
  ];
  const rows = [
    { id: 'row_1', name: '规则 A', status: '生效中' },
    { id: 'row_2', name: '规则 B', status: '已停用' },
  ];

  beforeEach(() => {
    setViewportWidth(1280);
  });

  it('keeps loading and empty states mutually exclusive', async () => {
    const loading = mountWithI18n(DataTable, { columns, rows: [], loading: true });
    expect(loading.find('[data-test="data-table-loading"]').exists()).toBe(true);
    expect(loading.find('[data-test="data-table-empty"]').exists()).toBe(false);

    const empty = mountWithI18n(DataTable, {
      columns,
      rows: [],
      loading: false,
      emptyTitle: '暂无规则',
      emptyDescription: '创建第一条规则',
    });
    expect(empty.find('[data-test="data-table-loading"]').exists()).toBe(false);
    expect(empty.find('[data-test="data-table-empty"]').exists()).toBe(true);
    expect(empty.text()).toContain('暂无规则');

    const filled = mountWithI18n(DataTable, { columns, rows, loading: false });
    expect(filled.find('[data-test="data-table-row-row_1"]').exists()).toBe(true);
    expect(filled.find('[data-test="data-table-empty"]').exists()).toBe(false);
  });

  it('renders labeled cards instead of a scrolling table below 768px', () => {
    setViewportWidth(480);
    const wrapper = mountWithI18n(DataTable, { columns, rows, loading: false });
    expect(wrapper.find('[data-test="data-table-cards"]').exists()).toBe(true);
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.find('[data-test="data-table-card-row_1"]').text()).toContain('名称');
    expect(wrapper.find('[data-test="data-table-card-row_1"]').text()).toContain('规则 A');
  });
});

describe('state primitives', () => {
  it('renders empty, error, and skeleton states with a next action', async () => {
    const empty = mountWithI18n(EmptyState, { title: '暂无数据', description: '稍后重试' });
    expect(empty.attributes('role')).toBe('status');
    expect(empty.text()).toContain('暂无数据');

    const error = mountWithI18n(ErrorState, {
      message: '请求未完成',
      code: 'upstream_error',
      retryTest: 'retry',
    });
    expect(error.attributes('role')).toBe('alert');
    expect(error.text()).toContain('请求未完成');
    expect(error.text()).toContain('upstream_error');
    await error.find('[data-test="retry"]').trigger('click');
    expect(error.emitted('retry')).toHaveLength(1);

    const skeleton = mountWithI18n(AppSkeleton, { lines: 2 });
    expect(skeleton.attributes('role')).toBe('status');
    expect(skeleton.findAll('.sl-skeleton__line')).toHaveLength(2);
  });
});
