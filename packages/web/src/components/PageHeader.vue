<script setup lang="ts">
import { providePrimaryActionRegistry } from './primary-action.js';
import { PageHeader as SharedPageHeader } from '../ui-kit';

defineProps<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
}>();

providePrimaryActionRegistry();
</script>

<template>
  <SharedPageHeader :title="title" :subtitle="subtitle" :eyebrow="eyebrow" data-test="page-header">
    <template v-if="$slots.default" #actions>
      <slot />
    </template>
  </SharedPageHeader>
</template>
