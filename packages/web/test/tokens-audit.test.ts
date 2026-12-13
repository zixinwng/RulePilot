import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import TokensPage from '../src/pages/admin/TokensPage.vue';
import AuditPage from '../src/pages/admin/AuditPage.vue';
import { installSession, mountPage, setupApi } from './helpers.js';

const tokens = [
  {
    id: 'tok_1',
    name: 'Gateway delivery',
    scopes: ['delivery:read'],
    last_used_at: null,
    revoked_at: null,
    created_at: '2026-12-13T00:00:00Z',
  },
];

const auditEntries = [
  {
    id: 'aud_1',
    tenant_id: 'ten_1',
    actor_type: 'user',
    actor_id: 'usr_admin',
    action: 'release.publish',
    target_type: 'ruleset_release',
    target_id: 'rp-main-v2',
    detail: { from: 'pending_approval', to: 'active' },
    ip: '127.0.0.1',
    created_at: '2026-12-13T00:00:00Z',
  },
];

describe('/admin/tokens', () => {
  it('creates a scoped token with one-time plaintext and revokes tokens', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    let createPayload: unknown;
    const fake = setupApi({
      'token.list': () => ({ items: tokens }),
      'token.create': (input) => {
        createPayload = input;
        return { token: 'rpt_plaintext_once', item: tokens[0] };
      },
      'token.revoke': () => ({ id: 'tok_1', revoked: true }),
    });
    const wrapper = mountPage(TokensPage, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="token-name"]').setValue('Agent token');
    await wrapper.find('[data-test="scope-rules:write"]').setValue(true);
    await wrapper.find('[data-test="token-create"]').trigger('click');
    await flushPromises();
    expect(createPayload).toEqual({ name: 'Agent token', scopes: ['rules:write'] });
    expect(wrapper.find('[data-test="token-plaintext"]').text()).toContain('rpt_plaintext_once');

    await wrapper.find('[data-test="revoke-tok_1"]').trigger('click');
    await wrapper.find('[data-test="revoke-confirm"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('token.revoke', { id: 'tok_1' });
  });

  it('shows a read-only forbidden state for non-admins', async () => {
    const { pinia } = installSession({ role: 'approver' });
    setupApi({ 'token.list': () => ({ items: [] }) });
    const wrapper = mountPage(TokensPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="tokens-readonly"]').text()).toContain('仅 tenant_admin');
    expect(wrapper.find('[data-test="token-create"]').attributes('disabled')).toBeDefined();
  });
});

describe('/admin/audit', () => {
  it('filters the immutable audit trail and exposes no edit controls', async () => {
    const { pinia } = installSession({ role: 'approver' });
    let payload: unknown;
    const fake = setupApi({
      'audit.list': (input) => {
        payload = input;
        return { items: auditEntries, total: 1, limit: 50, offset: 0 };
      },
    });
    const wrapper = mountPage(AuditPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="audit-row-aud_1"]').text()).toContain('release.publish');
    expect(wrapper.text()).not.toContain('删除');
    expect(wrapper.text()).not.toContain('编辑');

    await wrapper.find('[data-test="audit-action"]').setValue('release.publish');
    await wrapper.find('[data-test="audit-from"]').setValue('2026-12-01T00:00:00Z');
    await wrapper.find('[data-test="audit-search"]').trigger('click');
    await flushPromises();
    expect(payload).toMatchObject({ action: 'release.publish', from: '2026-12-01T00:00:00Z' });
    expect(fake.action).toHaveBeenCalledWith('audit.list', expect.anything());
  });
});
