<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info';
    label?: string;
  }>(),
  { tone: 'neutral', label: '' },
);
</script>

<template>
  <span class="badge" :class="`badge-${props.tone}`">
    <slot>{{ props.label }}</slot>
  </span>
</template>
