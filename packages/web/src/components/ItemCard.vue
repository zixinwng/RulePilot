<script setup lang="ts">
import { ref } from 'vue';
import type { SearchItem } from '../api/types.js';

const props = withDefaults(
  defineProps<{
    item: SearchItem;
    canIntervene?: boolean;
    canGlobal?: boolean;
    disabledReason?: string;
    busy?: boolean;
  }>(),
  { canIntervene: true, canGlobal: true, disabledReason: '', busy: false },
);

const emit = defineEmits<{
  pin: [item: SearchItem];
  boost: [item: SearchItem];
  bury: [item: SearchItem];
  block: [item: SearchItem];
  globalBlock: [item: SearchItem];
}>();

const hovered = ref(false);
</script>

<template>
  <article
    class="item-card"
    :data-test="`item-card-${props.item.item_id}`"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
  >
    <div class="thumb" aria-hidden="true">
      <img v-if="props.item.image_url" :src="props.item.image_url" :alt="props.item.title" />
      <span v-else>{{ (props.item.title || '?').slice(0, 1) }}</span>
    </div>
    <div class="item-main">
      <h3>{{ props.item.title }}</h3>
      <p class="item-meta">
        <span>{{ props.item.category || '未分类' }}</span>
        <span>{{ props.item.brand || '无品牌' }}</span>
        <span v-if="props.item.shop_id">{{ props.item.shop_id }}</span>
      </p>
      <p class="item-id">
        <code>{{ props.item.item_id }}</code>
        <span v-if="props.item.score !== undefined">score {{ props.item.score }}</span>
        <span v-if="props.item.price !== undefined">¥{{ props.item.price }}</span>
      </p>
    </div>
    <div v-show="hovered && (props.canIntervene || props.canGlobal)" class="card-actions">
      <button
        v-if="props.canIntervene"
        type="button"
        class="mini"
        :data-test="`card-pin-${props.item.item_id}`"
        :disabled="props.busy"
        @click="emit('pin', props.item)"
      >
        置顶
      </button>
      <button
        v-if="props.canIntervene"
        type="button"
        class="mini"
        :data-test="`card-boost-${props.item.item_id}`"
        :disabled="props.busy"
        @click="emit('boost', props.item)"
      >
        加权
      </button>
      <button
        v-if="props.canIntervene"
        type="button"
        class="mini"
        :data-test="`card-bury-${props.item.item_id}`"
        :disabled="props.busy"
        @click="emit('bury', props.item)"
      >
        降权
      </button>
      <button
        v-if="props.canIntervene"
        type="button"
        class="mini"
        :data-test="`card-block-${props.item.item_id}`"
        :disabled="props.busy"
        @click="emit('block', props.item)"
      >
        本词屏蔽
      </button>
      <button
        type="button"
        class="mini danger"
        :data-test="`card-global-block-${props.item.item_id}`"
        :disabled="props.busy || !props.canGlobal"
        :title="props.canGlobal ? '加入全局黑名单' : props.disabledReason"
        @click="emit('globalBlock', props.item)"
      >
        全局黑名单
      </button>
    </div>
  </article>
</template>
