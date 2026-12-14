<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { FilterBar as SharedFilterBar } from '../ui-kit';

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
  <SharedFilterBar
    :applied-count="props.appliedCount"
    data-test="filter-bar"
    role="group"
    :aria-label="t('common.filters')"
    @reset="emit('reset')"
  >
    <slot />
    <template #actions>
      <span class="rp-filter-bar__summary" data-test="filter-summary">{{ summary }}</span>
      <slot name="actions" />
    </template>
  </SharedFilterBar>
</template>
