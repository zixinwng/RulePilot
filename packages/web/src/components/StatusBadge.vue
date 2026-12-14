<script setup lang="ts">
import { StatusBadge as SharedStatusBadge } from '../ui-kit';

const props = withDefaults(
  defineProps<{
    tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info';
    label?: string;
  }>(),
  { tone: 'neutral', label: '' },
);
</script>

<template>
  <SharedStatusBadge :tone="props.tone" :label="props.label">
    <template v-if="$slots.default">
      <slot />
    </template>
  </SharedStatusBadge>
</template>
