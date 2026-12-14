import { describe, expect, it, beforeEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import AppShell from '../src/layouts/AppShell.vue';
import {
  installSession,
  mountWithRouter,
  setViewportWidth,
  setupApi,
} from './helpers.js';

const baseHandlers = {
  me: () => ({
    actor: { type: 'user', id: 'usr_admin', role: 'tenant_admin', scopes: [] },
    user: { id: 'usr_admin', email: 'admin@acme.test', display_name: 'Admin' },
    tenant: { id: 'ten_1', slug: 'acme', name: 'Acme' },
    role: 'tenant_admin',
  }),
};

describe('AppShell', () => {
  beforeEach(() => {
    setViewportWidth(1440);
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('renders the 56px top bar, brand lockup, page title, theme toggle, token entry, and user menu', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="app-topbar"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="brand-lockup"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="topbar-title"]').text()).toBe('运营工作台');
    expect(wrapper.find('[data-test="theme-toggle"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="topbar-tokens"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="user-menu"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="sidebar-collapse"]').exists()).toBe(true);
    expect(wrapper.find('#main-content').exists()).toBe(true);
  });

  it('groups navigation into run, assets, AI, and settings with an active inset indicator', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    for (const group of ['run', 'assets', 'ai', 'settings']) {
      expect(wrapper.find(`[data-test="nav-group-${group}"]`).exists()).toBe(true);
    }
    expect(wrapper.find('[data-test="app-sidebar"]').exists()).toBe(true);
    const active = wrapper.find('.rp-nav-item.is-active');
    expect(active.exists()).toBe(true);
    expect(active.text()).toContain('运营工作台');
  });

  it('filters settings entries by role and hides the token entry for non-admins', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="nav-group-run"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="nav-group-settings"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="topbar-tokens"]').exists()).toBe(false);
  });

  it('collapses the desktop sidebar to an icon rail and persists the choice', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    await wrapper.find('[data-test="sidebar-collapse"]').trigger('click');
    expect(wrapper.find('[data-test="app-sidebar"]').classes()).toContain('rp-sidebar--rail');
    expect(window.sessionStorage.getItem('rp-sidebar')).toBe('collapsed');
  });

  it('switches to a mobile drawer with aria-modal, Esc close, and a focus trap', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi(baseHandlers);
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    setViewportWidth(480);
    await flushPromises();

    expect(wrapper.find('[data-test="app-sidebar"]').exists()).toBe(false);
    const trigger = wrapper.find('[data-test="nav-drawer-trigger"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes('aria-expanded')).toBe('false');

    await trigger.trigger('click');
    await flushPromises();
    expect(trigger.attributes('aria-expanded')).toBe('true');
    const panel = wrapper.find('[data-test="nav-drawer-panel"]');
    expect(panel.exists()).toBe(true);
    expect(panel.attributes('aria-modal')).toBe('true');
    expect(wrapper.find('[data-test="drawer-group-run"]').exists()).toBe(true);
    expect(wrapper.find('.rp-shell__body').attributes('inert')).toBeDefined();

    const focusables = panel.findAll<HTMLElement>(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    const first = focusables[0]?.element;
    const last = focusables[focusables.length - 1]?.element;
    expect(first).toBeTruthy();
    expect(last).toBeTruthy();
    last?.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    await flushPromises();
    expect(document.activeElement).toBe(first);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('[data-test="nav-drawer"]').exists()).toBe(false);
    expect(wrapper.find('.rp-shell__body').attributes('inert')).toBeUndefined();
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

  it('shows a demo banner when demo mode is enabled', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({
      ...baseHandlers,
      'demo.status': () => ({
        enabled: true,
        tenant: { slug: 'demo', name: 'RulePilot 演示空间' },
        accounts: [{ role: 'tenant_admin', email: 'demo-owner@rulepilot.demo', label: '演示管理员' }],
      }),
    });
    const { wrapper } = await mountWithRouter(AppShell, { pinia });
    await flushPromises();

    const banner = wrapper.find('[data-test="demo-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('演示模式');
    expect(banner.text()).toContain('当前为演示数据，将定时重置，部分操作已受限。');
    expect(banner.text()).toContain('返回介绍页');
  });
});
