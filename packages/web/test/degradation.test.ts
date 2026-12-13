import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import WorkbenchPage from '../src/pages/WorkbenchPage.vue';
import RulesetDetailPage from '../src/pages/RulesetDetailPage.vue';
import BlocklistPage from '../src/pages/BlocklistPage.vue';
import IntegrationsPage from '../src/pages/admin/IntegrationsPage.vue';
import GatesPage from '../src/pages/GatesPage.vue';
import { installSession, mountPage, releaseSettings, setupApi } from './helpers.js';

const ruleset = {
  id: 'rs_main',
  slug: 'main',
  name: '主规则集',
  connector_id: 'con_demo',
  active_ruleset_version: null,
  next_seq: 1,
  conflict_summary: {},
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const gateway = {
  id: 'lnk_gw',
  type: 'searchgateway',
  name: 'Gateway',
  endpoint: 'https://gateway.test',
  config: {},
  enabled: true,
  has_token: true,
  last_checked_at: null,
  status: 'connected',
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const baseHandlers = {
  'ruleset.list': () => ({ items: [ruleset] }),
  'connector.list': () => ({
    items: [{ id: 'con_demo', name: 'Demo', type: 'demo', endpoint: null, config: {}, has_credentials: false }],
  }),
  'ruleset.get': () => ruleset,
  'rule.list': () => ({ items: [] }),
  'link.list': () => ({ items: [] }),
  'blocklist.list': () => ({ blocklist_version: 'gb-v0', items: [] }),
  'blocklist.versions': () => ({ items: [] }),
  'release.list': () => ({ items: [] }),
  'tenant.getSettings': () => releaseSettings,
};

describe('cross-page role matrix and standalone degradation', () => {
  it('keeps workbench and ruleset detail readable but read-only for viewers', async () => {
    const { pinia } = installSession({ role: 'viewer' });
    setupApi(baseHandlers);
    const workbench = mountPage(WorkbenchPage, { pinia });
    await flushPromises();
    expect(workbench.find('[data-test="workbench-readonly"]').exists()).toBe(true);
    expect(workbench.find('[data-test="workbench-preview"]').attributes('disabled')).toBeDefined();
    expect(workbench.text()).toContain('主规则集');

    const detail = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();
    expect(detail.find('[data-test="readonly-notice"]').exists()).toBe(true);
    expect(detail.find('[data-test="batch-enable"]').attributes('disabled')).toBeDefined();
  });

  it('lets safety operators use the blocklist while rules remain read-only', async () => {
    const { pinia } = installSession({ role: 'safety_operator' });
    setupApi(baseHandlers);
    const detail = mountPage(RulesetDetailPage, { pinia, props: { id: 'rs_main' } });
    await flushPromises();
    expect(detail.find('[data-test="readonly-notice"]').exists()).toBe(true);

    const blocklist = mountPage(BlocklistPage, { pinia });
    await flushPromises();
    expect(blocklist.find('[data-test="emergency-add"]').attributes('disabled')).toBeUndefined();
  });

  it('renders every page without runtime errors when only SearchGateway is connected', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({ ...baseHandlers, 'link.list': () => ({ items: [gateway] }) });

    const workbench = mountPage(WorkbenchPage, { pinia });
    await flushPromises();
    expect(workbench.find('[data-test="caseloop-not-connected"]').exists()).toBe(true);

    const integrations = mountPage(IntegrationsPage, { pinia });
    await flushPromises();
    expect(integrations.find('[data-test="link-disabled-trafficlab"]').text()).toContain('未连接');
    expect(integrations.find('[data-test="cache-test"]').attributes('disabled')).toBeUndefined();

    const gates = mountPage(GatesPage, { pinia });
    await flushPromises();
    expect(gates.find('[data-test="gate-not-connected"]').exists()).toBe(true);
  });
});
