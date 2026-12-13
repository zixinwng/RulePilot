import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import BlocklistPage from '../src/pages/BlocklistPage.vue';
import { installSession, mountPage, setupApi } from './helpers.js';

const entries = [
  {
    id: 'gbe_q',
    dimension: 'blocked_query',
    value: '违禁词',
    match_mode: 'contains',
    reason: '合规要求',
    created_by: 'usr_admin',
    created_at: '2026-12-13T00:00:00Z',
  },
  {
    id: 'gbe_i',
    dimension: 'blocked_item',
    value: 'sku_bad_1',
    match_mode: 'exact',
    reason: '违规商品',
    created_by: 'usr_admin',
    created_at: '2026-12-13T00:00:00Z',
  },
];

const versions = [
  {
    blocklist_version: 'gb-v2',
    seq: 2,
    reason: '违规商品',
    actor_id: 'usr_admin',
    entry_count: 2,
    created_at: '2026-12-13T00:00:00Z',
  },
  {
    blocklist_version: 'gb-v1',
    seq: 1,
    reason: '合规要求',
    actor_id: 'usr_admin',
    entry_count: 1,
    created_at: '2026-12-12T00:00:00Z',
  },
];

function handlers(overrides: Record<string, (input: unknown) => unknown> = {}) {
  return {
    'link.list': () => ({ items: [] }),
    'blocklist.list': () => ({ blocklist_version: 'gb-v2', items: entries }),
    'blocklist.versions': () => ({ items: versions }),
    ...overrides,
  };
}

describe('/blocklist', () => {
  it('separates the four dimensions and defaults blocked queries to contains', async () => {
    const { pinia } = installSession({ role: 'safety_operator' });
    let payload: unknown;
    setupApi(
      handlers({
        'blocklist.publishEmergency': (input) => {
          payload = input;
          return {
            blocklist_version: 'gb-v3',
            previous_version: 'gb-v2',
            reason: '紧急拦截',
            changes: 1,
            entries,
          };
        },
      }),
    );
    const wrapper = mountPage(BlocklistPage, { pinia });
    await flushPromises();
    expect(wrapper.text()).toContain('gb-v2');

    await wrapper.find('[data-test="blocklist-tab-blocked_item"]').trigger('click');
    expect(wrapper.find('[data-test="blocklist-entry-gbe_i"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="blocklist-entry-gbe_q"]').exists()).toBe(false);

    await wrapper.find('[data-test="blocklist-tab-blocked_query"]').trigger('click');
    await wrapper.find('[data-test="emergency-add"]').trigger('click');
    expect(
      (wrapper.find('[data-test="emergency-match-mode"]').element as HTMLSelectElement).value,
    ).toBe('contains');
    await wrapper.find('[data-test="emergency-value"]').setValue('新的违禁词');
    await wrapper.find('[data-test="emergency-reason"]').setValue('短');
    expect(wrapper.find('[data-test="emergency-confirm"]').attributes('disabled')).toBeDefined();
    await wrapper.find('[data-test="emergency-reason"]').setValue('合规紧急拦截');
    await wrapper.find('[data-test="emergency-confirm"]').trigger('click');
    await flushPromises();

    expect(payload).toMatchObject({
      reason: '合规紧急拦截',
      changes: [
        {
          action: 'add',
          dimension: 'blocked_query',
          value: '新的违禁词',
          match_mode: 'contains',
        },
      ],
    });
    expect(wrapper.text()).toContain('gb-v3');
  });

  it('restores a historical version by creating a new active version', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    let payload: unknown;
    setupApi(
      handlers({
        'blocklist.rollback': (input) => {
          payload = input;
          return {
            blocklist_version: 'gb-v4',
            previous_version: 'gb-v2',
            source_version: 'gb-v1',
            reason: '恢复历史版本',
            entries,
          };
        },
      }),
    );
    const wrapper = mountPage(BlocklistPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="restore-gb-v1"]').trigger('click');
    await wrapper.find('[data-test="restore-reason"]').setValue('恢复历史版本');
    await wrapper.find('[data-test="restore-confirm"]').trigger('click');
    await flushPromises();
    expect(payload).toEqual({ blocklist_version: 'gb-v1', reason: '恢复历史版本' });
    expect(wrapper.text()).toContain('gb-v4');
    expect(wrapper.find('[data-test="version-gb-v1"]').exists()).toBe(true);
  });

  it('disables emergency controls for operators and renders gracefully on forbidden reads', async () => {
    const { pinia } = installSession({ role: 'operator' });
    setupApi(
      handlers({
        'blocklist.list': () => {
          throw Object.assign(new Error('forbidden'), { code: 'forbidden', status: 403 });
        },
        'blocklist.versions': () => {
          throw Object.assign(new Error('forbidden'), { code: 'forbidden', status: 403 });
        },
      }),
    );
    const wrapper = mountPage(BlocklistPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="blocklist-readonly"]').text()).toContain('只读');
    expect(wrapper.find('[data-test="emergency-add"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="blocklist-error"]').exists()).toBe(false);
  });
});
