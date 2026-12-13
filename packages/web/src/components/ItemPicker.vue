<script setup lang="ts">
import { ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { SearchItem } from '../api/types.js';

const props = withDefaults(
  defineProps<{ connectorId: string; multiple?: boolean; limit?: number }>(),
  { multiple: false, limit: 20 },
);

const emit = defineEmits<{ select: [item: SearchItem] }>();
const api = useApi();

const term = ref('');
const loading = ref(false);
const error = ref<string | null>(null);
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
    error.value = messageOf(caught);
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
  <div class="item-picker" data-test="item-picker">
    <div class="picker-search">
      <input
        v-model="term"
        data-test="item-picker-search"
        placeholder="输入关键字或精确 item_id"
        @keyup.enter="search"
      />
      <button type="button" class="secondary" data-test="item-picker-submit" :disabled="loading" @click="search">
        {{ loading ? '搜索中…' : '搜索商品' }}
      </button>
    </div>
    <p v-if="!props.connectorId" class="hint">请先在顶部选择一个连接器</p>
    <div v-if="error" class="error-notice" data-test="item-picker-error">
      <span>商品检索失败：{{ error }}</span>
      <button type="button" class="secondary" data-test="item-picker-retry" @click="search">重试</button>
    </div>
    <ul v-if="results.length" class="picker-results">
      <li v-for="item in results" :key="item.item_id">
        <button
          type="button"
          class="picker-result"
          :data-test="`item-picker-result-${item.item_id}`"
          @click="pick(item)"
        >
          <span class="picker-title">{{ item.title }}</span>
          <code>{{ item.item_id }}</code>
          <span>{{ item.category }} · {{ item.brand }} · ¥{{ item.price }}</span>
          <span v-if="selected.includes(item.item_id)" class="badge badge-success">已选</span>
        </button>
      </li>
    </ul>
    <p v-else-if="!loading && !error" class="hint">暂未搜索到商品，商品卡片将直接展示以避免手抄 ID。</p>
  </div>
</template>
