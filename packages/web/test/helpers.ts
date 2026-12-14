import { createPinia, setActivePinia } from 'pinia';
import { mount, RouterLinkStub, type MountingOptions } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { Component } from 'vue';
import { vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { setApi, type Api } from '../src/api/index.js';
import { useSessionStore } from '../src/stores/session.js';
import { messages } from '../src/locales/zh-CN.js';

export type ActionHandler = (input: unknown) => unknown | Promise<unknown>;

export function testI18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages });
}

export function createFakeApi(handlers: Record<string, ActionHandler>) {
  const action = vi.fn(async (name: string, input: unknown) => {
    const handler = handlers[name];
    if (!handler) throw new Error(`Unexpected action: ${name}`);
    return handler(input);
  });
  const call = async (name: string, input: unknown = {}) => {
    const handler = handlers[name];
    if (!handler) throw new Error(`Unexpected api call: ${name}`);
    return handler(input);
  };
  const api = {
    action,
    me: () => call('me'),
    login: (input: unknown) => call('login', input),
    logout: () => call('logout'),
    setup: (input: unknown) => call('setup', input),
    register: (input: unknown) => call('register', input),
    demo: {
      status: () => call('demo.status'),
      session: (role: string) => call('demo.session', { role }),
    },
  } as unknown as Api;
  return { api, action };
}

export function installSession(options: {
  role?: 'tenant_admin' | 'approver' | 'safety_operator' | 'operator' | 'viewer';
  userId?: string;
} = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  session.$patch({
    loaded: true,
    authenticated: true,
    role: options.role ?? 'tenant_admin',
    user: {
      id: options.userId ?? 'usr_admin',
      email: 'admin@acme.test',
      display_name: 'Admin',
    },
    tenant: { id: 'ten_1', slug: 'acme', name: 'Acme' },
  });
  return { pinia, session };
}

export function mountPage(
  component: Component,
  options: {
    pinia: ReturnType<typeof createPinia>;
    props?: Record<string, unknown>;
  } & Omit<MountingOptions<Record<string, unknown>>, 'global' | 'props'> = {
    pinia: createPinia(),
  },
) {
  return mount(component, {
    props: options.props,
    global: {
      plugins: [options.pinia, testI18n()],
      stubs: {
        RouterLink: RouterLinkStub,
        RouterView: true,
      },
    },
    attachTo: document.body,
  });
}

export async function mountWithRouter(
  component: Component,
  options: {
    pinia: ReturnType<typeof createPinia>;
    path?: string;
    props?: Record<string, unknown>;
  },
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'landing', component: { template: '<div />' }, meta: { public: true } },
      { path: '/login', name: 'login', component: { template: '<div />' }, meta: { public: true } },
      {
        path: '/workbench',
        name: 'workbench',
        component: { template: '<div />' },
        meta: { title: 'pageTitles.workbench' },
      },
      { path: '/rulesets', name: 'rulesets', component: { template: '<div />' }, meta: { title: 'pageTitles.rulesets' } },
      { path: '/rulesets/:id', name: 'ruleset-detail', component: { template: '<div />' }, meta: { title: 'pageTitles.rulesetDetail' } },
      { path: '/releases', name: 'releases', component: { template: '<div />' }, meta: { title: 'pageTitles.releases' } },
      { path: '/gates', name: 'gates', component: { template: '<div />' }, meta: { title: 'pageTitles.gates' } },
      { path: '/approvals', name: 'approvals', component: { template: '<div />' }, meta: { title: 'pageTitles.approvals' } },
      { path: '/blocklist', name: 'blocklist', component: { template: '<div />' }, meta: { title: 'pageTitles.blocklist' } },
      { path: '/admin/connectors', name: 'connectors', component: { template: '<div />' }, meta: { title: 'pageTitles.connectors' } },
      { path: '/admin/integrations', name: 'integrations', component: { template: '<div />' }, meta: { title: 'pageTitles.integrations' } },
      { path: '/admin/tokens', name: 'tokens', component: { template: '<div />' }, meta: { title: 'pageTitles.tokens' } },
      { path: '/admin/audit', name: 'audit', component: { template: '<div />' }, meta: { title: 'pageTitles.audit' } },
    ],
  });
  await router.push(options.path ?? '/workbench');
  await router.isReady();
  const wrapper = mount(component, {
    props: options.props,
    global: { plugins: [options.pinia, testI18n(), router] },
    attachTo: document.body,
  });
  return { wrapper, router };
}

export function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
}

export function setupApi(handlers: Record<string, ActionHandler>) {
  const fake = createFakeApi(handlers);
  setApi(fake.api);
  return fake;
}

export const sampleItems = {
  device: {
    item_id: 'sku_16',
    title: 'Apple iPhone 16 128G',
    score: 11.2,
    rank: 1,
    category: '手机',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 5999,
    image_url: '',
    attributes: {},
    raw: {},
  },
  case: {
    item_id: 'sku_case_16p',
    title: 'iPhone 16 Pro 透明保护壳',
    score: 4.5,
    rank: 2,
    category: '配件',
    brand: 'Generic',
    shop_id: 'shop_accessory',
    price: 29,
    image_url: '',
    attributes: {},
    raw: {},
  },
};

export function previewFixture() {
  return {
    ruleset_id: 'rs_main',
    query: 'iphone16pro',
    query_hash: 'hash',
    ruleset_version: 'draft',
    blocklist_version: 'gb-v0',
    simulated_mode: 'local_rerank',
    policy_blocked: false,
    effective_query: 'iphone16pro',
    expanded_queries: [],
    before_items: [sampleItems.case, sampleItems.device],
    after_items: [sampleItems.device, sampleItems.case],
    diff: {
      promoted: [
        {
          item_id: 'sku_16',
          title: 'Apple iPhone 16 128G',
          before_rank: 2,
          after_rank: 1,
          delta: 1,
        },
      ],
      demoted: [
        {
          item_id: 'sku_case_16p',
          title: 'iPhone 16 Pro 透明保护壳',
          before_rank: 1,
          after_rank: 2,
          delta: 1,
        },
      ],
      blocked: [],
      added: [],
      removed: [],
    },
    conflicts: {
      blocking: [],
      warnings: [
        { severity: 'warning', code: 'boost_bury_stacking', rule_ids: ['rul_1'], detail: {} },
      ],
    },
    warnings: [],
  };
}

export const qjLink = {
  id: 'lnk_qj',
  type: 'queryjudge',
  name: 'QueryJudge',
  endpoint: 'https://qj.test',
  config: { gate_project_id: 'proj_1' },
  enabled: true,
  has_token: true,
  last_checked_at: null,
  status: 'unknown',
  created_at: '2026-12-13T00:00:00Z',
  updated_at: '2026-12-13T00:00:00Z',
};

export const releaseSettings = {
  require_qj_gate_for_production: false,
  require_two_person_approval: true,
};

export function releaseFixture(overrides: Record<string, unknown> = {}) {
  return {
    ruleset_version: 'rp-main-v2',
    ruleset_id: 'rs_main',
    seq: 2,
    target: 'production',
    status: 'pending_approval',
    compiled_payload: {
      schema_version: '2.0',
      ruleset_id: 'rs_main',
      ruleset_slug: 'main',
      ruleset_version: 'rp-main-v2',
      status: 'draft',
      compiled_at: '2026-12-13T00:00:00Z',
      rules: [
        {
          rule_id: 'rul_1',
          type: 'synonym',
          match: { mode: 'exact', pattern: 'iphone16pro' },
          priority: 10,
          starts_at: null,
          expires_at: null,
          payload: { direction: 'one_way', terms: ['iphone16pro', '苹果16 pro'] },
        },
      ],
    },
    conflict_summary: { blocking: [], warnings: [] },
    preview_snapshot: {
      queries: [{ query: 'iphone16pro', role: 'target' }],
      cluster_ids: ['clu_01'],
      case_ids: ['cas_01'],
      before_items: [{ item_id: 'sku_case_16p', title: '手机壳' }],
      after_items: [{ item_id: 'sku_16p', title: 'iPhone 16 Pro' }],
    },
    gate_run_id: 'gate_01',
    gate_mode: 'fast_llm',
    gate_verdict: 'pass',
    gate_result: {
      mode: 'fast_llm',
      status: 'completed',
      verdict: 'pass',
      metrics: {
        k: 10,
        baseline_ndcg: 0.712,
        candidate_ndcg: 0.758,
        ndcg_delta: 0.046,
        zero_result_rate_delta: -0.012,
        target_improved_ratio: 0.85,
        regressed_query_count: 0,
      },
      failed_checks: [],
      regressed_queries: [],
    },
    linked_experiment_id: 'exp_101',
    approval_status: 'pending',
    approval_requested_by: 'usr_requester',
    approved_by: null,
    published_by: null,
    created_at: '2026-12-13T00:00:00Z',
    published_at: null,
    rolled_back_at: null,
    ...overrides,
  };
}
