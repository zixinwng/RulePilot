import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router/index.js';
import { useSessionStore } from '../src/stores/session.js';
import { setupApi } from './helpers.js';

function me(role: string) {
  return {
    actor: { type: 'user', id: 'usr_1', role, scopes: [] },
    user: { id: 'usr_1', email: 'user@acme.test', display_name: 'User' },
    tenant: { id: 'ten_1', slug: 'acme', name: 'Acme' },
    role,
  };
}

describe('router guards and session store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('redirects unauthenticated visitors to login', async () => {
    setupApi({
      me: async () => {
        throw Object.assign(new Error('Authentication required'), { code: 'unauthorized' });
      },
    });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/workbench');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.redirect).toBe('/workbench');
  });

  it('bootstraps the role and blocks viewers from admin-only routes', async () => {
    setupApi({ me: async () => me('viewer') });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/rulesets');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('rulesets');
    const session = useSessionStore();
    expect(session.role).toBe('viewer');
    expect(session.can('approve')).toBe(false);

    await router.push('/admin/tokens');
    expect(router.currentRoute.value.name).toBe('forbidden');
  });

  it('allows tenant admins into administration routes and exposes role helpers', async () => {
    setupApi({ me: async () => me('tenant_admin') });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/admin/audit');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('audit');
    const session = useSessionStore();
    expect(session.can('admin')).toBe(true);
    expect(session.can('blocklist')).toBe(true);
    expect(session.can('editRules')).toBe(true);
    expect(session.can('audit')).toBe(true);
  });

  it('logs in through the api client and records the session', async () => {
    setupApi({ login: async () => me('operator') });
    const session = useSessionStore();
    await session.login({ tenant_slug: 'acme', email: 'user@acme.test', password: 'secret-pass' });
    expect(session.authenticated).toBe(true);
    expect(session.role).toBe('operator');
    expect(session.can('editRules')).toBe(true);
    expect(session.can('approve')).toBe(false);
  });
});
