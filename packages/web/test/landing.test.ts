import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import LandingPage from '../src/pages/LandingPage.vue';
import { createAppRouter } from '../src/router/index.js';
import { useSessionStore } from '../src/stores/session.js';
import {
  installSession,
  mountWithRouter,
  setupApi,
} from './helpers.js';

function me(role = 'tenant_admin') {
  return {
    actor: { type: 'user', id: 'usr_demo', role, scopes: [] },
    user: { id: 'usr_demo', email: 'demo@rulepilot.demo', display_name: 'Demo' },
    tenant: { id: 'ten_demo', slug: 'demo', name: 'RulePilot 演示空间' },
    role,
  };
}

beforeEach(() => {
  if (!document.querySelector('meta[name="description"]')) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'description');
    meta.setAttribute('content', '');
    document.head.appendChild(meta);
  }
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('public landing route', () => {
  it('renders without authentication and keeps console routes guarded', async () => {
    setActivePinia(createPinia());
    setupApi({
      me: async () => {
        throw Object.assign(new Error('Authentication required'), { code: 'unauthorized' });
      },
    });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('landing');
    expect(router.currentRoute.value.meta.public).toBe(true);

    await router.push('/workbench');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/workbench');
  });

  it('renders the hero, three-step demo, capabilities, and a public page title', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({ 'demo.status': () => ({ enabled: false }) });
    const { wrapper } = await mountWithRouter(LandingPage, { pinia, path: '/' });
    await flushPromises();

    expect(wrapper.find('[data-test="landing-page"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('让搜索问题从发现到修复');
    expect(wrapper.text()).toContain('三步看懂 RulePilot');
    expect(wrapper.text()).toContain('AI 规则生成');
    expect(wrapper.text()).toContain('示例数据仅用于说明产品流程');
    expect(document.title).toBe('RulePilot · AI 搜索干预驾驶舱');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toContain(
      'AI 起草搜索干预规则',
    );

    await wrapper.find('[data-test="landing-step-2"]').trigger('click');
    expect(wrapper.find('[data-test="landing-demo-panel"]').text()).toContain('审阅 AI 起草');
  });

  it('offers the console entry to authenticated users', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({ 'demo.status': () => ({ enabled: false }) });
    const { wrapper } = await mountWithRouter(LandingPage, { pinia, path: '/' });
    await flushPromises();
    expect(wrapper.find('[data-test="landing-console-link"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="landing-login"]').exists()).toBe(false);
  });
});

describe('demo entry', () => {
  const enabledStatus = {
    enabled: true,
    tenant: { slug: 'demo', name: 'RulePilot 演示空间' },
    accounts: [
      { role: 'tenant_admin', email: 'demo-owner@rulepilot.demo', label: '演示管理员' },
      { role: 'approver', email: 'demo-approver@rulepilot.demo', label: '演示审批人' },
    ],
    seed_version: '2026-12-13.1',
  };

  it('shows both roles and enters the workbench through the quick-session endpoint', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    const sessionCalls: Array<{ role: string }> = [];
    setupApi({
      'demo.status': () => enabledStatus,
      'demo.session': (input) => {
        sessionCalls.push(input as { role: string });
        return {
        role: 'tenant_admin',
        user: { id: 'usr_demo', email: 'demo-owner@rulepilot.demo', display_name: 'Demo' },
        tenant: { id: 'ten_demo', slug: 'demo', name: 'RulePilot 演示空间' },
          redirect_url: '/workbench',
          expires_in_seconds: 3600,
        };
      },
      me: () => me('tenant_admin'),
    });
    const { wrapper, router } = await mountWithRouter(LandingPage, { pinia, path: '/' });
    await flushPromises();

    const owner = wrapper.find('[data-test="demo-owner"]');
    const approver = wrapper.find('[data-test="demo-approver"]');
    expect(owner.exists()).toBe(true);
    expect(approver.exists()).toBe(true);
    expect(wrapper.text()).toContain('demo-owner@rulepilot.demo');
    expect(wrapper.text()).not.toContain('password');
    expect(wrapper.text()).not.toContain('token');

    await owner.trigger('click');
    await flushPromises();
    expect(sessionCalls).toEqual([{ role: 'tenant_admin' }]);
    expect(useSessionStore().authenticated).toBe(true);
    expect(router.currentRoute.value.path).toBe('/workbench');
  });

  it('falls back to the normal login entry when demo mode is closed', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi({ 'demo.status': () => ({ enabled: false }) });
    const { wrapper } = await mountWithRouter(LandingPage, { pinia, path: '/' });
    await flushPromises();

    expect(wrapper.find('[data-test="demo-owner"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="demo-unavailable"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="landing-login"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="landing-console-link"]').exists()).toBe(true);
  });

  it('does not block the page when the demo status request fails', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi({
      'demo.status': () => {
        throw Object.assign(new Error('offline'), { code: 'upstream_error' });
      },
    });
    const { wrapper } = await mountWithRouter(LandingPage, { pinia, path: '/' });
    await flushPromises();

    expect(wrapper.find('[data-test="landing-page"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="demo-unavailable"]').exists()).toBe(true);
  });
});
