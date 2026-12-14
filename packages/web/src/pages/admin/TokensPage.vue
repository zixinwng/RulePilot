<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../../api/index.js';
import { useErrorCopy } from '../../composables/error-copy.js';
import { formatDateTime } from '../../composables/format.js';
import type { ApiToken } from '../../api/types.js';
import { useSessionStore } from '../../stores/session.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import AppButton from '../../components/AppButton.vue';
import ErrorState from '../../components/ErrorState.vue';
import ConfirmDialog from '../../components/ConfirmDialog.vue';
import DataTable from '../../components/DataTable.vue';
import type { DataColumn } from '../../components/data-table.js';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const scopes = ['delivery:read', 'rules:write', 'mcp:agent'];
const tokens = ref<ApiToken[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const name = ref('');
const selectedScopes = ref<string[]>([]);
const creating = ref(false);
const plaintext = ref<string | null>(null);
const revokeTarget = ref<ApiToken | null>(null);

const canAdmin = computed(() => session.can('admin'));

const columns = computed<DataColumn[]>(() => [
  { key: 'name', label: t('admin.tokens.columns.name') },
  { key: 'scopes', label: t('admin.tokens.columns.scopes') },
  { key: 'last_used', label: t('admin.tokens.columns.lastUsed') },
  { key: 'status', label: t('admin.tokens.columns.status') },
  { key: 'created_at', label: t('admin.tokens.columns.createdAt') },
]);

const rows = computed<Array<Record<string, unknown>>>(() =>
  tokens.value.map((token) => ({
    id: token.id,
    name: token.name,
    scopes: token.scopes,
    last_used: token.last_used_at ? formatDateTime(token.last_used_at) : t('admin.tokens.lastUsedNever'),
    revoked: Boolean(token.revoked_at),
    created_at: formatDateTime(token.created_at),
  })),
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('token.list')) as { items?: ApiToken[] };
    tokens.value = response.items ?? [];
  } catch (caught) {
    const code =
      caught && typeof caught === 'object' && 'code' in caught
        ? (caught as { code?: unknown }).code
        : null;
    if (code === 'forbidden' || code === 'forbidden_scope') {
      tokens.value = [];
    } else {
      error.value = caught;
    }
  } finally {
    loading.value = false;
  }
}

async function create(): Promise<void> {
  creating.value = true;
  error.value = null;
  plaintext.value = null;
  try {
    const response = (await api.action('token.create', {
      name: name.value.trim(),
      scopes: selectedScopes.value,
    })) as { token?: string };
    plaintext.value = response.token ?? null;
    notice.value = t('admin.tokens.created');
    name.value = '';
    selectedScopes.value = [];
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    creating.value = false;
  }
}

async function revoke(): Promise<void> {
  const target = revokeTarget.value;
  if (!target) return;
  try {
    await api.action('token.revoke', { id: target.id });
    notice.value = `${t('admin.tokens.revokedNotice')} · ${target.name}`;
    revokeTarget.value = null;
    await load();
  } catch (caught) {
    error.value = caught;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.settings')"
      :title="t('admin.tokens.title')"
      :subtitle="t('admin.tokens.subtitle')"
    >
      <StatusBadge :tone="canAdmin ? 'info' : 'warning'">
        {{ canAdmin ? t('enums.role.tenant_admin') : t('common.readonly') }}
      </StatusBadge>
    </PageHeader>

    <p v-if="!canAdmin" class="rp-hint" data-test="tokens-readonly">
      {{ t('admin.tokens.readonly') }}
    </p>
    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice">{{ notice }}</p>
    <div v-if="plaintext" class="rp-panel" data-test="token-plaintext">
      <p class="rp-field__label">{{ t('admin.tokens.plaintextTitle') }}</p>
      <p class="rp-hint">{{ t('admin.tokens.plaintext') }}</p>
      <code>{{ plaintext }}</code>
    </div>

    <section class="rp-panel rp-stack">
      <h2 class="rp-panel__title">{{ t('admin.tokens.create') }}</h2>
      <div class="rp-grid rp-grid--2">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('admin.tokens.name') }}</span>
          <input v-model="name" class="rp-input" data-test="token-name" :placeholder="t('admin.tokens.namePlaceholder')" />
        </label>
        <div class="rp-field">
          <span class="rp-field__label">{{ t('admin.tokens.scopes') }}</span>
          <label v-for="scope in scopes" :key="scope" class="rp-checkbox">
            <input v-model="selectedScopes" type="checkbox" :value="scope" :data-test="`scope-${scope}`" />
            <code>{{ scope }}</code>
            <span class="rp-hint">{{ t(`admin.tokens.scope.${scope}`) }}</span>
          </label>
          <span class="rp-field__hint">{{ t('admin.tokens.scopesHint') }}</span>
        </div>
      </div>
      <div class="rp-inline">
        <AppButton
          variant="primary"
          :disabled="!canAdmin || creating || !name.trim() || !selectedScopes.length"
          test-id="token-create"
          @click="create"
        >
          {{ creating ? t('admin.tokens.creating') : t('admin.tokens.create') }}
        </AppButton>
      </div>
    </section>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      row-test-prefix="token-row"
      :empty-title="t('admin.tokens.empty')"
      :empty-description="t('admin.tokens.emptyHint')"
      test-id="tokens-table"
    >
      <template #cell-scopes="{ row }">
        <StatusBadge v-for="scope in (row.scopes as string[])" :key="scope" tone="neutral">
          {{ scope }}
        </StatusBadge>
      </template>
      <template #cell-status="{ row }">
        <StatusBadge :tone="row.revoked ? 'danger' : 'success'">
          {{ row.revoked ? t('admin.tokens.status.revoked') : t('admin.tokens.status.active') }}
        </StatusBadge>
      </template>
      <template #actions="{ row }">
        <AppButton
          v-if="!row.revoked"
          variant="danger-ghost"
          size="sm"
          :confirm="false"
          :disabled="!canAdmin"
          :test-id="`revoke-${row.id}`"
          @click="revokeTarget = tokens.find((token) => token.id === row.id) ?? null"
        >
          {{ t('admin.tokens.revoke') }}
        </AppButton>
      </template>
    </DataTable>

    <ConfirmDialog
      :open="Boolean(revokeTarget)"
      :title="t('admin.tokens.revokeTitle')"
      test-id="revoke-dialog"
      :with-reason="false"
      confirm-test="revoke-confirm"
      :confirm-text="t('admin.tokens.revokeConfirm')"
      tone="danger"
      @cancel="revokeTarget = null"
      @confirm="revoke"
    >
      {{ t('admin.tokens.revokeBody') }}
      <code>{{ revokeTarget?.name }}</code>
    </ConfirmDialog>
  </div>
</template>
