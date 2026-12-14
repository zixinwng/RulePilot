<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../../api/index.js';
import { useErrorCopy } from '../../composables/error-copy.js';
import { formatDateTime } from '../../composables/format.js';
import type { SisterLink } from '../../api/types.js';
import { useSessionStore } from '../../stores/session.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import AppButton from '../../components/AppButton.vue';
import ErrorState from '../../components/ErrorState.vue';
import AppSkeleton from '../../components/AppSkeleton.vue';
import TechnicalDetails from '../../components/TechnicalDetails.vue';

type LinkType = SisterLink['type'];

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const types: LinkType[] = ['caseloop', 'queryjudge', 'trafficlab', 'searchgateway'];

const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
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
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

function openForm(type: LinkType): void {
  const existing = linkOf(type);
  editingType.value = type;
  editingId.value = existing?.id ?? null;
  form.name = existing?.name ?? t(`enums.linkType.${type}`);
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
      notice.value = `${t('admin.integrations.updated')} · ${t(`enums.linkType.${editingType.value}`)}`;
    } else {
      await api.action('link.create', payload);
      notice.value = `${t('admin.integrations.created')} · ${t(`enums.linkType.${editingType.value}`)}`;
    }
    editingType.value = null;
    await load();
  } catch (caught) {
    error.value = caught;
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
    error.value = caught;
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
    error.value = caught;
  } finally {
    cacheTesting.value = false;
  }
}

function statusLabel(link: SisterLink | undefined): string {
  if (!link?.enabled) return t('common.notConnected');
  const key = `enums.linkStatus.${link.status}`;
  const label = t(key);
  return label === key ? t('common.unknown') : label;
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.settings')"
      :title="t('admin.integrations.title')"
      :subtitle="t('admin.integrations.subtitle')"
    >
      <StatusBadge tone="info">
        {{ t('common.itemCount', { count: links.filter((link) => link.enabled).length }) }}
      </StatusBadge>
    </PageHeader>

    <p class="rp-hint">{{ t('admin.integrations.systemHint') }}</p>
    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice">{{ notice }}</p>
    <AppSkeleton v-if="loading" />

    <div v-else class="rp-grid rp-grid--2">
      <article
        v-for="type in types"
        :key="type"
        class="rp-panel rp-stack"
        :data-test="`link-card-${type}`"
      >
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ t(`enums.linkType.${type}`) }}</h2>
            <p class="rp-panel__subtitle">{{ t(`admin.integrations.description.${type}`) }}</p>
          </div>
          <StatusBadge :tone="linkOf(type)?.enabled ? 'success' : 'neutral'">
            {{ statusLabel(linkOf(type)) }}
          </StatusBadge>
        </header>

        <template v-if="linkOf(type)">
          <p class="rp-text-sm">{{ linkOf(type)?.endpoint }}</p>
          <p class="rp-text-sm" :data-test="`has-token-${type}`">
            {{ linkOf(type)?.has_token ? t('admin.integrations.tokenConfigured') : t('admin.integrations.tokenMissing') }}
          </p>
          <p class="rp-hint">
            {{ t('admin.integrations.lastChecked') }}：
            {{ formatDateTime(linkOf(type)?.last_checked_at) }}
          </p>
          <p v-if="type === 'queryjudge'" class="rp-hint">
            {{ t('admin.integrations.gateProject') }}：
            <code>{{ linkOf('queryjudge')?.config?.gate_project_id ?? '—' }}</code>
          </p>
          <div v-if="healthResults[type]" :data-test="`link-health-result-${type}`">
            <p class="rp-notice">{{ t('admin.integrations.healthResult') }}</p>
            <TechnicalDetails
              :entries="[
                { label: t('admin.integrations.status'), value: String(healthResults[type]?.status ?? '—') },
                {
                  label: t('admin.integrations.lastChecked'),
                  value: String(healthResults[type]?.last_checked_at ?? '—'),
                },
              ]"
            />
          </div>
          <div class="rp-inline">
            <AppButton
              variant="secondary"
              size="sm"
              :disabled="testing === type"
              :test-id="`link-health-${type}`"
              @click="health(linkOf(type)!)"
            >
              {{ testing === type ? t('admin.integrations.healthRunning') : t('admin.integrations.health') }}
            </AppButton>
            <AppButton
              variant="secondary"
              size="sm"
              :disabled="!canAdmin"
              :test-id="`link-configure-${type}`"
              @click="openForm(type)"
            >
              {{ t('admin.integrations.edit') }}
            </AppButton>
          </div>
        </template>
        <div v-else class="rp-stack">
          <p class="rp-text-sm" :data-test="`link-disabled-${type}`">
            {{ t('common.notConnected') }}
          </p>
          <AppButton
            variant="secondary"
            size="sm"
            :disabled="!canAdmin"
            :test-id="`link-configure-${type}`"
            @click="openForm(type)"
          >
            {{ t('admin.integrations.configure') }}
          </AppButton>
        </div>
      </article>
    </div>

    <section class="rp-panel rp-stack">
      <header class="rp-panel__head">
        <div>
          <h2 class="rp-panel__title">{{ t('admin.integrations.cacheInvalidation') }}</h2>
          <p class="rp-panel__subtitle">{{ t('admin.integrations.cacheInvalidationHint') }}</p>
        </div>
        <StatusBadge :tone="gateway ? 'success' : 'warning'">
          {{ gateway ? t('admin.integrations.gatewayConfigured') : t('admin.integrations.gatewayMissing') }}
        </StatusBadge>
      </header>
      <div class="rp-inline">
        <AppButton
          variant="secondary"
          :disabled="!canAdmin || !gateway || cacheTesting"
          test-id="cache-test"
          @click="testCache"
        >
          {{ t('actions.testCacheInvalidation') }}
        </AppButton>
        <span v-if="!gateway" class="rp-hint">{{ t('admin.integrations.cacheNotConfigured') }}</span>
      </div>
      <div v-if="cacheResult" class="rp-notice" data-test="cache-test-result">
        {{ t('admin.integrations.cacheVersion') }} {{ cacheResult.blocklist_version }} ·
        {{ t('admin.integrations.cacheHttp') }} {{ cacheResult.http_status }} ·
        {{ t('admin.integrations.cacheLatency') }} {{ cacheResult.latency_ms }}ms ·
        {{ t('admin.integrations.cacheDelivery') }} {{ cacheResult.delivery_id }} ·
        {{ cacheResult.ok ? t('common.confirm') : cacheResult.error ?? t('common.unknown') }}
      </div>
    </section>

    <form v-if="editingType" class="rp-panel rp-stack" @submit.prevent="save">
      <header class="rp-panel__head">
        <h2 class="rp-panel__title">
          {{ t('admin.integrations.formTitle', { type: t(`enums.linkType.${editingType}`) }) }}
        </h2>
        <AppButton variant="ghost" @click="editingType = null">{{ t('common.close') }}</AppButton>
      </header>
      <div class="rp-grid rp-grid--2">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.integrations.name') }}</span>
          <input v-model="form.name" class="rp-input" data-test="integration-name" required />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.integrations.endpoint') }}</span>
          <input v-model="form.endpoint" class="rp-input" data-test="integration-endpoint" required />
        </label>
      </div>
      <label class="rp-field">
        <span class="rp-field__label">{{ t('admin.integrations.token') }}</span>
        <input v-model="form.token" class="rp-input" type="password" data-test="integration-token" autocomplete="off" />
        <span class="rp-field__hint">{{ t('admin.integrations.tokenHint') }}</span>
      </label>
      <label v-if="editingType === 'queryjudge'" class="rp-field">
        <span class="rp-field__label">{{ t('admin.integrations.gateProject') }}</span>
        <input v-model="form.gate_project_id" class="rp-input" data-test="integration-gate-project" />
        <span class="rp-field__hint">{{ t('admin.integrations.gateProjectHint') }}</span>
      </label>
      <label v-if="editingType === 'trafficlab'" class="rp-checkbox">
        <input v-model="form.all_decisions" type="checkbox" />
        {{ t('admin.integrations.allDecisions') }}
      </label>
      <label class="rp-checkbox">
        <input v-model="form.enabled" type="checkbox" />
        {{ t('admin.integrations.enabled') }}
      </label>
      <div class="rp-inline">
        <AppButton type="submit" variant="primary" :loading="saving" test-id="integration-save">
          {{ saving ? t('admin.integrations.saving') : t('admin.integrations.save') }}
        </AppButton>
      </div>
    </form>
  </div>
</template>
