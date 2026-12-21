<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatDateTime } from '../composables/format.js';
import type { Connector, Ruleset } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import DataTable from '../components/DataTable.vue';
import type { DataColumn } from '../components/data-table.js';
import AppSelect from '../components/AppSelect.vue';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const rulesets = ref<Ruleset[]>([]);
const connectors = ref<Connector[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const showForm = ref(false);
const saving = ref(false);
const creatingVersion = ref<string | null>(null);
const form = reactive({ slug: '', name: '', connector_id: '' });

const canEdit = computed(() => session.can('editRules'));
const columns = computed<DataColumn[]>(() => [
  { key: 'name', label: t('rulesets.columns.ruleset') },
  { key: 'slug', label: t('rulesets.slug') },
  { key: 'active', label: t('rulesets.columns.activeVersion') },
  { key: 'connector', label: t('rulesets.columns.connector') },
  { key: 'created_at', label: t('rulesets.columns.createdAt') },
]);

const rows = computed<Array<Record<string, unknown>>>(() =>
  rulesets.value.map((ruleset) => ({
    id: ruleset.id,
    name: ruleset.name,
    slug: ruleset.slug,
    active: ruleset.active_ruleset_version ?? t('rulesets.detail.draftVersion'),
    connector:
      connectors.value.find((connector) => connector.id === ruleset.connector_id)?.name ??
      t('rulesets.noConnector'),
    created_at: formatDateTime(ruleset.created_at),
  })),
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [rulesetResponse, connectorResponse] = await Promise.all([
      api.action('ruleset.list') as Promise<{ items?: Ruleset[] }>,
      api.action('connector.list') as Promise<{ items?: Connector[] }>,
    ]);
    rulesets.value = rulesetResponse.items ?? [];
    connectors.value = connectorResponse.items ?? [];
  } catch (caught) {
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

async function createVersion(ruleset: Ruleset): Promise<void> {
  creatingVersion.value = ruleset.id;
  error.value = null;
  try {
    const release = (await api.action('release.create', {
      ruleset_id: ruleset.id,
    })) as { ruleset_version: string };
    notice.value = `${t('releases.versionCreated')} · ${release.ruleset_version}`;
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    creatingVersion.value = null;
  }
}

async function createRuleset(): Promise<void> {
  saving.value = true;
  error.value = null;
  try {
    await api.action('ruleset.create', {
      slug: form.slug.trim(),
      name: form.name.trim(),
      ...(form.connector_id ? { connector_id: form.connector_id } : {}),
    });
    notice.value = `${t('rulesets.created')} · ${form.slug}`;
    showForm.value = false;
    form.slug = '';
    form.name = '';
    form.connector_id = '';
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.run')"
      :title="t('rulesets.title')"
      :subtitle="t('rulesets.subtitle')"
    >
      <AppButton
        v-if="canEdit"
        variant="primary"
        test-id="ruleset-new"
        @click="showForm = !showForm"
      >
        {{ t('actions.createRuleset') }}
      </AppButton>
      <StatusBadge v-else tone="warning" data-test="rulesets-readonly">
        {{ t('common.readonly') }}
      </StatusBadge>
    </PageHeader>

    <ErrorState
      v-if="error"
      :message="errorText(error)"
      :code="errorCode(error)"
      @retry="load"
    />
    <p v-if="notice" class="rp-notice" data-test="rulesets-notice">{{ notice }}</p>

    <form v-if="showForm" class="rp-panel rp-stack" @submit.prevent="createRuleset">
      <div class="rp-grid rp-grid--3">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('rulesets.slug') }}</span>
          <input v-model="form.slug" class="rp-input" data-test="ruleset-slug" placeholder="main" required />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('rulesets.name') }}</span>
          <input v-model="form.name" class="rp-input" data-test="ruleset-name" required />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('rulesets.connector') }}</span>
          <AppSelect v-model="form.connector_id">
            <option value="">{{ t('rulesets.noConnector') }}</option>
            <option v-for="connector in connectors" :key="connector.id" :value="connector.id">
              {{ connector.name }}
            </option>
          </AppSelect>
        </label>
      </div>
      <div class="rp-inline">
        <AppButton type="submit" variant="secondary" :loading="saving" test-id="ruleset-save">
          {{ saving ? t('common.loading') : t('actions.createRuleset') }}
        </AppButton>
      </div>
    </form>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      row-test-prefix="ruleset-row"
      :empty-title="t('rulesets.empty')"
      :empty-description="t('rulesets.emptyHint')"
      test-id="rulesets-table"
    >
      <template #cell-name="{ row }">
        <RouterLink :to="`/rulesets/${row.id}`">{{ row.name }}</RouterLink>
      </template>
      <template #cell-slug="{ row }">
        <code>{{ row.slug }}</code>
      </template>
      <template #cell-active="{ row }">
        <StatusBadge :tone="row.active === t('rulesets.detail.draftVersion') ? 'neutral' : 'success'">
          {{ row.active }}
        </StatusBadge>
      </template>
      <template #actions="{ row }">
        <AppButton
          v-if="canEdit"
          variant="secondary"
          size="sm"
          :loading="creatingVersion === row.id"
          :test-id="`create-version-${row.id}`"
          @click="createVersion(rulesets.find((entry) => entry.id === row.id)!)"
        >
          {{ t('actions.createVersion') }}
        </AppButton>
      </template>
    </DataTable>
  </div>
</template>
