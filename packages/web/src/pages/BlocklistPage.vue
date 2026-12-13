<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { codeOf, messageOf, useApi } from '../api/index.js';
import type { BlocklistEntry, BlocklistVersion, SisterLink } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

type Dimension = 'blocked_query' | 'blocked_item' | 'blocked_shop' | 'blocked_category';

const api = useApi();
const session = useSessionStore();

const dimensions: Array<{ key: Dimension; label: string }> = [
  { key: 'blocked_query', label: '敏感词' },
  { key: 'blocked_item', label: '商品' },
  { key: 'blocked_shop', label: '店铺' },
  { key: 'blocked_category', label: '类目' },
];

const entries = ref<BlocklistEntry[]>([]);
const versions = ref<BlocklistVersion[]>([]);
const activeVersion = ref('gb-v0');
const activeTab = ref<Dimension>('blocked_query');
const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const lastVersion = ref<string | null>(null);
const forbidden = ref(false);

const emergencyOpen = ref(false);
const emergencyValue = ref('');
const emergencyReason = ref('');
const emergencyMatchMode = ref<'exact' | 'contains'>('contains');
const emergencyError = ref<string | null>(null);
const submitting = ref(false);

const restoreTarget = ref<string | null>(null);
const restoreReason = ref('');
const restoreError = ref<string | null>(null);
const removeTarget = ref<BlocklistEntry | null>(null);
const removeReason = ref('');
const removeError = ref<string | null>(null);

const canManage = computed(() => session.can('blocklist'));
const gatewayConnected = computed(() =>
  links.value.some((link) => link.type === 'searchgateway' && link.enabled),
);
const tabEntries = computed(() => entries.value.filter((entry) => entry.dimension === activeTab.value));

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [linkResponse, listResponse, versionResponse] = await Promise.all([
      api.action('link.list') as Promise<{ items?: SisterLink[] }>,
      api.action('blocklist.list') as Promise<{ blocklist_version?: string; items?: BlocklistEntry[] }>,
      api.action('blocklist.versions') as Promise<{ items?: BlocklistVersion[] }>,
    ]);
    links.value = linkResponse.items ?? [];
    entries.value = listResponse.items ?? [];
    activeVersion.value = listResponse.blocklist_version ?? 'gb-v0';
    versions.value = versionResponse.items ?? [];
    forbidden.value = false;
  } catch (caught) {
    const code = codeOf(caught);
    if (code === 'forbidden' || code === 'unauthorized') {
      forbidden.value = true;
      entries.value = [];
      versions.value = [];
    } else {
      error.value = messageOf(caught);
    }
  } finally {
    loading.value = false;
  }
}

function openEmergency(): void {
  emergencyValue.value = '';
  emergencyReason.value = '';
  emergencyError.value = null;
  emergencyMatchMode.value = activeTab.value === 'blocked_query' ? 'contains' : 'exact';
  emergencyOpen.value = true;
}

async function submitEmergency(reason: string): Promise<void> {
  if (!canManage.value) return;
  submitting.value = true;
  emergencyError.value = null;
  try {
    const change =
      activeTab.value === 'blocked_query'
        ? {
            action: 'add',
            dimension: activeTab.value,
            value: emergencyValue.value.trim(),
            match_mode: emergencyMatchMode.value,
          }
        : { action: 'add', dimension: activeTab.value, value: emergencyValue.value.trim() };
    const response = (await api.action('blocklist.publishEmergency', {
      reason,
      changes: [change],
    })) as {
      blocklist_version?: string;
      cache_invalidation?: { status?: string };
    };
    lastVersion.value = response.blocklist_version ?? null;
    notice.value = `紧急变更已生效：${response.blocklist_version ?? ''}（缓存失效 ${response.cache_invalidation?.status ?? 'skipped'}）`;
    emergencyOpen.value = false;
    await load();
  } catch (caught) {
    emergencyError.value = messageOf(caught);
  } finally {
    submitting.value = false;
  }
}

async function submitRestore(reason: string): Promise<void> {
  if (!restoreTarget.value) return;
  restoreError.value = null;
  submitting.value = true;
  try {
    const response = (await api.action('blocklist.rollback', {
      blocklist_version: restoreTarget.value,
      reason,
    })) as { blocklist_version?: string; source_version?: string };
    lastVersion.value = response.blocklist_version ?? null;
    notice.value = `已从 ${response.source_version ?? restoreTarget.value} 恢复为 ${response.blocklist_version ?? ''}`;
    restoreTarget.value = null;
    await load();
  } catch (caught) {
    restoreError.value = messageOf(caught);
  } finally {
    submitting.value = false;
  }
}

async function submitRemove(reason: string): Promise<void> {
  const target = removeTarget.value;
  if (!target) return;
  removeError.value = null;
  submitting.value = true;
  try {
    const response = (await api.action('blocklist.remove', {
      id: target.id,
      reason,
    })) as { blocklist_version?: string };
    lastVersion.value = response.blocklist_version ?? null;
    notice.value = `已移除 ${target.value}，新版本 ${response.blocklist_version ?? ''}`;
    removeTarget.value = null;
    await load();
  } catch (caught) {
    removeError.value = messageOf(caught);
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Emergency blocklist"
      title="全局敏感黑名单应急台"
      subtitle="独立于规则版本的紧急快通道：提交即生效，生成新的 gb-v 版本并触发 SearchGateway 缓存失效。"
    >
      <StatusBadge :tone="gatewayConnected ? 'success' : 'warning'">
        SearchGateway {{ gatewayConnected ? '已连接' : '未连接（5s TTL 兜底）' }}
      </StatusBadge>
      <StatusBadge tone="info">当前版本 {{ lastVersion ?? activeVersion }}</StatusBadge>
    </PageHeader>

    <p v-if="forbidden || !canManage" class="hint readonly" data-test="blocklist-readonly">
      只读：全局黑名单仅 tenant_admin / safety_operator 可操作，当前角色仅可查看可访问信息。
    </p>
    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice" data-test="blocklist-version">{{ notice }}</p>

    <section class="panel">
      <div class="tab-row">
        <button
          v-for="dimension in dimensions"
          :key="dimension.key"
          type="button"
          class="tab"
          :class="{ active: activeTab === dimension.key }"
          :data-test="`blocklist-tab-${dimension.key}`"
          @click="activeTab = dimension.key"
        >
          {{ dimension.label }}
        </button>
        <span class="spacer" />
        <button
          type="button"
          class="danger"
          :disabled="!canManage"
          data-test="emergency-add"
          @click="openEmergency"
        >
          紧急新增屏蔽
        </button>
      </div>

      <p v-if="loading" class="muted">加载黑名单…</p>
      <ul v-else class="entry-list">
        <li
          v-for="entry in tabEntries"
          :key="entry.id"
          :data-test="`blocklist-entry-${entry.id}`"
        >
          <div>
            <code>{{ entry.value }}</code>
            <StatusBadge :tone="entry.match_mode === 'contains' ? 'warning' : 'neutral'">
              {{ entry.match_mode }}
            </StatusBadge>
            <p class="muted">{{ entry.reason }} · {{ entry.created_by }} · {{ entry.created_at }}</p>
          </div>
          <button
            type="button"
            class="mini"
            :disabled="!canManage"
            :data-test="`remove-${entry.id}`"
            @click="removeTarget = entry; removeReason = ''"
          >
            移除
          </button>
        </li>
        <li v-if="!tabEntries.length" class="muted">该维度暂无生效条目。</li>
      </ul>
    </section>

    <section class="panel">
      <header class="panel-head">
        <h2>历史版本与一键恢复</h2>
        <span class="badge badge-neutral">{{ versions.length }} 个版本</span>
      </header>
      <p class="hint">恢复历史版本不会复活旧版本号，而是基于历史快照生成新的 gb-v 版本。</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>版本</th>
              <th>条目数</th>
              <th>原因</th>
              <th>操作人</th>
              <th>时间</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="version in versions" :key="version.blocklist_version" :data-test="`version-${version.blocklist_version}`">
              <td>
                <code>{{ version.blocklist_version }}</code>
                <StatusBadge v-if="version.blocklist_version === activeVersion" tone="success">active</StatusBadge>
              </td>
              <td>{{ version.entry_count }}</td>
              <td>{{ version.reason }}</td>
              <td><code>{{ version.actor_id }}</code></td>
              <td class="muted">{{ version.created_at }}</td>
              <td>
                <button
                  type="button"
                  class="secondary"
                  :disabled="!canManage"
                  :data-test="`restore-${version.blocklist_version}`"
                  @click="restoreTarget = version.blocklist_version; restoreReason = ''"
                >
                  恢复
                </button>
              </td>
            </tr>
            <tr v-if="!versions.length">
              <td colspan="6" class="muted">暂无历史版本。</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="emergencyOpen" class="modal-backdrop" data-test="emergency-dialog">
      <section class="modal">
        <h2>紧急新增 {{ dimensions.find((item) => item.key === activeTab)?.label }} 屏蔽</h2>
        <p class="hint">提交立即生效，跳过 TrafficLab 灰度、QueryJudge 门禁与生产审批。</p>
        <label class="field">
          <span>维度值</span>
          <input v-model="emergencyValue" data-test="emergency-value" placeholder="敏感词 / sku / 店铺 / 类目" />
        </label>
        <label v-if="activeTab === 'blocked_query'" class="field">
          <span>匹配模式</span>
          <select v-model="emergencyMatchMode" data-test="emergency-match-mode">
            <option value="contains">contains（默认）</option>
            <option value="exact">exact</option>
          </select>
        </label>
        <label class="field">
          <span>紧急原因（至少 5 个字符）</span>
          <textarea v-model="emergencyReason" data-test="emergency-reason" rows="3" />
        </label>
        <p v-if="emergencyError" class="error-text">{{ emergencyError }}</p>
        <footer class="modal-actions">
          <button type="button" class="secondary" @click="emergencyOpen = false">取消</button>
          <button
            type="button"
            class="danger"
            data-test="emergency-confirm"
            :disabled="
              submitting ||
              emergencyReason.trim().length < 5 ||
              !emergencyValue.trim()
            "
            @click="submitEmergency(emergencyReason.trim())"
          >
            立即生效
          </button>
        </footer>
      </section>
    </div>

    <ConfirmDialog
      :open="Boolean(restoreTarget)"
      title="恢复历史黑名单版本"
      test-id="restore-dialog"
      :min-reason="5"
      reason-label="恢复原因（至少 5 个字符）"
      reason-test="restore-reason"
      confirm-test="restore-confirm"
      confirm-text="生成新版本并恢复"
      @cancel="restoreTarget = null"
      @confirm="submitRestore"
    >
      将以 <code>{{ restoreTarget }}</code> 的快照生成新的生效版本。
    </ConfirmDialog>

    <ConfirmDialog
      :open="Boolean(removeTarget)"
      title="移除黑名单条目"
      test-id="remove-dialog"
      :min-reason="5"
      reason-label="移除原因（至少 5 个字符）"
      reason-test="remove-reason"
      confirm-test="remove-confirm"
      confirm-text="移除并生成新版本"
      tone="danger"
      @cancel="removeTarget = null"
      @confirm="submitRemove"
    >
      移除 <code>{{ removeTarget?.value }}</code> 会立即生成新的 gb-v 版本。
    </ConfirmDialog>
  </div>
</template>
