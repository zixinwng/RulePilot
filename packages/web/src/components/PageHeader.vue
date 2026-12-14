<script setup lang="ts">
import { providePrimaryActionRegistry } from './primary-action.js';

defineProps<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
}>();

providePrimaryActionRegistry();
</script>

<template>
  <header class="rp-page-header" data-test="page-header">
    <div class="rp-page-header__main">
      <p v-if="eyebrow" class="rp-page-header__eyebrow">{{ eyebrow }}</p>
      <h1 class="rp-page-header__title">{{ title }}</h1>
      <p v-if="subtitle" class="rp-page-header__desc">{{ subtitle }}</p>
    </div>
    <div v-if="$slots.default" class="rp-page-header__actions">
      <slot />
    </div>
  </header>
</template>
