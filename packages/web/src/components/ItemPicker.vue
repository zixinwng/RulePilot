<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import type { SearchItem } from '../api/types.js';
import AppButton from './AppButton.vue';
import ErrorNotice from './ErrorNotice.vue';
import EmptyState from './EmptyState.vue';
import StatusBadge from './StatusBadge.vue';

const props = withDefaults(
  defineProps<{ connectorId: string; multiple?: boolean; limit?: number }>(),
  { multiple: false, limit: 20 },
);

const emit = defineEmits<{ select: [item: SearchItem] }>();
const api = useApi();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const term = ref('');
const loading = ref(false);
const error = ref<unknown>(null);
const results = ref<SearchItem[]>([]);
const selected = ref<string[]>([]);

async function search(): Promise<void> {
  const value = term.value.trim();
  if (!value || !props.connectorId) return;
  loading.value = true;
  error.value = null;
  try {
    const isId = /^[a-z]+_[A-Za-z0-9_-]+$/.test(value);
    const response = (await api.action('workbench.itemSearch', {
      connector_id: props.connectorId,
      ...(isId ? { item_id: value } : { query: value }),
      limit: props.limit,
    })) as { items?: SearchItem[] };
    results.value = response.items ?? [];
  } catch (caught) {
    results.value = [];
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

function pick(item: SearchItem): void {
  if (props.multiple) {
    if (!selected.value.includes(item.item_id)) selected.value.push(item.item_id);
  } else {
    selected.value = [item.item_id];
  }
  emit('select', item);
}
</script>

<template>
  <div class="rp-stack" data-test="item-picker">
    <div class="rp-inline">
      <input
        v-model="term"
        class="rp-input"
        data-test="item-picker-search"
        :placeholder="t('picker.placeholder')"
        @keyup.enter="search"
      />
      <AppButton
        variant="secondary"
        data-test="item-picker-submit"
        :disabled="loading"
        @click="search"
      >
        {{ loading ? t('picker.searching') : t('picker.search') }}
      </AppButton>
    </div>
    <p v-if="!props.connectorId" class="rp-hint">{{ t('picker.noConnector') }}</p>
    <ErrorNotice
      v-if="error"
      :message="`${t('picker.failed')} · ${errorText(error)}`"
      :code="errorCode(error)"
      test-id="item-picker-error"
      retry-test="item-picker-retry"
      @retry="search"
    />
    <ul v-if="results.length" class="rp-stack" style="list-style: none; padding: 0; margin: 0">
      <li v-for="item in results" :key="item.item_id">
        <button
          type="button"
          class="rp-button rp-button--ghost rp-button--block"
          style="justify-content: flex-start"
          :data-test="`item-picker-result-${item.item_id}`"
          @click="pick(item)"
        >
          <span>{{ item.title }}</span>
          <code>{{ item.item_id }}</code>
          <span class="rp-subtle">
            {{ item.category || t('workbench.cards.uncategorized') }} ·
            {{ item.brand || t('workbench.cards.noBrand') }} · ¥{{ item.price }}
          </span>
          <StatusBadge v-if="selected.includes(item.item_id)" tone="success">
            {{ t('picker.selected') }}
          </StatusBadge>
        </button>
      </li>
    </ul>
    <EmptyState
      v-else-if="!loading && !error"
      :title="t('picker.empty')"
      test-id="item-picker-empty"
    />
  </div>
</template>
