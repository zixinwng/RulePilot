<script setup lang="ts">
withDefaults(
  defineProps<{
    width?: number;
    height?: number;
    alt?: string;
  }>(),
  { width: 115, height: 21, alt: 'RulePilot' },
);
</script>

<template>
  <span class="brand-mark" data-test="brand-lockup">
    <img
      class="brand-mark__light"
      src="/logo-lockup-light.svg"
      :width="width"
      :height="height"
      :alt="alt"
    />
    <img
      class="brand-mark__dark"
      src="/logo-lockup.svg"
      :width="width"
      :height="height"
      :alt="alt"
    />
  </span>
</template>

<style scoped>
.brand-mark {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.brand-mark img {
  display: block;
}

.brand-mark img.brand-mark__dark {
  display: none;
}

:global([data-theme='dark'] .brand-mark img.brand-mark__light) {
  display: none;
}

:global([data-theme='dark'] .brand-mark img.brand-mark__dark) {
  display: block;
}
</style>
