<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import AppButton from './AppButton.vue';

const props = withDefaults(defineProps<{ appliedCount?: number }>(), { appliedCount: 0 });
const emit = defineEmits<{ reset: [] }>();
const { t } = useI18n();

const summary = computed(() =>
  props.appliedCount > 0
    ? t('common.appliedFilters', { count: props.appliedCount })
    : t('common.noFilters'),
);
</script>

<template>
  <section class="rp-filter-bar" data-test="filter-bar" role="group" :aria-label="t('common.filters')">
    <div class="rp-filter-bar__controls">
      <slot />
    </div>
    <div class="rp-filter-bar__actions">
      <span class="rp-filter-bar__summary" data-test="filter-summary">{{ summary }}</span>
      <AppButton v-if="appliedCount > 0" variant="ghost" size="sm" data-test="filter-reset" @click="emit('reset')">
        {{ t('common.reset') }}
      </AppButton>
      <slot name="actions" />
    </div>
  </section>
</template>
