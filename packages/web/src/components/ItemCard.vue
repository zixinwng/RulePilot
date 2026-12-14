<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { SearchItem } from '../api/types.js';
import AppButton from './AppButton.vue';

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

const { t } = useI18n();
const hovered = ref(false);
</script>

<template>
  <article
    class="rp-item-card"
    :data-test="`item-card-${props.item.item_id}`"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
  >
    <div class="rp-item-card__thumb" aria-hidden="true">
      <img v-if="props.item.image_url" :src="props.item.image_url" :alt="props.item.title" />
      <span v-else>{{ (props.item.title || '?').slice(0, 1) }}</span>
    </div>
    <div class="rp-item-card__main">
      <h3 class="rp-item-card__title">{{ props.item.title }}</h3>
      <p class="rp-item-card__meta">
        <span>{{ props.item.category || t('workbench.cards.uncategorized') }}</span>
        <span>{{ props.item.brand || t('workbench.cards.noBrand') }}</span>
        <span v-if="props.item.shop_id">{{ props.item.shop_id }}</span>
      </p>
      <p class="rp-item-card__meta">
        <code>{{ props.item.item_id }}</code>
        <span v-if="props.item.score !== undefined">
          {{ t('workbench.cards.score') }} {{ props.item.score }}
        </span>
        <span v-if="props.item.price !== undefined">¥{{ props.item.price }}</span>
      </p>
      <div v-show="hovered && (props.canIntervene || props.canGlobal)" class="rp-item-card__actions">
        <template v-if="props.canIntervene">
          <AppButton size="sm" :disabled="props.busy" :test-id="`card-pin-${props.item.item_id}`" @click="emit('pin', props.item)">
            {{ t('actions.pin') }}
          </AppButton>
          <AppButton size="sm" :disabled="props.busy" :test-id="`card-boost-${props.item.item_id}`" @click="emit('boost', props.item)">
            {{ t('actions.boost') }}
          </AppButton>
          <AppButton size="sm" :disabled="props.busy" :test-id="`card-bury-${props.item.item_id}`" @click="emit('bury', props.item)">
            {{ t('actions.bury') }}
          </AppButton>
          <AppButton size="sm" :disabled="props.busy" :test-id="`card-block-${props.item.item_id}`" @click="emit('block', props.item)">
            {{ t('workbench.cards.blockThisQuery') }}
          </AppButton>
        </template>
        <AppButton
          variant="danger-ghost"
          size="sm"
          :confirm="false"
          :disabled="props.busy || !props.canGlobal"
          :title="props.canGlobal ? t('actions.globalBlock') : props.disabledReason || t('workbench.cards.globalDisabled')"
          :test-id="`card-global-block-${props.item.item_id}`"
          @click="emit('globalBlock', props.item)"
        >
          {{ t('actions.globalBlock') }}
        </AppButton>
      </div>
    </div>
  </article>
</template>
