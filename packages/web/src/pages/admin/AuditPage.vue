<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { messageOf, useApi } from '../../api/index.js';
import type { AuditEntry } from '../../api/types.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import ErrorNotice from '../../components/ErrorNotice.vue';

const api = useApi();
const entries = ref<AuditEntry[]>([]);
const total = ref(0);
const loading = ref(false);
const error = ref<string | null>(null);
const filters = reactive({
  action: '',
  target_type: '',
  target_id: '',
  actor_id: '',
  from: '',
  to: '',
});

function buildFilters(): Record<string, unknown> {
  const payload: Record<string, unknown> = { limit: 100 };
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) payload[key] = value.trim();
  }
  return payload;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('audit.list', buildFilters())) as {
      items?: AuditEntry[];
      total?: number;
    };
    entries.value = response.items ?? [];
    total.value = response.total ?? entries.value.length;
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Audit trail"
      title="审计日志"
      subtitle="仅追加、不可篡改；可按操作者、Action、目标与时间范围检索。"
    >
      <StatusBadge tone="neutral">共 {{ total }} 条</StatusBadge>
      <StatusBadge tone="info">只读</StatusBadge>
    </PageHeader>

    <section class="panel filters">
      <label class="field">
        <span>Action</span>
        <input v-model="filters.action" data-test="audit-action" placeholder="release.publish" />
      </label>
      <label class="field">
        <span>Target type</span>
        <input v-model="filters.target_type" placeholder="ruleset_release" />
      </label>
      <label class="field">
        <span>Target ID</span>
        <input v-model="filters.target_id" placeholder="rp-main-v2" />
      </label>
      <label class="field">
        <span>Actor ID</span>
        <input v-model="filters.actor_id" placeholder="usr_…" />
      </label>
      <label class="field">
        <span>From</span>
        <input v-model="filters.from" data-test="audit-from" placeholder="2026-12-01T00:00:00Z" />
      </label>
      <label class="field">
        <span>To</span>
        <input v-model="filters.to" placeholder="2026-12-31T23:59:59Z" />
      </label>
      <button type="button" class="secondary" data-test="audit-search" @click="load">查询</button>
    </section>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="loading" class="muted">查询审计日志…</p>
    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Detail</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in entries" :key="entry.id" :data-test="`audit-row-${entry.id}`">
            <td class="muted">{{ entry.created_at }}</td>
            <td>
              <code>{{ entry.actor_type }}:{{ entry.actor_id }}</code>
            </td>
            <td><StatusBadge tone="info">{{ entry.action }}</StatusBadge></td>
            <td>
              <code>{{ entry.target_type ?? '—' }}:{{ entry.target_id ?? '—' }}</code>
            </td>
            <td><code class="detail-json">{{ JSON.stringify(entry.detail) }}</code></td>
            <td class="muted">{{ entry.ip ?? '—' }}</td>
          </tr>
          <tr v-if="!entries.length">
            <td colspan="6" class="muted">没有符合条件的审计记录。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
