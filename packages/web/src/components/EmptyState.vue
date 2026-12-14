<script setup lang="ts">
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
  <section class="rp-state" :data-test="testId" role="status">
    <h2 class="rp-state__title">{{ title }}</h2>
    <p v-if="description" class="rp-state__desc">{{ description }}</p>
    <div v-if="$slots.actions" class="rp-state__actions">
      <slot name="actions" />
    </div>
  </section>
</template>
