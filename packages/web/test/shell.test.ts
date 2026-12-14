import { describe, expect, it, beforeEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import AppShell from '../src/layouts/AppShell.vue';
import { installSession, mountWithRouter, setupApi } from './helpers.js';

const baseHandlers = {
  me: () => ({
    actor: { type: 'user', id: 'usr_admin', role: 'tenant_admin', scopes: [] },
    user: { id: 'usr_admin', email: 'admin@acme.test', display_name: 'Admin' },
    tenant: { id: 'ten_1', slug: 'acme', name: 'Acme' },
    role: 'tenant_admin',
  }),
};

function demoHandlers() {
  return {
    ...baseHandlers,
    'demo.status': () => ({
      enabled: true,
      tenant: { slug: 'demo', name: 'RulePilot 演示空间' },
      accounts: [{ role: 'tenant_admin', email: 'demo-owner@rulepilot.demo', label: '演示管理员' }],
    }),
  };
}

describe('AppShell', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('renders the shared top bar, brand lockup, page title, theme toggle, token entry, and user menu', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    expect(wrapper.find('.sl-header').exists()).toBe(true);
    expect(wrapper.find('[data-test="brand-lockup"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="topbar-title"]').text()).toBe('运营工作台');
    expect(wrapper.find('[data-test="theme-toggle"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="topbar-tokens"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="user-menu"]').exists()).toBe(true);
    expect(wrapper.find('#sl-main-content').exists()).toBe(true);
  });

  it('groups role-filtered navigation into run, assets, AI, and settings sections', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    const headings = wrapper.findAll('.sl-nav__heading').map((heading) => heading.text());
    expect(headings).toEqual(['运行', '资产', 'AI', '设置']);
    expect(wrapper.find('.sl-nav__link.is-active').text()).toContain('运营工作台');
  });

  it('marks the workbench mode entry active from the query string', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, {
      pinia,
      path: '/workbench?mode=suggestions',
    });
    await flushPromises();

    expect(wrapper.find('.sl-nav__link.is-active').text()).toContain('AI 规则建议');
  });

  it('filters settings entries by role and hides the token entry for non-admins', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    const headings = wrapper.findAll('.sl-nav__heading').map((heading) => heading.text());
    expect(headings).toEqual(['运行', '资产', 'AI']);
    expect(wrapper.text()).not.toContain('系统集成');
    expect(wrapper.find('[data-test="topbar-tokens"]').exists()).toBe(false);
  });

  it('opens the shared mobile drawer and closes it with Escape', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    const trigger = wrapper.find('[data-test="nav-drawer-toggle"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes('aria-expanded')).toBe('false');

    await trigger.trigger('click');
    await flushPromises();
    expect(trigger.attributes('aria-expanded')).toBe('true');
    const drawer = wrapper.find('.sl-drawer-backdrop');
    expect(drawer.exists()).toBe(true);
    expect(drawer.attributes('role')).toBe('dialog');
    expect(drawer.attributes('aria-modal')).toBe('true');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('.sl-drawer-backdrop').exists()).toBe(false);
  });

  it('toggles the theme and announces it through the toggle', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="theme-toggle"]').trigger('click');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('rp-theme')).toBe('dark');
    expect(wrapper.find('[data-test="theme-toggle"]').attributes('aria-label')).toBe(
      '切换明暗主题',
    );
  });

  it('shows the subtle demo status chip in the header instead of a full-width banner', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(demoHandlers());
    const { wrapper, router } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="demo-status-chip"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="demo-banner"]').exists()).toBe(false);
    expect(wrapper.find('.rp-banner').exists()).toBe(false);

    const trigger = wrapper.find('[data-test="demo-status-trigger"]');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    await trigger.trigger('click');
    await flushPromises();

    expect(trigger.attributes('aria-expanded')).toBe('true');
    const popover = wrapper.find('[data-test="demo-status-popover"]');
    expect(popover.exists()).toBe(true);
    expect(popover.text()).toContain('演示模式');
    expect(popover.text()).toContain('当前为演示数据，将定时重置，部分操作已受限。');

    await wrapper.find('[data-test="demo-status-exit"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/');
  });
});
