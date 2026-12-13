import { describe, expect, it } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ConnectorsPage from '../src/pages/admin/ConnectorsPage.vue';
import IntegrationsPage from '../src/pages/admin/IntegrationsPage.vue';
import { installSession, mountPage, qjLink, setupApi } from './helpers.js';

const restConnector = {
  id: 'con_rest',
  name: '搜索引擎',
  type: 'rest_json',
  endpoint: 'https://search.test/api',
  config: {
    items_path: 'data.items',
    fields: { item_id: 'id', title: 'name', price: 'price' },
  },
  has_credentials: true,
  status: 'connected',
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const demoConnector = {
  id: 'con_demo',
  name: 'Demo',
  type: 'demo',
  endpoint: null,
  config: {},
  has_credentials: false,
  status: 'connected',
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

const gatewayLink = {
  ...qjLink,
  id: 'lnk_gw',
  type: 'searchgateway',
  name: 'SearchGateway',
  endpoint: 'https://gateway.test',
  config: {},
};

describe('/admin/connectors', () => {
  it('masks credentials, previews REST mappings, and runs a test query', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    const fake = setupApi({
      'connector.list': () => ({ items: [restConnector, demoConnector] }),
      'connector.test': () => ({
        ok: true,
        connector_id: 'con_rest',
        item_count: 1,
        total: 1,
        took_ms: 18,
        sample: [{ item_id: 'sku_16', title: 'iPhone 16', score: 9.1 }],
      }),
    });
    const wrapper = mountPage(ConnectorsPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="connector-row-con_rest"]').text()).toContain('搜索引擎');
    expect(wrapper.find('[data-test="has-credentials-con_rest"]').text()).toContain('已配置');
    expect(wrapper.text()).not.toContain('super-secret');
    expect(wrapper.find('[data-test="rest-mapping-con_rest"]').exists()).toBe(true);

    await wrapper.find('[data-test="connector-test-con_rest"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('connector.test', {
      id: 'con_rest',
      query: 'iphone',
    });
    expect(wrapper.find('[data-test="connector-test-result-con_rest"]').text()).toContain('18');
    expect(wrapper.find('[data-test="connector-test-result-con_rest"]').text()).toContain('sku_16');
  });

  it('creates a demo connector without endpoint credentials', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    let payload: unknown;
    setupApi({
      'connector.list': () => ({ items: [demoConnector] }),
      'connector.create': (input) => {
        payload = input;
        return { ...demoConnector, id: 'con_new' };
      },
    });
    const wrapper = mountPage(ConnectorsPage, { pinia });
    await flushPromises();
    await wrapper.find('[data-test="connector-new"]').trigger('click');
    await wrapper.find('[data-test="connector-name"]').setValue('演示连接器');
    await wrapper.find('[data-test="connector-type"]').setValue('demo');
    expect(wrapper.find('[data-test="connector-endpoint"]').exists()).toBe(false);
    await wrapper.find('[data-test="connector-save"]').trigger('click');
    await flushPromises();
    expect(payload).toMatchObject({ name: '演示连接器', type: 'demo' });
    expect(payload).not.toHaveProperty('endpoint');
  });
});

describe('/admin/integrations', () => {
  it('shows masked tokens, runs health checks, and tests cache invalidation', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    const fake = setupApi({
      'link.list': () => ({ items: [qjLink, gatewayLink] }),
      'link.test': () => ({
        id: 'lnk_qj',
        status: 'connected',
        last_checked_at: '2026-12-13T00:00:00Z',
      }),
      'link.testCacheInvalidation': () => ({
        ok: true,
        http_status: 200,
        blocklist_version: 'gb-v7',
        latency_ms: 12,
        delivery_id: 'whd_1',
      }),
    });
    const wrapper = mountPage(IntegrationsPage, { pinia });
    await flushPromises();

    expect(wrapper.find('[data-test="link-card-queryjudge"]').text()).toContain('QueryJudge');
    expect(wrapper.find('[data-test="has-token-queryjudge"]').text()).toContain('已配置');
    await wrapper.find('[data-test="link-health-queryjudge"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('link.test', { id: 'lnk_qj' });
    expect(wrapper.find('[data-test="link-health-result-queryjudge"]').text()).toContain(
      'connected',
    );

    await wrapper.find('[data-test="cache-test"]').trigger('click');
    await flushPromises();
    expect(fake.action).toHaveBeenCalledWith('link.testCacheInvalidation', {});
    expect(wrapper.find('[data-test="cache-test-result"]').text()).toContain('gb-v7');
    expect(wrapper.find('[data-test="cache-test-result"]').text()).toContain('200');
  });

  it('marks missing integration types as not connected', async () => {
    const { pinia } = installSession({ role: 'tenant_admin' });
    setupApi({ 'link.list': () => ({ items: [] }) });
    const wrapper = mountPage(IntegrationsPage, { pinia });
    await flushPromises();
    expect(wrapper.find('[data-test="link-disabled-trafficlab"]').text()).toContain('未连接');
    expect(wrapper.find('[data-test="cache-test"]').attributes('disabled')).toBeDefined();
  });
});
