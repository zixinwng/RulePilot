<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../../api/index.js';
import { useErrorCopy } from '../../composables/error-copy.js';
import { formatDateTime } from '../../composables/format.js';
import type { Connector } from '../../api/types.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import AppButton from '../../components/AppButton.vue';
import ErrorState from '../../components/ErrorState.vue';
import AppSkeleton from '../../components/AppSkeleton.vue';
import EmptyState from '../../components/EmptyState.vue';
import ConfirmDialog from '../../components/ConfirmDialog.vue';
import TechnicalDetails from '../../components/TechnicalDetails.vue';
import AppSelect from '../../components/AppSelect.vue';

const api = useApi();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const connectors = ref<Connector[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const showForm = ref(false);
const saving = ref(false);
const editingId = ref<string | null>(null);
const testingId = ref<string | null>(null);
const testResults = ref<Record<string, Record<string, unknown>>>({});
const deleteTarget = ref<Connector | null>(null);

const form = reactive({
  name: '',
  type: 'demo' as Connector['type'],
  endpoint: '',
  index: '',
  response_path: '',
  items_path: '',
  fieldId: 'item_id',
  fieldTitle: 'title',
  fieldCategory: 'category',
  fieldBrand: 'brand',
  fieldPrice: 'price',
  fieldShop: 'shop_id',
  token: '',
  api_key: '',
});

const isDemo = computed(() => form.type === 'demo');
const isEngine = computed(() => form.type === 'elasticsearch' || form.type === 'opensearch');

const typeLabel = (type: Connector['type']): string => t(`enums.connectorType.${type}`);
const statusTone = (status: string): 'success' | 'neutral' =>
  status === 'connected' ? 'success' : 'neutral';

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('connector.list')) as { items?: Connector[] };
    connectors.value = response.items ?? [];
  } catch (caught) {
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

function resetForm(): void {
  editingId.value = null;
  form.name = '';
  form.type = 'demo';
  form.endpoint = '';
  form.index = '';
  form.response_path = '';
  form.items_path = '';
  form.fieldId = 'item_id';
  form.fieldTitle = 'title';
  form.fieldCategory = 'category';
  form.fieldBrand = 'brand';
  form.fieldPrice = 'price';
  form.fieldShop = 'shop_id';
  form.token = '';
  form.api_key = '';
}

function openCreate(): void {
  resetForm();
  showForm.value = true;
}

function openEdit(connector: Connector): void {
  editingId.value = connector.id;
  form.name = connector.name;
  form.type = connector.type;
  form.endpoint = connector.endpoint ?? '';
  const config = connector.config as {
    index?: string;
    response_path?: string;
    items_path?: string;
    fields?: Record<string, string>;
  };
  form.index = config.index ?? '';
  form.response_path = config.response_path ?? '';
  form.items_path = config.items_path ?? '';
  form.fieldId = config.fields?.item_id ?? 'item_id';
  form.fieldTitle = config.fields?.title ?? 'title';
  form.fieldCategory = config.fields?.category ?? 'category';
  form.fieldBrand = config.fields?.brand ?? 'brand';
  form.fieldPrice = config.fields?.price ?? 'price';
  form.fieldShop = config.fields?.shop_id ?? 'shop_id';
  form.token = '';
  form.api_key = '';
  showForm.value = true;
}

function buildPayload(): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (form.type === 'rest_json') {
    if (form.response_path.trim()) config.response_path = form.response_path.trim();
    if (form.items_path.trim()) config.items_path = form.items_path.trim();
    config.fields = {
      item_id: form.fieldId.trim() || 'item_id',
      title: form.fieldTitle.trim() || 'title',
      category: form.fieldCategory.trim() || 'category',
      brand: form.fieldBrand.trim() || 'brand',
      price: form.fieldPrice.trim() || 'price',
      shop_id: form.fieldShop.trim() || 'shop_id',
    };
  }
  if (isEngine.value && form.index.trim()) config.index = form.index.trim();
  const credentials: Record<string, unknown> = {};
  if (form.token.trim()) credentials.token = form.token.trim();
  if (form.api_key.trim()) credentials.api_key = form.api_key.trim();
  return {
    name: form.name.trim(),
    type: form.type,
    ...(isDemo.value ? {} : { endpoint: form.endpoint.trim() }),
    config,
    ...(Object.keys(credentials).length ? { credentials } : {}),
  };
}

async function save(): Promise<void> {
  saving.value = true;
  error.value = null;
  try {
    if (editingId.value) {
      await api.action('connector.update', { id: editingId.value, ...buildPayload() });
      notice.value = `${t('admin.connectors.updated')} · ${form.name}`;
    } else {
      await api.action('connector.create', buildPayload());
      notice.value = `${t('admin.connectors.created')} · ${form.name}`;
    }
    showForm.value = false;
    resetForm();
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    saving.value = false;
  }
}

async function test(connector: Connector): Promise<void> {
  testingId.value = connector.id;
  error.value = null;
  try {
    const result = (await api.action('connector.test', {
      id: connector.id,
      query: 'iphone',
    })) as Record<string, unknown>;
    testResults.value = { ...testResults.value, [connector.id]: result };
  } catch (caught) {
    error.value = caught;
  } finally {
    testingId.value = null;
  }
}

async function confirmDelete(): Promise<void> {
  const connector = deleteTarget.value;
  if (!connector) return;
  try {
    await api.action('connector.delete', { id: connector.id });
    notice.value = `${t('admin.connectors.deleted')} · ${connector.name}`;
    deleteTarget.value = null;
    await load();
  } catch (caught) {
    error.value = caught;
  }
}

function mappingEntries(connector: Connector): Array<{ label: string; value: string }> {
  const config = connector.config as { fields?: Record<string, string>; items_path?: string };
  const entries = Object.entries(config.fields ?? {}).map(([key, value]) => ({
    label: key,
    value,
  }));
  if (config.items_path) {
    entries.push({ label: t('admin.connectors.itemsPath'), value: config.items_path });
  }
  return entries;
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.settings')"
      :title="t('admin.connectors.title')"
      :subtitle="t('admin.connectors.subtitle')"
    >
      <AppButton variant="primary" test-id="connector-new" @click="openCreate">
        {{ t('admin.connectors.newConnector') }}
      </AppButton>
    </PageHeader>

    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice">{{ notice }}</p>

    <form v-if="showForm" class="rp-panel rp-stack" @submit.prevent="save">
      <div class="rp-grid rp-grid--3">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.connectors.name') }}</span>
          <input v-model="form.name" class="rp-input" data-test="connector-name" required />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.connectors.type') }}</span>
          <AppSelect v-model="form.type" data-test="connector-type">
            <option value="demo">{{ t('admin.connectors.typeDemo') }}</option>
            <option value="rest_json">{{ t('admin.connectors.typeRest') }}</option>
            <option value="elasticsearch">{{ t('admin.connectors.typeElasticsearch') }}</option>
            <option value="opensearch">{{ t('admin.connectors.typeOpensearch') }}</option>
          </AppSelect>
        </label>
        <label v-if="!isDemo" class="rp-field">
          <span class="rp-field__label">{{ t('admin.connectors.endpoint') }}</span>
          <input
            v-model="form.endpoint"
            class="rp-input"
            data-test="connector-endpoint"
            placeholder="https://search.example/api"
          />
        </label>
      </div>

      <p v-if="isDemo" class="rp-hint">{{ t('admin.connectors.demoHint') }}</p>

      <template v-if="form.type === 'rest_json'">
        <h3 class="rp-panel__title">{{ t('admin.connectors.mappingTitle') }}</h3>
        <div class="rp-grid rp-grid--3">
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.responsePath') }}</span>
            <input v-model="form.response_path" class="rp-input" placeholder="data" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.itemsPath') }}</span>
            <input v-model="form.items_path" class="rp-input" data-test="rest-items-path" placeholder="items" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldId') }}</span>
            <input v-model="form.fieldId" class="rp-input" data-test="rest-field-item_id" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldTitle') }}</span>
            <input v-model="form.fieldTitle" class="rp-input" data-test="rest-field-title" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldCategory') }}</span>
            <input v-model="form.fieldCategory" class="rp-input" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldBrand') }}</span>
            <input v-model="form.fieldBrand" class="rp-input" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldPrice') }}</span>
            <input v-model="form.fieldPrice" class="rp-input" />
          </label>
          <label class="rp-field">
            <span class="rp-field__label">{{ t('admin.connectors.fieldShop') }}</span>
            <input v-model="form.fieldShop" class="rp-input" />
          </label>
        </div>
      </template>

      <label v-if="isEngine" class="rp-field">
        <span class="rp-field__label">{{ t('admin.connectors.index') }}</span>
        <input v-model="form.index" class="rp-input" placeholder="products" />
      </label>

      <div v-if="!isDemo" class="rp-grid rp-grid--2">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.connectors.token') }}</span>
          <input v-model="form.token" class="rp-input" type="password" autocomplete="off" />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.connectors.apiKey') }}</span>
          <input v-model="form.api_key" class="rp-input" type="password" autocomplete="off" />
        </label>
        <p class="rp-field__hint">{{ t('admin.connectors.secretHint') }}</p>
      </div>

      <div class="rp-inline">
        <AppButton variant="secondary" @click="showForm = false">{{ t('common.cancel') }}</AppButton>
        <AppButton type="submit" variant="secondary" :loading="saving" test-id="connector-save">
          {{ saving ? t('admin.connectors.saving') : editingId ? t('admin.connectors.saveChanges') : t('admin.connectors.save') }}
        </AppButton>
      </div>
    </form>

    <AppSkeleton v-if="loading" />
    <div v-else-if="connectors.length" class="rp-grid rp-grid--2">
      <article
        v-for="connector in connectors"
        :key="connector.id"
        class="rp-panel rp-stack"
        :data-test="`connector-row-${connector.id}`"
      >
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ connector.name }}</h2>
            <p class="rp-panel__subtitle">
              {{ typeLabel(connector.type) }} ·
              {{ connector.endpoint ?? t('admin.connectors.builtinCatalog') }}
            </p>
          </div>
          <StatusBadge :tone="statusTone(connector.status)">
            {{ t(`enums.connectorStatus.${connector.status}`) }}
          </StatusBadge>
        </header>
        <p class="rp-text-sm">
          {{ t('admin.connectors.credentials') }}：
          <span :data-test="`has-credentials-${connector.id}`">
            {{
              connector.has_credentials
                ? t('admin.connectors.credentialsConfigured')
                : t('admin.connectors.credentialsMissing')
            }}
          </span>
        </p>
        <div v-if="connector.type === 'rest_json'" :data-test="`rest-mapping-${connector.id}`">
          <p class="rp-field__label">{{ t('admin.connectors.mapping') }}</p>
          <TechnicalDetails :entries="mappingEntries(connector)" />
        </div>
        <div
          v-if="testResults[connector.id]"
          class="rp-notice"
          :data-test="`connector-test-result-${connector.id}`"
        >
          {{ t('admin.connectors.testSuccess') }} ·
          {{
            t('admin.connectors.testSummary', {
              count: testResults[connector.id]?.item_count ?? 0,
              latency: testResults[connector.id]?.took_ms ?? 0,
            })
          }}
          <span class="rp-text-xs">
            {{ t('admin.connectors.sample') }}：
            {{
              (testResults[connector.id]?.sample as Array<Record<string, unknown>> | undefined)
                ?.map((item) => item.item_id)
                .join(', ') ?? '—'
            }}
          </span>
        </div>
        <p class="rp-subtle rp-text-xs">
          {{ t('common.createdAt') }} {{ formatDateTime(connector.created_at) }}
        </p>
        <footer class="rp-inline">
          <AppButton
            variant="secondary"
            size="sm"
            :disabled="testingId === connector.id"
            :test-id="`connector-test-${connector.id}`"
            @click="test(connector)"
          >
            {{ t('admin.connectors.test') }}
          </AppButton>
          <AppButton variant="secondary" size="sm" @click="openEdit(connector)">
            {{ t('admin.connectors.edit') }}
          </AppButton>
          <AppButton
            variant="danger-ghost"
            size="sm"
            :confirm="false"
            @click="deleteTarget = connector"
          >
            {{ t('admin.connectors.delete') }}
          </AppButton>
        </footer>
      </article>
    </div>
    <EmptyState
      v-else
      :title="t('admin.connectors.empty')"
      :description="t('admin.connectors.emptyHint')"
      test-id="connectors-empty"
    />

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('admin.connectors.deleteTitle')"
      test-id="connector-delete-dialog"
      :with-reason="false"
      confirm-test="connector-delete-confirm"
      :confirm-text="t('admin.connectors.deleteConfirm')"
      tone="danger"
      @cancel="deleteTarget = null"
      @confirm="confirmDelete"
    >
      {{ t('admin.connectors.deleteBody') }}
      <code>{{ deleteTarget?.name }}</code>
    </ConfirmDialog>
  </div>
</template>
