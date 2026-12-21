<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi, codeOf } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatDateTime } from '../composables/format.js';
import type { BlocklistEntry, BlocklistVersion, SisterLink } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import AppSkeleton from '../components/AppSkeleton.vue';
import EmptyState from '../components/EmptyState.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import DataTable from '../components/DataTable.vue';
import type { DataColumn } from '../components/data-table.js';
import AppSelect from '../components/AppSelect.vue';

type Dimension = 'blocked_query' | 'blocked_item' | 'blocked_shop' | 'blocked_category';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const dimensions = computed<Array<{ key: Dimension; label: string }>>(() => [
  { key: 'blocked_query', label: t('enums.dimension.blocked_query') },
  { key: 'blocked_item', label: t('enums.dimension.blocked_item') },
  { key: 'blocked_shop', label: t('enums.dimension.blocked_shop') },
  { key: 'blocked_category', label: t('enums.dimension.blocked_category') },
]);

const entries = ref<BlocklistEntry[]>([]);
const versions = ref<BlocklistVersion[]>([]);
const activeVersion = ref('gb-v0');
const activeTab = ref<Dimension>('blocked_query');
const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const lastVersion = ref<string | null>(null);
const forbidden = ref(false);

const emergencyOpen = ref(false);
const emergencyValue = ref('');
const emergencyReason = ref('');
const emergencyMatchMode = ref<'exact' | 'contains'>('contains');
const emergencyError = ref<unknown>(null);
const submitting = ref(false);

const restoreTarget = ref<string | null>(null);
const restoreReason = ref('');
const restoreError = ref<unknown>(null);
const removeTarget = ref<BlocklistEntry | null>(null);
const removeReason = ref('');
const removeError = ref<unknown>(null);

const canManage = computed(() => session.can('blocklist'));
const gatewayConnected = computed(() =>
  links.value.some((link) => link.type === 'searchgateway' && link.enabled),
);
const tabEntries = computed(() => entries.value.filter((entry) => entry.dimension === activeTab.value));

const versionColumns = computed<DataColumn[]>(() => [
  { key: 'version', label: t('blocklist.versionColumns.version') },
  { key: 'entries', label: t('blocklist.versionColumns.entries'), align: 'right' },
  { key: 'reason', label: t('blocklist.versionColumns.reason') },
  { key: 'actor', label: t('blocklist.versionColumns.actor') },
  { key: 'created_at', label: t('blocklist.versionColumns.createdAt') },
]);

const versionRows = computed<Array<Record<string, unknown>>>(() =>
  versions.value.map((version) => ({
    id: version.blocklist_version,
    version: version.blocklist_version,
    entries: version.entry_count,
    reason: version.reason,
    actor: version.actor_id,
    created_at: formatDateTime(version.created_at),
    active: version.blocklist_version === activeVersion.value,
  })),
);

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
      error.value = caught;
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
    notice.value = `${t('blocklist.emergencyPublished')} · ${response.blocklist_version ?? ''}`;
    emergencyOpen.value = false;
    await load();
  } catch (caught) {
    emergencyError.value = caught;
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
    })) as { blocklist_version?: string };
    lastVersion.value = response.blocklist_version ?? null;
    notice.value = `${t('blocklist.restored')} · ${response.blocklist_version ?? ''}`;
    restoreTarget.value = null;
    await load();
  } catch (caught) {
    restoreError.value = caught;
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
    notice.value = `${t('blocklist.removed')} · ${response.blocklist_version ?? ''}`;
    removeTarget.value = null;
    await load();
  } catch (caught) {
    removeError.value = caught;
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.assets')"
      :title="t('blocklist.title')"
      :subtitle="t('blocklist.subtitle')"
    >
      <StatusBadge :tone="gatewayConnected ? 'success' : 'warning'">
        {{ t('enums.linkType.searchgateway') }} ·
        {{ gatewayConnected ? t('common.connected') : t('common.notConnected') }}
      </StatusBadge>
      <StatusBadge tone="info">
        {{ t('blocklist.currentVersion') }} {{ lastVersion ?? activeVersion }}
      </StatusBadge>
    </PageHeader>

    <p v-if="forbidden || !canManage" class="rp-hint" data-test="blocklist-readonly">
      {{ t('blocklist.readonly') }}
    </p>
    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice" role="status" data-test="blocklist-version">{{ notice }}</p>

    <section class="rp-panel rp-stack">
      <div class="rp-tabs" role="tablist">
        <button
          v-for="dimension in dimensions"
          :key="dimension.key"
          type="button"
          class="rp-tab"
          :class="{ 'is-active': activeTab === dimension.key }"
          role="tab"
          :aria-selected="activeTab === dimension.key"
          :data-test="`blocklist-tab-${dimension.key}`"
          @click="activeTab = dimension.key"
        >
          {{ dimension.label }}
        </button>
      </div>
      <div class="rp-inline">
        <AppButton
          variant="danger-ghost"
          :confirm="false"
          :disabled="!canManage"
          test-id="emergency-add"
          @click="openEmergency"
        >
          {{ t('blocklist.emergencyAdd') }}
        </AppButton>
      </div>

      <AppSkeleton v-if="loading" />
      <ul v-else-if="tabEntries.length" class="rp-stack" style="list-style: none; margin: 0; padding: 0">
        <li
          v-for="entry in tabEntries"
          :key="entry.id"
          class="rp-panel rp-inline"
          :data-test="`blocklist-entry-${entry.id}`"
        >
          <code>{{ entry.value }}</code>
          <StatusBadge :tone="entry.match_mode === 'contains' ? 'warning' : 'neutral'">
            {{ t(`enums.matchMode.${entry.match_mode}`) }}
          </StatusBadge>
          <span class="rp-hint">{{ entry.reason }} · {{ entry.created_by }} · {{ formatDateTime(entry.created_at) }}</span>
          <AppButton
            variant="danger-ghost"
            size="sm"
            :confirm="false"
            :disabled="!canManage"
            :test-id="`remove-${entry.id}`"
            @click="removeTarget = entry; removeReason = ''"
          >
            {{ t('blocklist.remove') }}
          </AppButton>
        </li>
      </ul>
      <EmptyState
        v-else
        :title="t('blocklist.empty')"
        :description="t('blocklist.emptyHint')"
        test-id="blocklist-empty"
      />
    </section>

    <section class="rp-stack">
      <header class="rp-panel__head">
        <div>
          <h2 class="rp-panel__title">{{ t('blocklist.versionsTitle') }}</h2>
          <p class="rp-panel__subtitle">{{ t('blocklist.versionsHint') }}</p>
        </div>
        <StatusBadge tone="neutral">{{ t('blocklist.versionCount', { count: versions.length }) }}</StatusBadge>
      </header>

      <DataTable
        :columns="versionColumns"
        :rows="versionRows"
        :loading="loading"
        row-test-prefix="version"
        :empty-title="t('blocklist.empty')"
        :empty-description="t('blocklist.emptyHint')"
        test-id="blocklist-versions"
      >
        <template #cell-version="{ row }">
          <code>{{ row.version }}</code>
          <StatusBadge v-if="row.active" tone="success">{{ t('blocklist.versionActive') }}</StatusBadge>
        </template>
        <template #cell-actor="{ row }">
          <code>{{ row.actor }}</code>
        </template>
        <template #actions="{ row }">
          <AppButton
            variant="secondary"
            size="sm"
            :disabled="!canManage"
            :test-id="`restore-${row.id}`"
            @click="restoreTarget = String(row.id); restoreReason = ''"
          >
            {{ t('blocklist.restore') }}
          </AppButton>
        </template>
      </DataTable>
    </section>

    <div v-if="emergencyOpen" class="rp-modal-backdrop" data-test="emergency-dialog">
      <section class="rp-modal" role="dialog" aria-modal="true">
        <h2 class="rp-modal__title">{{ t('blocklist.emergencyTitle') }}</h2>
        <p class="rp-hint">{{ t('blocklist.emergencyRisk') }}</p>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('blocklist.emergencyDimension') }}</span>
          <span class="rp-text-sm">
            {{ dimensions.find((item) => item.key === activeTab)?.label }}
          </span>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('blocklist.emergencyValue') }}</span>
          <input
            v-model="emergencyValue"
            class="rp-input"
            data-test="emergency-value"
            :placeholder="t('blocklist.emergencyValuePlaceholder')"
          />
        </label>
        <label v-if="activeTab === 'blocked_query'" class="rp-field">
          <span class="rp-field__label">{{ t('blocklist.emergencyMatchMode') }}</span>
          <AppSelect v-model="emergencyMatchMode" data-test="emergency-match-mode">
            <option value="contains">{{ t('enums.matchMode.contains') }}</option>
            <option value="exact">{{ t('enums.matchMode.exact') }}</option>
          </AppSelect>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('blocklist.emergencyReason') }}</span>
          <textarea v-model="emergencyReason" class="rp-textarea" data-test="emergency-reason" rows="3" />
        </label>
        <p v-if="emergencyError" class="rp-error-text">{{ errorText(emergencyError) }}</p>
        <footer class="rp-modal__actions">
          <AppButton variant="secondary" @click="emergencyOpen = false">
            {{ t('common.cancel') }}
          </AppButton>
          <AppButton
            variant="danger-ghost"
            :confirm="false"
            :disabled="submitting || emergencyReason.trim().length < 5 || !emergencyValue.trim()"
            test-id="emergency-confirm"
            @click="submitEmergency(emergencyReason.trim())"
          >
            {{ t('blocklist.emergencyConfirm') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <p v-if="restoreError" class="rp-error-text">{{ errorText(restoreError) }}</p>
    <ConfirmDialog
      :open="Boolean(restoreTarget)"
      :title="t('blocklist.restoreTitle')"
      test-id="restore-dialog"
      :min-reason="5"
      :reason-label="t('blocklist.restoreReason')"
      reason-test="restore-reason"
      confirm-test="restore-confirm"
      :confirm-text="t('blocklist.restoreConfirm')"
      @cancel="restoreTarget = null"
      @confirm="submitRestore"
    >
      {{ t('blocklist.restoreBody') }}
    </ConfirmDialog>

    <p v-if="removeError" class="rp-error-text">{{ errorText(removeError) }}</p>
    <ConfirmDialog
      :open="Boolean(removeTarget)"
      :title="t('blocklist.removeTitle')"
      test-id="remove-dialog"
      :min-reason="5"
      :reason-label="t('blocklist.removeReason')"
      reason-test="remove-reason"
      confirm-test="remove-confirm"
      :confirm-text="t('blocklist.removeConfirm')"
      tone="danger"
      @cancel="removeTarget = null"
      @confirm="submitRemove"
    >
      {{ t('blocklist.removeBody') }}
    </ConfirmDialog>
  </div>
</template>
