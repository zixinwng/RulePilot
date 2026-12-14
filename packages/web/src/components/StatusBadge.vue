<script setup lang="ts">
import { ElTag } from 'element-plus';

const props = withDefaults(
  defineProps<{
    tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info';
    label?: string;
  }>(),
  { tone: 'neutral', label: '' },
);
</script>

<template>
  <ElTag class="rp-badge" :class="`rp-badge--${props.tone}`" :disable-transitions="true">
    <slot>{{ props.label }}</slot>
  </ElTag>
</template>
