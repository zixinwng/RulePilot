import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ReleasesPage from '../src/pages/ReleasesPage.vue';
import { installSession, mountPage, releaseFixture as release, setupApi } from './helpers.js';

const releases = [
  release({ ruleset_version: 'rp-main-v3', seq: 3, status: 'active', target: 'production' }),
  release({
    ruleset_version: 'rp-main-v2',
    seq: 2,
    status: 'published_experiment',
    target: 'trafficlab',
    linked_experiment_id: 'exp_101',
    gate_verdict: 'pass',
  }),
  release({
    ruleset_version: 'rp-main-v1',
    seq: 1,
    status: 'superseded',
    target: 'production',
    linked_experiment_id: null,
  }),
];

describe('/releases', () => {
  it('renders the version timeline with statuses and experiment ids, and marks TrafficLab missing', async () => {
    const { pinia } = installSession({ role: 'operator' });
    setupApi({
      'release.list': () => ({ items: releases }),
      'link.list': () => ({ items: [] }),
      'ruleset.list': () => ({ items: [] }),
    });
    const wrapper = mountPage(ReleasesPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="release-row-rp-main-v3"]').text()).toContain('active');
    expect(wrapper.find('[data-test="release-row-rp-main-v2"]').text()).toContain('exp_101');
    expect(wrapper.find('[data-test="release-row-rp-main-v1"]').text()).toContain('superseded');
    expect(wrapper.find('[data-test="trafficlab-not-connected"]').exists()).toBe(true);
  });

  it('rolls back to a chosen stable version after confirmation', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_approver' });
    let payload: unknown;
    const fake = setupApi({
      'release.list': () => ({ items: releases }),
      'link.list': () => ({ items: [] }),
      'release.rollback': (input) => {
        payload = input;
        return { ...releases[2], previous_active_version: 'rp-main-v3' };
      },
    });
    const wrapper = mountPage(ReleasesPage, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="rollback-rp-main-v1"]').trigger('click');
    await wrapper.find('[data-test="rollback-reason"]').setValue('线上指标退化，紧急回滚');
    await wrapper.find('[data-test="rollback-confirm"]').trigger('click');
    await flushPromises();

    expect(payload).toEqual({
      ruleset_id: 'rs_main',
      target_version: 'rp-main-v1',
      reason: '线上指标退化，紧急回滚',
    });
    expect(fake.action).toHaveBeenCalledWith('release.list', expect.anything());
    expect(wrapper.text()).toContain('已回滚');
  });

  it('hides rollback controls from viewers and operators', async () => {
    const { pinia } = installSession({ role: 'operator' });
    setupApi({
      'release.list': () => ({ items: releases }),
      'link.list': () => ({ items: [] }),
    });
    const wrapper = mountPage(ReleasesPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="rollback-rp-main-v1"]').exists()).toBe(false);
  });
});
