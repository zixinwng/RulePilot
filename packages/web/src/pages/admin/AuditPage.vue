<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../../api/index.js';
import { useErrorCopy } from '../../composables/error-copy.js';
import { formatDateTime } from '../../composables/format.js';
import type { AuditEntry } from '../../api/types.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import FilterBar from '../../components/FilterBar.vue';
import DataTable from '../../components/DataTable.vue';
import type { DataColumn } from '../../components/data-table.js';
import AppButton from '../../components/AppButton.vue';
import ErrorState from '../../components/ErrorState.vue';
import TechnicalDetails from '../../components/TechnicalDetails.vue';

const api = useApi();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const entries = ref<AuditEntry[]>([]);
const total = ref(0);
const loading = ref(false);
const error = ref<unknown>(null);
const filters = reactive({
  action: '',
  target_type: '',
  target_id: '',
  actor_id: '',
  from: '',
  to: '',
});

const appliedCount = computed(
  () => Object.values(filters).filter((value) => value.trim()).length,
);

const columns = computed<DataColumn[]>(() => [
  { key: 'created_at', label: t('admin.audit.columns.time') },
  { key: 'actor', label: t('admin.audit.columns.actor') },
  { key: 'action', label: t('admin.audit.columns.action') },
  { key: 'target', label: t('admin.audit.columns.target') },
  { key: 'ip', label: t('admin.audit.columns.ip') },
]);

const rows = computed<Array<Record<string, unknown>>>(() =>
  entries.value.map((entry) => ({
    id: entry.id,
    created_at: formatDateTime(entry.created_at),
    actor: `${entry.actor_type}:${entry.actor_id}`,
    action: entry.action,
    target: `${entry.target_type ?? '—'}:${entry.target_id ?? '—'}`,
    ip: entry.ip ?? '—',
    detail: entry.detail,
  })),
);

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
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

function reset(): void {
  filters.action = '';
  filters.target_type = '';
  filters.target_id = '';
  filters.actor_id = '';
  filters.from = '';
  filters.to = '';
  void load();
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.settings')"
      :title="t('admin.audit.title')"
      :subtitle="t('admin.audit.subtitle')"
    >
      <StatusBadge tone="neutral">{{ t('admin.audit.total', { count: total }) }}</StatusBadge>
      <StatusBadge tone="info">{{ t('admin.audit.readonly') }}</StatusBadge>
    </PageHeader>

    <FilterBar :applied-count="appliedCount" @reset="reset">
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.action') }}</span>
        <input v-model="filters.action" class="rp-input" data-test="audit-action" :placeholder="t('admin.audit.actionPlaceholder')" />
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.targetType') }}</span>
        <input v-model="filters.target_type" class="rp-input" />
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.targetId') }}</span>
        <input v-model="filters.target_id" class="rp-input" />
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.actorId') }}</span>
        <input v-model="filters.actor_id" class="rp-input" />
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.from') }}</span>
        <input v-model="filters.from" class="rp-input" data-test="audit-from" />
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.audit.to') }}</span>
        <input v-model="filters.to" class="rp-input" />
      </label>
      <template #actions>
        <AppButton variant="secondary" size="sm" test-id="audit-search" @click="load">
          {{ t('admin.audit.search') }}
        </AppButton>
      </template>
    </FilterBar>

    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      row-test-prefix="audit-row"
      :empty-title="t('admin.audit.empty')"
      :empty-description="t('admin.audit.emptyHint')"
      test-id="audit-table"
    >
      <template #cell-actor="{ row }">
        <code>{{ row.actor }}</code>
      </template>
      <template #cell-action="{ row }">
        <StatusBadge tone="info">{{ row.action }}</StatusBadge>
      </template>
      <template #cell-target="{ row }">
        <code>{{ row.target }}</code>
      </template>
      <template #actions="{ row }">
        <TechnicalDetails
          :entries="[
            { label: t('admin.audit.detail'), value: JSON.stringify(row.detail ?? {}) },
          ]"
        />
      </template>
    </DataTable>
  </div>
</template>
