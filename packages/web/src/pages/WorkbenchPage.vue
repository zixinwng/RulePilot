<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { normalizeQuery } from '@rulepilot/api-client';
import { messageOf, useApi } from '../api/index.js';
import type {
  CaseLoopCluster,
  Connector,
  PreviewResult,
  Rule,
  Ruleset,
  SearchItem,
  SisterLink,
} from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import ItemCard from '../components/ItemCard.vue';
import DiffPanel from '../components/DiffPanel.vue';
import RuleDrawer from '../components/RuleDrawer.vue';

const api = useApi();
const session = useSessionStore();

const rulesets = ref<Ruleset[]>([]);
const connectors = ref<Connector[]>([]);
const links = ref<SisterLink[]>([]);
const rules = ref<Rule[]>([]);
const selectedRulesetId = ref('');
const selectedConnectorId = ref('');
const query = ref('');
const preview = ref<PreviewResult | null>(null);
const loading = ref(false);
const previewing = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

const clusterDrawerOpen = ref(false);
const clusters = ref<CaseLoopCluster[]>([]);
const clusterError = ref<string | null>(null);
const clusterLoading = ref(false);

const pinTarget = ref<SearchItem | null>(null);
const pinPosition = ref(1);
const boostTarget = ref<SearchItem | null>(null);
const boostMode = ref<'multiply' | 'add'>('multiply');
const boostWeight = ref(2);
const buryTarget = ref<SearchItem | null>(null);
const buryMode = ref<'multiply' | 'demote_to_bottom'>('multiply');
const buryWeight = ref(0.2);
const globalTarget = ref<SearchItem | null>(null);
const globalError = ref<string | null>(null);
const globalVersion = ref<string | null>(null);

const canIntervene = computed(() => session.can('editRules'));
const canPreview = computed(() =>
  session.hasRole(['tenant_admin', 'approver', 'operator', 'safety_operator']),
);
const canGlobal = computed(() => session.can('blocklist'));
const caseloopConnected = computed(() =>
  links.value.some((link) => link.type === 'caseloop' && link.enabled),
);
const selectedRuleset = computed(() =>
  rulesets.value.find((ruleset) => ruleset.id === selectedRulesetId.value),
);

function ruleMatches(rule: Rule, value: string): boolean {
  if (!value.trim()) return false;
  const normalized = normalizeQuery(value);
  const pattern = normalizeQuery(rule.match.pattern ?? '');
  if (rule.match.mode === 'any') return true;
  if (rule.match.mode === 'exact') return normalized === pattern;
  if (rule.match.mode === 'contains') return normalized.includes(pattern);
  if (rule.match.mode === 'regex') {
    try {
      return new RegExp(pattern).test(normalized);
    } catch {
      return false;
    }
  }
  return false;
}

const matchedRules = computed(() => rules.value.filter((rule) => ruleMatches(rule, query.value)));

async function loadContext(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [rulesetResponse, connectorResponse, linkResponse] = await Promise.all([
      api.action('ruleset.list') as Promise<{ items?: Ruleset[] }>,
      api.action('connector.list') as Promise<{ items?: Connector[] }>,
      api.action('link.list') as Promise<{ items?: SisterLink[] }>,
    ]);
    rulesets.value = rulesetResponse.items ?? [];
    connectors.value = connectorResponse.items ?? [];
    links.value = linkResponse.items ?? [];
    if (!selectedRulesetId.value) selectedRulesetId.value = rulesets.value[0]?.id ?? '';
    if (!selectedConnectorId.value) {
      selectedConnectorId.value =
        selectedRuleset.value?.connector_id ?? connectors.value[0]?.id ?? '';
    }
    await loadRules();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

async function loadRules(): Promise<void> {
  if (!selectedRulesetId.value) {
    rules.value = [];
    return;
  }
  try {
    const response = (await api.action('rule.list', {
      ruleset_id: selectedRulesetId.value,
    })) as { items?: Rule[] };
    rules.value = response.items ?? [];
  } catch (caught) {
    rules.value = [];
    error.value = messageOf(caught);
  }
}

async function onRulesetChange(): Promise<void> {
  selectedConnectorId.value =
    selectedRuleset.value?.connector_id ?? connectors.value[0]?.id ?? '';
  await loadRules();
}

async function runPreview(): Promise<void> {
  error.value = null;
  notice.value = null;
  if (!selectedRulesetId.value || !selectedConnectorId.value || !query.value.trim()) {
    error.value = '请选择规则集、连接器并输入查询后再预览。';
    return;
  }
  previewing.value = true;
  try {
    preview.value = (await api.action('workbench.searchPreview', {
      ruleset_id: selectedRulesetId.value,
      connector_id: selectedConnectorId.value,
      query: query.value.trim(),
    })) as PreviewResult;
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    previewing.value = false;
  }
}

async function refreshAfterMutation(): Promise<void> {
  await loadRules();
  if (preview.value) await runPreview();
}

async function createRule(input: Record<string, unknown>): Promise<void> {
  try {
    await api.action('rule.create', {
      ruleset_id: selectedRulesetId.value,
      ...input,
    });
    notice.value = '草稿规则已写入，沙箱预览已刷新。';
    await refreshAfterMutation();
  } catch (caught) {
    error.value = messageOf(caught);
  }
}

async function toggleRule(rule: Rule): Promise<void> {
  try {
    await api.action('rule.update', { id: rule.id, enabled: !rule.enabled });
    await refreshAfterMutation();
  } catch (caught) {
    error.value = messageOf(caught);
  }
}

async function confirmPin(): Promise<void> {
  const target = pinTarget.value;
  if (!target) return;
  await createRule({
    type: 'pin',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 10,
    payload: { pins: [{ item_id: target.item_id, position: Number(pinPosition.value) }] },
    enabled: true,
    expires_at: null,
  });
  pinTarget.value = null;
}

async function confirmBoost(): Promise<void> {
  const target = boostTarget.value;
  if (!target) return;
  await createRule({
    type: 'boost',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 20,
    payload: {
      scope: 'items',
      values: [target.item_id],
      mode: boostMode.value,
      weight: Number(boostWeight.value),
    },
    enabled: true,
    expires_at: null,
  });
  boostTarget.value = null;
}

async function confirmBury(): Promise<void> {
  const target = buryTarget.value;
  if (!target) return;
  await createRule({
    type: 'bury',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 20,
    payload: {
      scope: 'items',
      values: [target.item_id],
      mode: buryMode.value,
      ...(buryMode.value === 'multiply' ? { weight: Number(buryWeight.value) } : {}),
    },
    enabled: true,
    expires_at: null,
  });
  buryTarget.value = null;
}

async function blockForQuery(target: SearchItem): Promise<void> {
  await createRule({
    type: 'block',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 30,
    payload: { scope: 'items', values: [target.item_id] },
    enabled: true,
    expires_at: null,
  });
}

async function publishGlobal(reason: string): Promise<void> {
  const target = globalTarget.value;
  if (!target) return;
  globalError.value = null;
  try {
    const response = (await api.action('blocklist.publishEmergency', {
      reason,
      changes: [{ action: 'add', dimension: 'blocked_item', value: target.item_id }],
    })) as { blocklist_version?: string };
    globalVersion.value = response.blocklist_version ?? null;
    notice.value = `全局黑名单已生效：${response.blocklist_version ?? ''}`;
    globalTarget.value = null;
    await refreshAfterMutation();
  } catch (caught) {
    globalError.value = messageOf(caught);
  }
}

async function openClusters(): Promise<void> {
  clusterDrawerOpen.value = true;
  clusterError.value = null;
  clusterLoading.value = true;
  try {
    const response = (await api.action('caseloop.listClusters', {})) as {
      items?: CaseLoopCluster[];
      clusters?: CaseLoopCluster[];
    };
    clusters.value = response.items ?? response.clusters ?? [];
  } catch (caught) {
    clusterError.value = messageOf(caught);
  } finally {
    clusterLoading.value = false;
  }
}

function pickClusterQuery(cluster: CaseLoopCluster): void {
  const representative = cluster.representative_queries?.[0];
  if (representative) query.value = representative.query;
  clusterDrawerOpen.value = false;
}

onMounted(loadContext);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Workbench"
      title="所见即所得运营台"
      subtitle="选择规则集、连接器与查询，实时预览规则干预后的结果差异。"
    >
      <StatusBadge :tone="caseloopConnected ? 'success' : 'neutral'">
        CaseLoop {{ caseloopConnected ? '已连接' : '未连接' }}
      </StatusBadge>
      <StatusBadge :tone="canIntervene ? 'info' : 'warning'">
        {{ canIntervene ? '可编辑' : '只读' }}
      </StatusBadge>
    </PageHeader>

    <section class="panel workbench-context">
      <label class="field">
        <span>规则集</span>
        <select
          v-model="selectedRulesetId"
          data-test="workbench-ruleset"
          @change="onRulesetChange"
        >
          <option v-for="ruleset in rulesets" :key="ruleset.id" :value="ruleset.id">
            {{ ruleset.name }} · {{ ruleset.active_ruleset_version ?? 'draft' }}
          </option>
        </select>
      </label>
      <label class="field">
        <span>连接器</span>
        <select v-model="selectedConnectorId" data-test="workbench-connector">
          <option v-for="connector in connectors" :key="connector.id" :value="connector.id">
            {{ connector.name }} ({{ connector.type }})
          </option>
        </select>
      </label>
      <label class="field grow">
        <span>测试 Query</span>
        <input
          v-model="query"
          data-test="workbench-query"
          placeholder="iphone16pro"
          @keyup.enter="runPreview"
        />
      </label>
      <button
        type="button"
        class="primary"
        data-test="workbench-preview"
        :disabled="previewing || !canPreview"
        :title="canPreview ? '运行沙箱预览' : '只读角色不可运行沙箱预览'"
        @click="runPreview"
      >
        {{ previewing ? '预览中…' : '运行沙箱预览' }}
      </button>
      <button
        v-if="caseloopConnected"
        type="button"
        class="secondary"
        data-test="caseloop-import"
        @click="openClusters"
      >
        导入 CaseLoop 簇
      </button>
      <span v-else class="muted" data-test="caseloop-not-connected">CaseLoop 未连接</span>
    </section>

    <p v-if="!canPreview" class="hint readonly" data-test="workbench-readonly">
      当前角色为只读：沙箱预览与规则写入已禁用，规则与发布信息仍可查看。
    </p>
    <p v-else-if="!canIntervene" class="hint readonly" data-test="workbench-readonly">
      当前角色可运行只读预览并使用全局黑名单，但规则编辑仍为只读。
    </p>
    <p v-if="!canGlobal" class="hint role-hint" data-test="role-explanation">
      全局黑名单需 safety_operator 或 tenant_admin 角色，当前角色不可用。
    </p>

    <div v-if="error" data-test="workbench-error">
      <ErrorNotice :message="error" retry-test="workbench-retry" @retry="runPreview" />
    </div>
    <p v-if="notice" class="notice" data-test="workbench-notice">{{ notice }}</p>
    <p v-if="globalError" class="error-text">{{ globalError }}</p>

    <div class="workbench-grid">
      <RuleDrawer
        :rules="matchedRules"
        :query="query"
        :connector-id="selectedConnectorId"
        :can-edit="canIntervene"
        @create="createRule"
        @toggle="toggleRule"
      />

      <section class="panel center-column">
        <header class="panel-head">
          <h2>基线商品卡片流</h2>
          <span class="badge badge-neutral">{{ preview?.before_items.length ?? 0 }} 条</span>
        </header>
        <p v-if="loading" class="muted">正在加载运营台上下文…</p>
        <p v-else-if="!preview" class="muted">
          输入查询并运行预览后，将显示连接器返回的实时基线商品卡片。
        </p>
        <div v-else class="card-stream">
          <ItemCard
            v-for="(item, index) in preview.before_items"
            :key="item.item_id"
            :item="{ ...item, rank: item.rank ?? index + 1 }"
            :can-intervene="canIntervene"
            :can-global="canGlobal"
            disabled-reason="仅 safety_operator 或 tenant_admin 可加入全局黑名单"
            @pin="(target) => { pinTarget = target; pinPosition = 1; }"
            @boost="(target) => { boostTarget = target; }"
            @bury="(target) => { buryTarget = target; }"
            @block="blockForQuery"
            @global-block="(target) => { globalTarget = target; globalError = null; }"
          />
        </div>
        <p v-if="globalVersion" class="notice" data-test="global-version">
          全局黑名单已生效：{{ globalVersion }}
        </p>
      </section>

      <DiffPanel v-if="preview" :preview="preview" />
      <section v-else class="panel diff-panel">
        <h2>Before vs After</h2>
        <p class="muted">运行预览后显示新上榜、升降、屏蔽与冲突徽标。</p>
      </section>
    </div>

    <div v-if="clusterDrawerOpen" class="modal-backdrop" data-test="cluster-drawer">
      <aside class="modal wide">
        <header class="panel-head">
          <h2>CaseLoop 待治理簇</h2>
          <button type="button" class="secondary" @click="clusterDrawerOpen = false">关闭</button>
        </header>
        <p v-if="clusterLoading" class="muted">加载中…</p>
        <ErrorNotice v-if="clusterError" :message="clusterError" @retry="openClusters" />
        <ul class="cluster-list">
          <li v-for="cluster in clusters" :key="cluster.cluster_id">
            <div>
              <h3>{{ cluster.title }}</h3>
              <p class="muted">
                {{ cluster.root_cause_category }} · 影响 PV {{ cluster.affected_pv ?? 0 }} · Case
                {{ cluster.case_count ?? 0 }}
              </p>
              <p>{{ cluster.root_cause_summary }}</p>
            </div>
            <button type="button" class="secondary" @click="pickClusterQuery(cluster)">使用代表词</button>
          </li>
          <li v-if="!clusterLoading && !clusters.length" class="muted">暂无待治理簇</li>
        </ul>
      </aside>
    </div>

    <div v-if="pinTarget" class="modal-backdrop" data-test="pin-dialog">
      <section class="modal">
        <h2>置顶商品</h2>
        <p>{{ pinTarget.title }} · <code>{{ pinTarget.item_id }}</code></p>
        <label class="field">
          <span>目标坑位（1-based）</span>
          <input v-model.number="pinPosition" type="number" min="1" data-test="pin-position" />
        </label>
        <footer class="modal-actions">
          <button type="button" class="secondary" @click="pinTarget = null">取消</button>
          <button
            type="button"
            class="primary"
            data-test="pin-confirm"
            :disabled="Number(pinPosition) < 1"
            @click="confirmPin"
          >
            确认置顶
          </button>
        </footer>
      </section>
    </div>

    <div v-if="boostTarget" class="modal-backdrop" data-test="boost-dialog">
      <section class="modal">
        <h2>加权商品</h2>
        <p>{{ boostTarget.title }}</p>
        <label class="field">
          <span>模式</span>
          <select v-model="boostMode" data-test="boost-mode">
            <option value="multiply">multiply (1, 10]</option>
            <option value="add">add (0, 1000]</option>
          </select>
        </label>
        <label class="field">
          <span>权重</span>
          <input v-model.number="boostWeight" type="number" step="0.1" data-test="boost-weight" />
        </label>
        <footer class="modal-actions">
          <button type="button" class="secondary" @click="boostTarget = null">取消</button>
          <button type="button" class="primary" data-test="boost-confirm" @click="confirmBoost">确认加权</button>
        </footer>
      </section>
    </div>

    <div v-if="buryTarget" class="modal-backdrop" data-test="bury-dialog">
      <section class="modal">
        <h2>降权商品</h2>
        <p>{{ buryTarget.title }}</p>
        <label class="field">
          <span>模式</span>
          <select v-model="buryMode" data-test="bury-mode">
            <option value="multiply">multiply [0.01, 1)</option>
            <option value="demote_to_bottom">demote_to_bottom</option>
          </select>
        </label>
        <label v-if="buryMode === 'multiply'" class="field">
          <span>权重</span>
          <input v-model.number="buryWeight" type="number" step="0.01" data-test="bury-weight" />
        </label>
        <footer class="modal-actions">
          <button type="button" class="secondary" @click="buryTarget = null">取消</button>
          <button type="button" class="primary" data-test="bury-confirm" @click="confirmBury">确认降权</button>
        </footer>
      </section>
    </div>

    <ConfirmDialog
      :open="Boolean(globalTarget)"
      title="加入全局黑名单"
      test-id="global-dialog"
      :with-reason="true"
      :min-reason="5"
      reason-label="紧急原因（至少 5 个字符）"
      reason-test="global-reason"
      confirm-test="global-confirm"
      confirm-text="立即生效"
      tone="danger"
      @cancel="globalTarget = null"
      @confirm="publishGlobal"
    >
      将 <code>{{ globalTarget?.item_id }}</code> 加入全局黑名单会立即生效并跳过审批，请确认原因。
    </ConfirmDialog>
  </div>
</template>
