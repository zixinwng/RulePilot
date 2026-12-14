<script setup lang="ts">
import { EmptyState as SharedEmptyState } from '../ui-kit';

withDefaults(
  defineProps<{
    title: string;
    description?: string;
    testId?: string;
  }>(),
  { description: '', testId: 'empty-state' },
);
</script>

<template>
  <SharedEmptyState :title="title" :description="description" :test-id="testId">
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
  </SharedEmptyState>
</template>
