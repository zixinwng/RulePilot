<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { messageOf, useApi } from '../../api/index.js';
import type { SisterLink } from '../../api/types.js';
import { useSessionStore } from '../../stores/session.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import ErrorNotice from '../../components/ErrorNotice.vue';

type LinkType = SisterLink['type'];

const api = useApi();
const session = useSessionStore();

const types: Array<{ type: LinkType; label: string; description: string }> = [
  { type: 'caseloop', label: 'CaseLoop', description: '问题簇导入与发布/回滚回写' },
  { type: 'queryjudge', label: 'QueryJudge', description: '离线回归门禁与 gate.completed 回调' },
  { type: 'trafficlab', label: 'TrafficLab', description: '实验发布与 experiment.concluded 结论' },
  { type: 'searchgateway', label: 'SearchGateway', description: 'Delivery 拉取与黑名单缓存主动失效' },
];

const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const healthResults = ref<Record<string, Record<string, unknown>>>({});
const testing = ref<string | null>(null);
const cacheResult = ref<Record<string, unknown> | null>(null);
const cacheTesting = ref(false);
const editingType = ref<LinkType | null>(null);
const editingId = ref<string | null>(null);
const saving = ref(false);

const form = reactive({
  name: '',
  endpoint: '',
  token: '',
  gate_project_id: '',
  all_decisions: false,
  enabled: true,
});

const canAdmin = computed(() => session.can('admin'));
const gateway = computed(() => linkOf('searchgateway'));

function linkOf(type: LinkType): SisterLink | undefined {
  return links.value.find((link) => link.type === type);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('link.list')) as { items?: SisterLink[] };
    links.value = response.items ?? [];
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

function openForm(type: LinkType): void {
  const existing = linkOf(type);
  editingType.value = type;
  editingId.value = existing?.id ?? null;
  form.name = existing?.name ?? type;
  form.endpoint = existing?.endpoint ?? '';
  form.token = '';
  form.gate_project_id =
    typeof existing?.config?.gate_project_id === 'string' ? existing.config.gate_project_id : '';
  form.all_decisions = existing?.config?.all_decisions === true;
  form.enabled = existing?.enabled ?? true;
}

async function save(): Promise<void> {
  if (!editingType.value) return;
  saving.value = true;
  error.value = null;
  try {
    const config: Record<string, unknown> = {};
    if (editingType.value === 'queryjudge') config.gate_project_id = form.gate_project_id.trim();
    if (editingType.value === 'trafficlab') config.all_decisions = form.all_decisions;
    const payload: Record<string, unknown> = {
      type: editingType.value,
      name: form.name.trim(),
      endpoint: form.endpoint.trim(),
      config,
      enabled: form.enabled,
      ...(form.token.trim() ? { token: form.token.trim() } : {}),
    };
    if (editingId.value) {
      await api.action('link.update', { id: editingId.value, ...payload });
      notice.value = `已更新 ${editingType.value} 集成`;
    } else {
      await api.action('link.create', payload);
      notice.value = `已创建 ${editingType.value} 集成`;
    }
    editingType.value = null;
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    saving.value = false;
  }
}

async function health(link: SisterLink): Promise<void> {
  testing.value = link.type;
  error.value = null;
  try {
    const result = (await api.action('link.test', { id: link.id })) as Record<string, unknown>;
    healthResults.value = { ...healthResults.value, [link.type]: result };
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    testing.value = null;
  }
}

async function testCache(): Promise<void> {
  cacheTesting.value = true;
  error.value = null;
  try {
    cacheResult.value = (await api.action('link.testCacheInvalidation', {})) as Record<string, unknown>;
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    cacheTesting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Integrations"
      title="姐妹系统集成"
      subtitle="四类 Link 的端点、加密凭据、健康检查与 SearchGateway 缓存失效测试。"
    >
      <StatusBadge tone="info">{{ links.filter((link) => link.enabled).length }} 个启用</StatusBadge>
    </PageHeader>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div class="integration-grid">
      <article
        v-for="entry in types"
        :key="entry.type"
        class="panel integration-card"
        :data-test="`link-card-${entry.type}`"
      >
        <header class="panel-head">
          <div>
            <h2>{{ entry.label }}</h2>
            <p class="muted">{{ entry.description }}</p>
          </div>
          <StatusBadge :tone="linkOf(entry.type)?.enabled ? 'success' : 'neutral'">
            {{ linkOf(entry.type)?.enabled ? '已连接' : '未连接' }}
          </StatusBadge>
        </header>

        <template v-if="linkOf(entry.type)">
          <p class="muted">{{ linkOf(entry.type)?.endpoint }}</p>
          <p class="credential-line" :data-test="`has-token-${entry.type}`">
            Token / Secret：
            {{ linkOf(entry.type)?.has_token ? '已配置（AES-256-GCM 加密）' : '未配置' }}
          </p>
          <p class="muted">
            最近检查：{{ linkOf(entry.type)?.last_checked_at ?? '—' }} · 状态
            {{ linkOf(entry.type)?.status }}
          </p>
          <p v-if="entry.type === 'queryjudge'" class="muted">
            gate_project_id：<code>{{ linkOf('queryjudge')?.config?.gate_project_id ?? '—' }}</code>
          </p>
          <p v-if="entry.type === 'trafficlab'" class="muted">
            all_decisions：{{ linkOf('trafficlab')?.config?.all_decisions ? 'true' : 'false' }}
          </p>
          <div
            v-if="healthResults[entry.type]"
            class="notice"
            :data-test="`link-health-result-${entry.type}`"
          >
            健康检查：{{ healthResults[entry.type]?.status }} ·
            {{ healthResults[entry.type]?.last_checked_at }}
          </div>
          <button
            type="button"
            class="secondary"
            :disabled="testing === entry.type"
            :data-test="`link-health-${entry.type}`"
            @click="health(linkOf(entry.type)!)"
          >
            运行健康检查
          </button>
        </template>
        <p v-else class="not-connected" :data-test="`link-disabled-${entry.type}`">未连接</p>

        <footer class="card-footer">
          <button
            type="button"
            class="secondary"
            :disabled="!canAdmin"
            :data-test="`link-configure-${entry.type}`"
            @click="openForm(entry.type)"
          >
            {{ linkOf(entry.type) ? '编辑集成' : '配置集成' }}
          </button>
        </footer>
      </article>
    </div>

    <section class="panel">
      <header class="panel-head">
        <div>
          <h2>SearchGateway 缓存失效测试</h2>
          <p class="muted">发送签名请求到 /internal/cache/invalidate，并展示投递版本、HTTP 状态与延迟。</p>
        </div>
        <StatusBadge :tone="gateway ? 'success' : 'warning'">
          {{ gateway ? 'Gateway 已配置' : 'Gateway 未配置' }}
        </StatusBadge>
      </header>
      <button
        type="button"
        class="secondary"
        :disabled="!canAdmin || !gateway || cacheTesting"
        data-test="cache-test"
        @click="testCache"
      >
        {{ cacheTesting ? '测试中…' : '测试缓存失效' }}
      </button>
      <p v-if="!gateway" class="hint">未配置 SearchGateway 时依赖其 5 秒 TTL 自动刷新。</p>
      <div v-if="cacheResult" class="notice" data-test="cache-test-result">
        投递版本 {{ cacheResult.blocklist_version }} · HTTP {{ cacheResult.http_status }} ·
        {{ cacheResult.latency_ms }}ms · delivery {{ cacheResult.delivery_id }} ·
        {{ cacheResult.ok ? '成功' : cacheResult.error ?? '失败' }}
      </div>
    </section>

    <form v-if="editingType" class="panel connector-form" @submit.prevent="save">
      <header class="panel-head">
        <h2>{{ editingId ? '编辑' : '新建' }} {{ editingType }} 集成</h2>
        <button type="button" class="secondary" @click="editingType = null">关闭</button>
      </header>
      <div class="grid-2">
        <label class="field">
          <span>名称</span>
          <input v-model="form.name" data-test="integration-name" required />
        </label>
        <label class="field">
          <span>Endpoint</span>
          <input v-model="form.endpoint" data-test="integration-endpoint" required />
        </label>
      </div>
      <label class="field">
        <span>Token / Webhook Secret（留空保持原值）</span>
        <input v-model="form.token" type="password" data-test="integration-token" autocomplete="off" />
      </label>
      <label v-if="editingType === 'queryjudge'" class="field">
        <span>gate_project_id（必填）</span>
        <input v-model="form.gate_project_id" data-test="integration-gate-project" />
      </label>
      <label v-if="editingType === 'trafficlab'" class="switch">
        <input v-model="form.all_decisions" type="checkbox" /> all_decisions（订阅全部决策）
      </label>
      <label class="switch">
        <input v-model="form.enabled" type="checkbox" /> 启用该集成
      </label>
      <footer class="card-footer">
        <button type="submit" class="primary" :disabled="saving" data-test="integration-save">
          {{ saving ? '保存中…' : '保存集成' }}
        </button>
      </footer>
    </form>
  </div>
</template>
