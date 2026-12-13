<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { Rule, Ruleset } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';

const props = defineProps<{ id: string }>();
const api = useApi();
const session = useSessionStore();

const ruleset = ref<Ruleset | null>(null);
const rules = ref<Rule[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const batchSummary = ref<string | null>(null);
const filterType = ref('');
const filterEnabled = ref('');
const filterExpiration = ref('');
const filterSourceCluster = ref('');
const selected = ref<string[]>([]);
const busy = ref(false);

const canEdit = computed(() => session.can('editRules'));

const now = Date.now();

function expiryState(rule: Rule): 'expired' | 'expiring_soon' | 'active' {
  if (!rule.expires_at) return 'active';
  const expires = Date.parse(rule.expires_at);
  if (Number.isNaN(expires)) return 'active';
  if (expires <= now) return 'expired';
  if (expires <= now + 60 * 60 * 1000) return 'expiring_soon';
  return 'active';
}

const filteredRules = computed(() =>
  rules.value.filter((rule) => {
    if (filterType.value && rule.type !== filterType.value) return false;
    if (filterEnabled.value === 'true' && !rule.enabled) return false;
    if (filterEnabled.value === 'false' && rule.enabled) return false;
    if (filterExpiration.value && expiryState(rule) !== filterExpiration.value) return false;
    if (filterSourceCluster.value.trim() && rule.source_cluster_id !== filterSourceCluster.value.trim()) {
      return false;
    }
    return true;
  }),
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  selected.value = [];
  try {
    const [rulesetResponse, ruleResponse] = await Promise.all([
      api.action('ruleset.get', { id: props.id }) as Promise<Ruleset>,
      api.action('rule.list', { ruleset_id: props.id }) as Promise<{ items?: Rule[] }>,
    ]);
    ruleset.value = rulesetResponse;
    rules.value = ruleResponse.items ?? [];
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

function toggleSelection(ruleId: string, checked: boolean): void {
  selected.value = checked
    ? [...new Set([...selected.value, ruleId])]
    : selected.value.filter((id) => id !== ruleId);
}

async function batch(action: 'rule.batchEnable' | 'rule.batchDisable'): Promise<void> {
  if (!selected.value.length) return;
  busy.value = true;
  error.value = null;
  try {
    const response = (await api.action(action, {
      ruleset_id: props.id,
      ids: selected.value,
    })) as { updated?: number };
    batchSummary.value = `已${action === 'rule.batchEnable' ? '启用' : '停用'} ${response.updated ?? selected.value.length} 条规则`;
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    busy.value = false;
  }
}

async function toggleRule(rule: Rule): Promise<void> {
  try {
    await api.action('rule.update', { id: rule.id, enabled: !rule.enabled });
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      :title="ruleset?.name ?? '规则详情'"
      eyebrow="Ruleset detail"
      :subtitle="`slug ${ruleset?.slug ?? props.id} · 活跃版本 ${ruleset?.active_ruleset_version ?? 'draft'}`"
    >
      <RouterLink class="button-link secondary" to="/rulesets">返回规则集</RouterLink>
    </PageHeader>

    <p v-if="!canEdit" class="hint readonly" data-test="readonly-notice">
      当前角色为只读，所有编辑、启停与发布入口均已禁用。
    </p>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="batchSummary" class="notice" data-test="batch-summary">{{ batchSummary }}</p>

    <section class="panel filters">
      <label class="field">
        <span>原语类型</span>
        <select v-model="filterType" data-test="filter-type">
          <option value="">全部</option>
          <option value="rewrite">rewrite</option>
          <option value="synonym">synonym</option>
          <option value="fallback">fallback</option>
          <option value="boost">boost</option>
          <option value="bury">bury</option>
          <option value="pin">pin</option>
          <option value="block">block</option>
        </select>
      </label>
      <label class="field">
        <span>启用状态</span>
        <select v-model="filterEnabled" data-test="filter-enabled">
          <option value="">全部</option>
          <option value="true">已启用</option>
          <option value="false">已停用</option>
        </select>
      </label>
      <label class="field">
        <span>过期状态</span>
        <select v-model="filterExpiration" data-test="filter-expiration">
          <option value="">全部</option>
          <option value="active">生效中</option>
          <option value="expiring_soon">1 小时内过期</option>
          <option value="expired">已过期</option>
        </select>
      </label>
      <label class="field">
        <span>来源簇</span>
        <input v-model="filterSourceCluster" data-test="filter-source-cluster" placeholder="clu_01" />
      </label>
      <div class="filter-actions">
        <button
          type="button"
          class="secondary"
          :disabled="!canEdit || !selected.length || busy"
          data-test="batch-enable"
          @click="batch('rule.batchEnable')"
        >
          批量启用
        </button>
        <button
          type="button"
          class="secondary"
          :disabled="!canEdit || !selected.length || busy"
          data-test="batch-disable"
          @click="batch('rule.batchDisable')"
        >
          批量停用
        </button>
      </div>
    </section>

    <p v-if="loading" class="muted">加载规则…</p>
    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th></th>
            <th>类型</th>
            <th>匹配</th>
            <th>优先级</th>
            <th>启用</th>
            <th>时间窗口</th>
            <th>来源</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="rule in filteredRules"
            :key="rule.id"
            :data-test="`rule-row-${rule.id}`"
            :class="{ 'row-expired': expiryState(rule) === 'expired' }"
          >
            <td>
              <input
                type="checkbox"
                :checked="selected.includes(rule.id)"
                :disabled="!canEdit"
                :data-test="`select-rule-${rule.id}`"
                @change="toggleSelection(rule.id, ($event.target as HTMLInputElement).checked)"
              />
            </td>
            <td><StatusBadge tone="info">{{ rule.type }}</StatusBadge></td>
            <td>
              <code>{{ rule.match.mode }}</code>
              <span class="muted">{{ rule.match.pattern || 'any' }}</span>
            </td>
            <td>{{ rule.priority }}</td>
            <td>
              <label class="switch">
                <input
                  type="checkbox"
                  :checked="rule.enabled"
                  :disabled="!canEdit"
                  :data-test="`toggle-rule-${rule.id}`"
                  @change="toggleRule(rule)"
                />
                {{ rule.enabled ? '启用' : '停用' }}
              </label>
            </td>
            <td>
              <span class="muted">{{ rule.starts_at ?? '—' }} → {{ rule.expires_at ?? '∞' }}</span>
              <StatusBadge
                v-if="expiryState(rule) === 'expired'"
                tone="danger"
                :data-test="`expiry-warning-${rule.id}`"
              >
                已过期
              </StatusBadge>
              <StatusBadge
                v-else-if="expiryState(rule) === 'expiring_soon'"
                tone="warning"
                :data-test="`expiry-warning-${rule.id}`"
              >
                即将过期
              </StatusBadge>
            </td>
            <td>
              <span v-if="rule.source_cluster_id"><code>{{ rule.source_cluster_id }}</code></span>
              <span v-else class="muted">—</span>
            </td>
          </tr>
          <tr v-if="!filteredRules.length">
            <td colspan="7" class="muted">没有符合筛选条件的规则。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
