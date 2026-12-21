<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatDateTime } from '../composables/format.js';
import type { Release, Rule, Ruleset } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import FilterBar from '../components/FilterBar.vue';
import DataTable from '../components/DataTable.vue';
import type { DataColumn } from '../components/data-table.js';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import TechnicalDetails from '../components/TechnicalDetails.vue';
import AppSelect from '../components/AppSelect.vue';

const props = defineProps<{ id: string }>();
const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const ruleset = ref<Ruleset | null>(null);
const rules = ref<Rule[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const batchSummary = ref<string | null>(null);
const filterType = ref('');
const filterEnabled = ref('');
const filterExpiration = ref('');
const filterSourceCluster = ref('');
const selected = ref<string[]>([]);
const busy = ref(false);
const creatingVersion = ref(false);
const createdVersion = ref<Release | null>(null);

const canEdit = computed(() => session.can('editRules'));
const now = Date.now();

const types = ['rewrite', 'synonym', 'fallback', 'boost', 'bury', 'pin', 'block'];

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

const appliedCount = computed(
  () =>
    [filterType.value, filterEnabled.value, filterExpiration.value, filterSourceCluster.value].filter(
      (value) => Boolean(value.trim()),
    ).length,
);

const columns = computed<DataColumn[]>(() => [
  { key: 'select', label: '', width: '32px' },
  { key: 'type', label: t('rulesets.detail.columns.type') },
  { key: 'match', label: t('rulesets.detail.columns.match') },
  { key: 'priority', label: t('rulesets.detail.columns.priority'), align: 'right' },
  { key: 'enabled', label: t('rulesets.detail.columns.enabled') },
  { key: 'window', label: t('rulesets.detail.columns.window') },
  { key: 'source', label: t('rulesets.detail.columns.source') },
]);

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
    error.value = caught;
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
    batchSummary.value = t('rulesets.detail.batchSummary', {
      count: response.updated ?? selected.value.length,
    });
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    busy.value = false;
  }
}

async function toggleRule(rule: Rule): Promise<void> {
  try {
    await api.action('rule.update', { id: rule.id, enabled: !rule.enabled });
    await load();
  } catch (caught) {
    error.value = caught;
  }
}

function resetFilters(): void {
  filterType.value = '';
  filterEnabled.value = '';
  filterExpiration.value = '';
  filterSourceCluster.value = '';
}

async function createVersion(): Promise<void> {
  creatingVersion.value = true;
  error.value = null;
  try {
    createdVersion.value = (await api.action('release.create', {
      ruleset_id: props.id,
    })) as Release;
    notice.value = `${t('releases.versionCreated')} · ${createdVersion.value.ruleset_version}`;
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    creatingVersion.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('pageTitles.rulesets')"
      :title="ruleset?.name ?? t('pageTitles.rulesetDetail')"
      :subtitle="
        t('rulesets.detail.subtitle', {
          version: ruleset?.active_ruleset_version ?? t('rulesets.detail.draftVersion'),
          count: rules.length,
        })
      "
    >
      <RouterLink class="rp-button rp-button--ghost" to="/rulesets" data-test="ruleset-back">
        {{ t('rulesets.detail.back') }}
      </RouterLink>
      <AppButton
        v-if="canEdit"
        variant="primary"
        :loading="creatingVersion"
        test-id="create-version"
        @click="createVersion"
      >
        {{ t('actions.createVersion') }}
      </AppButton>
    </PageHeader>

    <p v-if="!canEdit" class="rp-hint" data-test="readonly-notice">
      {{ t('rulesets.detail.readonlyNotice') }}
    </p>

    <ErrorState
      v-if="error"
      :message="errorText(error)"
      :code="errorCode(error)"
      @retry="load"
    />
    <p v-if="batchSummary" class="rp-notice" data-test="batch-summary">{{ batchSummary }}</p>

    <div v-if="notice" class="rp-panel rp-stack" data-test="version-notice">
      <p class="rp-notice">{{ notice }}</p>
      <TechnicalDetails
        v-if="createdVersion"
        test-id="version-details"
        :open="true"
        :entries="[
          { label: t('technical.releaseVersion'), value: createdVersion.ruleset_version },
          {
            label: t('technical.conflictCode'),
            value: `${createdVersion.conflict_summary.blocking?.length ?? 0} blocking / ${
              createdVersion.conflict_summary.warnings?.length ?? 0
            } warning`,
          },
        ]"
      />
      <RouterLink class="rp-button rp-button--secondary" to="/releases" data-test="version-go-releases">
        {{ t('workbench.pipeline.viewRelease') }}
      </RouterLink>
    </div>

    <FilterBar :applied-count="appliedCount" @reset="resetFilters">
      <label class="rp-field">
        <span class="rp-field__label">{{ t('rulesets.detail.filterType') }}</span>
        <AppSelect v-model="filterType" data-test="filter-type">
          <option value="">{{ t('common.all') }}</option>
          <option v-for="type in types" :key="type" :value="type">
            {{ t(`enums.ruleType.${type}`) }}
          </option>
        </AppSelect>
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('rulesets.detail.filterEnabled') }}</span>
        <AppSelect v-model="filterEnabled" data-test="filter-enabled">
          <option value="">{{ t('common.all') }}</option>
          <option value="true">{{ t('common.enabled') }}</option>
          <option value="false">{{ t('common.disabled') }}</option>
        </AppSelect>
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('rulesets.detail.filterExpiration') }}</span>
        <AppSelect v-model="filterExpiration" data-test="filter-expiration">
          <option value="">{{ t('common.all') }}</option>
          <option value="active">{{ t('rulesets.detail.expiration.active') }}</option>
          <option value="expiring_soon">{{ t('rulesets.detail.expiration.expiring_soon') }}</option>
          <option value="expired">{{ t('rulesets.detail.expiration.expired') }}</option>
        </AppSelect>
      </label>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('rulesets.detail.filterSource') }}</span>
        <input
          v-model="filterSourceCluster"
          class="rp-input"
          data-test="filter-source-cluster"
          :placeholder="t('rulesets.detail.filterSourcePlaceholder')"
        />
      </label>
      <template #actions>
        <AppButton
          variant="secondary"
          size="sm"
          :disabled="!canEdit || !selected.length || busy"
          test-id="batch-enable"
          @click="batch('rule.batchEnable')"
        >
          {{ t('rulesets.detail.batchEnable') }}
        </AppButton>
        <AppButton
          variant="secondary"
          size="sm"
          :disabled="!canEdit || !selected.length || busy"
          test-id="batch-disable"
          @click="batch('rule.batchDisable')"
        >
          {{ t('rulesets.detail.batchDisable') }}
        </AppButton>
      </template>
    </FilterBar>

    <DataTable
      :columns="columns"
      :rows="filteredRules as unknown as Array<Record<string, unknown>>"
      :loading="loading"
      row-test-prefix="rule-row"
      :empty-title="t('rulesets.detail.empty')"
      :empty-description="t('rulesets.detail.emptyHint')"
      test-id="rules-table"
    >
      <template #cell-select="{ row }">
        <input
          type="checkbox"
          :checked="selected.includes(String(row.id))"
          :disabled="!canEdit"
          :aria-label="t('rulesets.detail.selectRule')"
          :data-test="`select-rule-${row.id}`"
          @change="toggleSelection(String(row.id), ($event.target as HTMLInputElement).checked)"
        />
      </template>
      <template #cell-type="{ row }">
        <StatusBadge tone="info">{{ t(`enums.ruleType.${row.type}`) }}</StatusBadge>
      </template>
      <template #cell-match="{ row }">
        <span class="rp-text-sm">{{ t(`enums.matchMode.${(row as unknown as Rule).match.mode}`) }}</span>
        <code class="rp-subtle">{{ (row as unknown as Rule).match.pattern || t('drawer.anyQuery') }}</code>
      </template>
      <template #cell-enabled="{ row }">
        <label class="rp-checkbox">
          <input
            type="checkbox"
            :checked="(row as unknown as Rule).enabled"
            :disabled="!canEdit"
            :data-test="`toggle-rule-${row.id}`"
            @change="toggleRule(row as unknown as Rule)"
          />
          {{ (row as unknown as Rule).enabled ? t('common.enabled') : t('common.disabled') }}
        </label>
      </template>
      <template #cell-window="{ row }">
        <span class="rp-subtle rp-text-xs">
          {{ formatDateTime((row as unknown as Rule).starts_at) }} →
          {{ (row as unknown as Rule).expires_at ? formatDateTime((row as unknown as Rule).expires_at) : t('rulesets.detail.unlimited') }}
        </span>
        <StatusBadge
          v-if="expiryState(row as unknown as Rule) !== 'active'"
          :tone="expiryState(row as unknown as Rule) === 'expired' ? 'danger' : 'warning'"
          :data-test="`expiry-warning-${row.id}`"
        >
          {{
            expiryState(row as unknown as Rule) === 'expired'
              ? t('rulesets.detail.expiredWarning')
              : t('rulesets.detail.expiringWarning')
          }}
        </StatusBadge>
      </template>
      <template #cell-source="{ row }">
        <code v-if="(row as unknown as Rule).source_cluster_id">
          {{ (row as unknown as Rule).source_cluster_id }}
        </code>
        <span v-else class="rp-subtle">—</span>
      </template>
    </DataTable>
  </div>
</template>
