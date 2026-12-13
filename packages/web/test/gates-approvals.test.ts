import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import GatesPage from '../src/pages/GatesPage.vue';
import ApprovalsPage from '../src/pages/ApprovalsPage.vue';
import {
  installSession,
  mountPage,
  qjLink,
  releaseFixture as release,
  releaseSettings as settings,
  setupApi,
} from './helpers.js';

describe('/gates', () => {
  it('renders pass/fail verdicts, metrics, regressions, and refreshes a gate', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    const failing = release({
      ruleset_version: 'rp-main-v3',
      seq: 3,
      gate_run_id: 'gate_02',
      gate_verdict: 'fail',
      gate_result: {
        mode: 'hybrid_async',
        status: 'completed',
        verdict: 'fail',
        metrics: {
          k: 10,
          baseline_ndcg: 0.7,
          candidate_ndcg: 0.62,
          ndcg_delta: -0.08,
          zero_result_rate_delta: 0.02,
          target_improved_ratio: 0.2,
          regressed_query_count: 1,
        },
        failed_checks: [{ code: 'max_ndcg_drop', detail: { threshold: 0.01, actual: 0.08 } }],
        regressed_queries: [{ query: 'iphone16pro', delta: -0.2 }],
      },
    });
    const fake = setupApi({
      'link.list': () => ({ items: [qjLink] }),
      'release.list': () => ({ items: [release(), failing] }),
      'tenant.getSettings': () => settings,
      'release.refreshGate': () => release(),
      'tenant.updateSettings': () => ({ ...settings, require_qj_gate_for_production: true }),
    });
    const wrapper = mountPage(GatesPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="gate-card-rp-main-v2"]').text()).toContain('Pass');
    expect(wrapper.find('[data-test="gate-metrics-rp-main-v2"]').text()).toContain('0.712');
    expect(wrapper.find('[data-test="gate-metrics-rp-main-v2"]').text()).toContain('0.758');
    expect(wrapper.find('[data-test="gate-card-rp-main-v3"]').text()).toContain('Fail');
    expect(wrapper.find('[data-test="gate-regressions-rp-main-v3"]').text()).toContain('iphone16pro');
    expect(wrapper.find('[data-test="gate-regressions-rp-main-v3"]').text()).toContain(
      'max_ndcg_drop',
    );

    await wrapper.find('[data-test="gate-refresh-rp-main-v2"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.refreshGate', {
      ruleset_version: 'rp-main-v2',
    });

    await wrapper.find('[data-test="gate-toggle"]').setValue(true);
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('tenant.updateSettings', {
      require_qj_gate_for_production: true,
    });
  });

  it('shows the not-connected state and hides the mandatory gate toggle without QueryJudge', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({
      'link.list': () => ({ items: [] }),
      'release.list': () => ({ items: [release()] }),
      'tenant.getSettings': () => settings,
    });
    const wrapper = mountPage(GatesPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="gate-not-connected"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="gate-toggle"]').exists()).toBe(false);
  });
});

describe('/approvals', () => {
  it('shows diff, gate, provenance, and blocks approval when the gate has not passed', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_approver' });
    setupApi({
      'link.list': () => ({ items: [qjLink] }),
      'release.list': () => ({ items: [release({ gate_verdict: 'fail' })] }),
      'tenant.getSettings': () => ({ ...settings, require_qj_gate_for_production: true }),
      'release.reject': () => ({ ...release(), status: 'draft' }),
    });
    const wrapper = mountPage(ApprovalsPage, { pinia });
    await flushPromises();

    expect(wrapper.text()).toContain('clu_01');
    expect(wrapper.text()).toContain('gate_01');
    expect(wrapper.text()).toContain('Fail');
    const approve = wrapper.find('[data-test="approve-rp-main-v2"]');
    expect(approve.attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="approval-disabled-reason-rp-main-v2"]').text()).toContain(
      '门禁',
    );

    await wrapper.find('[data-test="reject-rp-main-v2"]').trigger('click');
    expect(wrapper.find('[data-test="reject-dialog"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="reject-confirm"]').attributes('disabled')).toBeDefined();
    await wrapper.find('[data-test="reject-reason"]').setValue('门禁未通过，请修复后重新提交');
    await wrapper.find('[data-test="reject-confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('已驳回');
  });

  it('requires a different reviewer for self-requested approvals', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_requester' });
    setupApi({
      'link.list': () => ({ items: [qjLink] }),
      'release.list': () => ({ items: [release({ gate_verdict: 'pass' })] }),
      'tenant.getSettings': () => settings,
    });
    const wrapper = mountPage(ApprovalsPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="approve-rp-main-v2"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="approval-disabled-reason-rp-main-v2"]').text()).toContain(
      '第二位',
    );
  });

  it('approves when the reviewer is different and the gate passed', async () => {
    const { pinia } = installSession({ role: 'approver', userId: 'usr_approver' });
    const fake = setupApi({
      'link.list': () => ({ items: [qjLink] }),
      'release.list': () => ({ items: [release({ gate_verdict: 'pass' })] }),
      'tenant.getSettings': () => ({ ...settings, require_qj_gate_for_production: true }),
      'release.approve': () => ({ ...release(), approval_status: 'approved' }),
    });
    const wrapper = mountPage(ApprovalsPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="approve-rp-main-v2"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('release.approve', {
      ruleset_version: 'rp-main-v2',
      reason: '通过审批',
    });
    expect(wrapper.text()).toContain('已批准');
  });
});
