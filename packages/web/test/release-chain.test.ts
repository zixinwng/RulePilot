import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import RulesetsPage from '../src/pages/RulesetsPage.vue';
import RulesetDetailPage from '../src/pages/RulesetDetailPage.vue';
import GatesPage from '../src/pages/GatesPage.vue';
import ApprovalsPage from '../src/pages/ApprovalsPage.vue';
import ReleasesPage from '../src/pages/ReleasesPage.vue';
import {
  installSession,
  mountPage,
  qjLink,
  releaseFixture as release,
  releaseSettings as settings,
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

const trafficlab = {
  ...qjLink,
  id: 'lnk_tl',
  type: 'trafficlab',
  name: 'TrafficLab',
  endpoint: 'https://trafficlab.test',
};

describe('complete release chain', () => {
  it('creates a version directly from the ruleset list', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const fake = setupApi({
      'ruleset.list': () => ({ items: [ruleset] }),
      'connector.list': () => ({ items: [] }),
      'release.create': () => release({ ruleset_version: 'rp-main-v4', seq: 4, status: 'draft' }),
    });
    const wrapper = mountPage(RulesetsPage, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="create-version-rs_main"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.create', { ruleset_id: 'rs_main' });
    expect(wrapper.find('[data-test="rulesets-notice"]').text()).toContain('rp-main-v4');
  });

  it('creates an immutable version from ruleset detail and shows the version and conflicts', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const fake = setupApi({
      'ruleset.get': () => ruleset,
      'rule.list': () => ({ items: [] }),
      'release.create': () => release({ ruleset_version: 'rp-main-v4', seq: 4, status: 'draft' }),
    });
    const wrapper = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();

    await wrapper.find('[data-test="create-version"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith('release.create', { ruleset_id: 'rs_main' });
    expect(wrapper.find('[data-test="version-notice"]').text()).toContain('rp-main-v4');
    expect(wrapper.find('[data-test="version-details"]').text()).toContain('rp-main-v4');
    expect(wrapper.find('[data-test="version-go-releases"]').exists()).toBe(true);
  });

  it('submits a version to the quality gate with an explicit evaluation mode', async () => {
    const { pinia } = installSession({ role: 'operator' });
    const draft = release({
      ruleset_version: 'rp-main-v4',
      seq: 4,
      status: 'draft',
      gate_run_id: null,
      gate_verdict: null,
      gate_result: null,
    });
    const fake = setupApi({
      'link.list': () => ({ items: [qjLink] }),
      'release.list': () => ({ items: [draft] }),
      'tenant.getSettings': () => settings,
      'release.submitGate': () => draft,
    });
    const wrapper = mountPage(GatesPage, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="gate-submit-rp-main-v4"]').trigger('click');
    expect(wrapper.find('[data-test="gate-submit-dialog"]').exists()).toBe(true);
    await wrapper.find('[data-test="gate-mode"]').setValue('hybrid_async');
    await wrapper.find('[data-test="gate-submit-confirm"]').trigger('click');
    await flushPromises();

    expect(fake.action).toHaveBeenCalledWith('release.submitGate', {
      ruleset_version: 'rp-main-v4',
      mode: 'hybrid_async',
    });
  });

  it('unblocks publishing after approval and publishes to experiment and production', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_approver' });
    const pending = release({ gate_verdict: 'pass', approval_status: 'pending' });
    const published: unknown[] = [];
    const fake = setupApi({
      'link.list': () => ({ items: [qjLink, trafficlab] }),
      'release.list': () => ({ items: [pending] }),
      'tenant.getSettings': () => settings,
      'release.approve': () => ({ ...pending, approval_status: 'approved' }),
      'release.publish': (input) => {
        published.push(input);
        return { ...pending, status: 'active' };
      },
    });
    const wrapper = mountPage(ApprovalsPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="publish-experiment-rp-main-v2"]').exists()).toBe(false);
    await wrapper.find('[data-test="approve-rp-main-v2"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.approve', {
      ruleset_version: 'rp-main-v2',
      reason: '通过审批',
    });

    await wrapper.find('[data-test="publish-experiment-rp-main-v2"]').trigger('click');
    await flushPromises();
    expect(published[0]).toEqual({ ruleset_version: 'rp-main-v2', target: 'trafficlab' });

    await wrapper.find('[data-test="publish-production-rp-main-v2"]').trigger('click');
    await flushPromises();
    expect(published[1]).toEqual({ ruleset_version: 'rp-main-v2', target: 'production' });
  });

  it('publishes a gated version to an experiment and keeps production disabled without approval', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_approver' });
    const draft = release({
      ruleset_version: 'rp-main-v4',
      seq: 4,
      status: 'draft',
      target: 'production',
      gate_verdict: 'pass',
      approval_status: 'none',
      approval_requested_by: null,
    });
    const fake = setupApi({
      'release.list': () => ({ items: [draft] }),
      'link.list': () => ({ items: [trafficlab] }),
      'release.submitGate': () => draft,
      'release.requestApproval': () => ({ ...draft, status: 'pending_approval', approval_status: 'pending' }),
      'release.publish': () => ({ ...draft, status: 'published_experiment' }),
    });
    const wrapper = mountPage(ReleasesPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="publish-production-rp-main-v4"]').attributes('disabled')).toBeDefined();

    await wrapper.find('[data-test="submit-gate-rp-main-v4"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.submitGate', {
      ruleset_version: 'rp-main-v4',
      mode: 'fast_llm',
    });

    await wrapper.find('[data-test="request-approval-rp-main-v4"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.requestApproval', {
      ruleset_version: 'rp-main-v4',
      reason: '提交审批',
    });

    await wrapper.find('[data-test="publish-experiment-rp-main-v4"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.publish', {
      ruleset_version: 'rp-main-v4',
      target: 'trafficlab',
    });
  });
});
